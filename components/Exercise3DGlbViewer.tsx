'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Loader2, X } from 'lucide-react';
import { CatalogExercise } from '@/lib/exercise-catalog';
import {
  AnatomicalMuscleId,
  MUSCLE_LABELS,
  resolveExerciseMuscles,
} from '@/lib/exercise-muscle-map';
import {
  BASE_MANNEQUIN_CREDIT,
  BASE_MANNEQUIN_GLB_URL,
  fetchCachedGlbBuffer,
  GlbExerciseConfig,
} from '@/lib/glb-exercise-registry';

interface Exercise3DGlbViewerProps {
  exercise: CatalogExercise;
  config: GlbExerciseConfig;
  isPlaying: boolean;
  speed: number; // 0.5 | 1
  highlightMuscles: boolean;
  resetSignal: number;
  showLegend?: boolean;
  onToggleLegend?: () => void;
}

const LIGHT_BG = new THREE.Color('#f8fafc');
const DARK_BG = new THREE.Color('#0c1322');

const BASE_VERTEX_COLOR = new THREE.Color('#c8d0dc');
const PRIMARY_VERTEX_COLOR = new THREE.Color('#ef4444');
const SECONDARY_VERTEX_COLOR = new THREE.Color('#f59e0b');

function classifyVertexMuscle(x: number, y: number, z: number): AnatomicalMuscleId | null {
  const absX = Math.abs(x);

  // Cabeza y cuello
  if (y >= 1.52) return null;

  // Parte superior de hombros y trapecios (brazos en pose neutra cuelgan a |x| > 0.21)
  if (y >= 1.36) {
    if (absX > 0.27) return z > 0.01 ? 'biceps' : 'triceps';
    if (absX > 0.16) return 'shoulders';
    if (z > 0.02) return 'chest';
    return y >= 1.43 ? 'traps' : 'upper_back';
  }

  // Torso medio-alto y parte superior del brazo
  if (y >= 1.2) {
    if (absX > 0.21) return z > 0.01 ? 'biceps' : 'triceps';
    if (z > 0.02) return y >= 1.26 ? 'chest' : 'abs';
    return 'upper_back';
  }

  // Cintura, abdomen, lumbares y antebrazos
  if (y >= 1.0) {
    if (absX > 0.21) return y >= 1.14 ? (z > 0.01 ? 'biceps' : 'triceps') : 'forearms';
    return z > 0.01 ? 'abs' : 'lower_back';
  }

  // Pelvis, glúteo y parte alta del cuádriceps
  if (y >= 0.78) {
    if (absX > 0.24) return 'forearms';
    if (z < -0.01 && y <= 0.96) return 'glutes';
    if (y < 0.88) return z >= -0.01 ? 'quads' : 'glutes';
    return z >= 0.01 ? 'abs' : 'glutes';
  }

  // Muslo: cuádriceps, isquiotibiales y aductores
  if (y >= 0.48) {
    if (absX < 0.075 && y >= 0.62) return 'adductors';
    return z >= 0.0 ? 'quads' : 'hamstrings';
  }

  // Pantorrilla: gemelos posteriores
  if (y >= 0.14) {
    return z < 0.01 ? 'calves' : null;
  }

  return null;
}

function applyRegionVertexColors(
  geometries: Array<{ geo: THREE.BufferGeometry; regions: (AnatomicalMuscleId | null)[] }>,
  primarySet: Set<AnatomicalMuscleId>,
  secondarySet: Set<AnatomicalMuscleId>,
  highlight: boolean,
) {
  for (const { geo, regions } of geometries) {
    const colorAttr = geo.getAttribute('color') as THREE.BufferAttribute | undefined;
    if (!colorAttr) continue;
    const arr = colorAttr.array as Float32Array;
    for (let i = 0; i < regions.length; i++) {
      const m = regions[i];
      let c = BASE_VERTEX_COLOR;
      if (highlight && m) {
        if (primarySet.has(m)) c = PRIMARY_VERTEX_COLOR;
        else if (secondarySet.has(m)) c = SECONDARY_VERTEX_COLOR;
      }
      arr[i * 3] = c.r;
      arr[i * 3 + 1] = c.g;
      arr[i * 3 + 2] = c.b;
    }
    colorAttr.needsUpdate = true;
  }
}

function buildOlympicBarbellGroup(): {
  group: THREE.Group;
  dispose: () => void;
} {
  const group = new THREE.Group();
  const chromeMat = new THREE.MeshStandardMaterial({
    color: '#cbd5e1',
    metalness: 0.85,
    roughness: 0.22,
  });
  const gripMat = new THREE.MeshStandardMaterial({
    color: '#475569',
    metalness: 0.55,
    roughness: 0.55,
  });
  const plateMat = new THREE.MeshStandardMaterial({
    color: '#1e293b',
    metalness: 0.35,
    roughness: 0.45,
  });
  const ringMat = new THREE.MeshStandardMaterial({
    color: '#3b82f6',
    metalness: 0.4,
    roughness: 0.35,
  });

  const geometries: THREE.BufferGeometry[] = [];

  // Eje central de 1,90 m alineado en X
  const shaftGeo = new THREE.CylinderGeometry(0.014, 0.014, 1.9, 18);
  shaftGeo.rotateZ(Math.PI / 2);
  geometries.push(shaftGeo);
  const shaft = new THREE.Mesh(shaftGeo, chromeMat);
  shaft.castShadow = true;
  group.add(shaft);

  // Zonas moleteadas de agarre
  const knurlGeo = new THREE.CylinderGeometry(0.0146, 0.0146, 0.24, 16);
  knurlGeo.rotateZ(Math.PI / 2);
  geometries.push(knurlGeo);
  [-0.29, 0.29].forEach((x) => {
    const knurl = new THREE.Mesh(knurlGeo, gripMat);
    knurl.position.x = x;
    group.add(knurl);
  });

  // Mangas olímpicas + topes + discos 20 kg a ambos lados
  const sleeveGeo = new THREE.CylinderGeometry(0.025, 0.025, 0.26, 20);
  sleeveGeo.rotateZ(Math.PI / 2);
  const collarGeo = new THREE.CylinderGeometry(0.036, 0.036, 0.032, 20);
  collarGeo.rotateZ(Math.PI / 2);
  const plateGeo = new THREE.CylinderGeometry(0.21, 0.21, 0.044, 32);
  plateGeo.rotateZ(Math.PI / 2);
  const hubGeo = new THREE.CylinderGeometry(0.058, 0.058, 0.048, 20);
  hubGeo.rotateZ(Math.PI / 2);
  geometries.push(sleeveGeo, collarGeo, plateGeo, hubGeo);

  [-1, 1].forEach((side) => {
    const sleeve = new THREE.Mesh(sleeveGeo, chromeMat);
    sleeve.position.x = side * 0.82;
    sleeve.castShadow = true;
    group.add(sleeve);

    const collar = new THREE.Mesh(collarGeo, chromeMat);
    collar.position.x = side * 0.675;
    group.add(collar);

    const plate = new THREE.Mesh(plateGeo, plateMat);
    plate.position.x = side * 0.725;
    plate.castShadow = true;
    plate.receiveShadow = true;
    group.add(plate);

    const hub = new THREE.Mesh(hubGeo, ringMat);
    hub.position.x = side * 0.725;
    group.add(hub);
  });

  return {
    group,
    dispose: () => {
      geometries.forEach((g) => g.dispose());
      chromeMat.dispose();
      gripMat.dispose();
      plateMat.dispose();
      ringMat.dispose();
    },
  };
}

export function Exercise3DGlbViewer({
  exercise,
  config,
  isPlaying,
  speed,
  highlightMuscles,
  resetSignal,
  showLegend,
  onToggleLegend,
}: Exercise3DGlbViewerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const tensionBarRef = useRef<HTMLDivElement | null>(null);
  const isPlayingRef = useRef(isPlaying);
  const speedRef = useRef(speed);
  const highlightRef = useRef(highlightMuscles);

  const mixerRef = useRef<THREE.AnimationMixer | null>(null);
  const clipDurationRef = useRef<number>(3.33);
  const scrubbingRef = useRef<boolean>(false);

  const applyCameraResetRef = useRef<(() => void) | null>(null);
  const applySceneThemeRef = useRef<((dark: boolean) => void) | null>(null);
  const updateColorsRef = useRef<((hl: boolean) => void) | null>(null);

  const [isDark, setIsDark] = useState(false);
  const [internalShowLegend, setInternalShowLegend] = useState(true);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [progressPct, setProgressPct] = useState(0);

  const isLegendVisible = showLegend ?? internalShowLegend;

  const muscleProfile = useMemo(() => resolveExerciseMuscles(exercise), [exercise]);
  const primaryLabels = useMemo(
    () => muscleProfile.primary.map((m) => MUSCLE_LABELS[m]).join(', '),
    [muscleProfile],
  );
  const secondaryLabels = useMemo(
    () => muscleProfile.secondary.map((m) => MUSCLE_LABELS[m]).join(', '),
    [muscleProfile],
  );

  useEffect(() => {
    isPlayingRef.current = isPlaying;
  }, [isPlaying]);

  useEffect(() => {
    speedRef.current = speed;
  }, [speed]);

  useEffect(() => {
    highlightRef.current = highlightMuscles;
    updateColorsRef.current?.(highlightMuscles);
    if (!highlightMuscles && tensionBarRef.current) {
      tensionBarRef.current.style.width = '0%';
    }
  }, [highlightMuscles]);

  useEffect(() => {
    if (resetSignal > 0 && applyCameraResetRef.current) {
      applyCameraResetRef.current();
    }
  }, [resetSignal]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const syncTheme = () => {
      const dark = document.documentElement.classList.contains('dark');
      setIsDark(dark);
      applySceneThemeRef.current?.(dark);
    };
    syncTheme();
    const observer = new MutationObserver(syncTheme);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class'],
    });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let cancelled = false;
    let frameId = 0;
    setLoading(true);
    setLoadError(null);
    setProgressPct(0);

    const width = container.clientWidth || 480;
    const height = container.clientHeight || 360;

    const scene = new THREE.Scene();
    const initialDark =
      typeof document !== 'undefined' && document.documentElement.classList.contains('dark');
    scene.background = (initialDark ? DARK_BG : LIGHT_BG).clone();

    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 100);
    const defaultCamPos = new THREE.Vector3(2.25, 1.48, 2.55);
    const defaultTarget = new THREE.Vector3(0, 0.92, -0.04);
    camera.position.copy(defaultCamPos);

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;

    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.copy(defaultTarget);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.minDistance = 1.4;
    controls.maxDistance = 5.5;
    controls.maxPolarAngle = Math.PI / 2 + 0.05;
    controls.update();

    applyCameraResetRef.current = () => {
      camera.position.copy(defaultCamPos);
      controls.target.copy(defaultTarget);
      controls.update();
    };

    // Iluminación de estudio de 3 puntos
    const hemiLight = new THREE.HemisphereLight('#f8fafc', '#475569', 0.95);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight('#ffffff', 1.45);
    keyLight.position.set(2.8, 4.4, 3.2);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 0.5;
    keyLight.shadow.camera.far = 14;
    keyLight.shadow.camera.left = -2.2;
    keyLight.shadow.camera.right = 2.2;
    keyLight.shadow.camera.top = 2.4;
    keyLight.shadow.camera.bottom = -1.2;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight('#93c5fd', 0.65);
    rimLight.position.set(-2.5, 2.2, -2.6);
    scene.add(rimLight);

    // Suelo sutil y receptor de sombra en y = 0
    const shadowGeo = new THREE.CircleGeometry(1.65, 48);
    shadowGeo.rotateX(-Math.PI / 2);
    const shadowMat = new THREE.ShadowMaterial({ opacity: initialDark ? 0.42 : 0.16 });
    const shadowFloor = new THREE.Mesh(shadowGeo, shadowMat);
    shadowFloor.receiveShadow = true;
    scene.add(shadowFloor);

    const ringGeo = new THREE.RingGeometry(0.95, 0.98, 64);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: initialDark ? '#334155' : '#cbd5e1',
      transparent: true,
      opacity: 0.7,
    });
    const floorRing = new THREE.Mesh(ringGeo, ringMat);
    floorRing.position.y = 0.002;
    scene.add(floorRing);

    applySceneThemeRef.current = (dark: boolean) => {
      scene.background = (dark ? DARK_BG : LIGHT_BG).clone();
      shadowMat.opacity = dark ? 0.42 : 0.16;
      ringMat.color.set(dark ? '#334155' : '#cbd5e1');
    };

    const primarySet = new Set<AnatomicalMuscleId>(muscleProfile.primary);
    const secondarySet = new Set<AnatomicalMuscleId>(muscleProfile.secondary);
    const disposables: Array<{ dispose: () => void }> = [];

    let barbell: ReturnType<typeof buildOlympicBarbellGroup> | null = null;
    if (config.equipment === 'barbell_back_squat') {
      barbell = buildOlympicBarbellGroup();
      scene.add(barbell.group);
    }

    const loader = new GLTFLoader();
    const parseGlb = (buf: ArrayBuffer) =>
      new Promise<{ scene: THREE.Group; animations: THREE.AnimationClip[] }>((resolve, reject) => {
        loader.parse(buf.slice(0), '', resolve, reject);
      });

    let loadedScene: THREE.Group | null = null;
    let mixer: THREE.AnimationMixer | null = null;
    let action: THREE.AnimationAction | null = null;
    let leftHandObj: THREE.Object3D | null = null;
    let rightHandObj: THREE.Object3D | null = null;
    let spine1Obj: THREE.Object3D | null = null;

    const leftHandWorld = new THREE.Vector3();
    const rightHandWorld = new THREE.Vector3();
    const barDir = new THREE.Vector3();
    const barMid = new THREE.Vector3();
    const xAxis = new THREE.Vector3(1, 0, 0);

    (async () => {
      try {
        const [baseBuf, animBuf] = await Promise.all([
          fetchCachedGlbBuffer(BASE_MANNEQUIN_GLB_URL),
          fetchCachedGlbBuffer(config.animUrl),
        ]);
        if (cancelled) return;

        const [baseGltf, animGltf] = await Promise.all([parseGlb(baseBuf), parseGlb(animBuf)]);
        if (cancelled) return;

        loadedScene = baseGltf.scene;
        const skinnedEntries: Array<{
          geo: THREE.BufferGeometry;
          regions: (AnatomicalMuscleId | null)[];
        }> = [];

        const modelMaterial = new THREE.MeshStandardMaterial({
          color: '#ffffff',
          vertexColors: true,
          roughness: 0.56,
          metalness: 0.08,
          side: THREE.DoubleSide,
        });
        disposables.push(modelMaterial);

        loadedScene.traverse((obj) => {
          if ((obj as THREE.Mesh).isMesh) {
            const mesh = obj as THREE.Mesh;
            mesh.castShadow = true;
            mesh.receiveShadow = true;
            mesh.frustumCulled = false;

            const geo = mesh.geometry;
            const posAttr = geo.getAttribute('position') as THREE.BufferAttribute | undefined;
            if (posAttr) {
              const regions: (AnatomicalMuscleId | null)[] = new Array(posAttr.count);
              for (let i = 0; i < posAttr.count; i++) {
                regions[i] = classifyVertexMuscle(
                  posAttr.getX(i),
                  posAttr.getY(i),
                  posAttr.getZ(i),
                );
              }
              geo.setAttribute(
                'color',
                new THREE.BufferAttribute(new Float32Array(posAttr.count * 3), 3),
              );
              skinnedEntries.push({ geo, regions });
            }

            if (Array.isArray(mesh.material)) {
              mesh.material.forEach((m) => m.dispose());
            } else {
              mesh.material?.dispose();
            }
            mesh.material = modelMaterial;
            disposables.push(geo);
          }
        });

        applyRegionVertexColors(skinnedEntries, primarySet, secondarySet, highlightRef.current);
        updateColorsRef.current = (hl: boolean) => {
          applyRegionVertexColors(skinnedEntries, primarySet, secondarySet, hl);
        };

        scene.add(loadedScene);

        leftHandObj = loadedScene.getObjectByName('LeftHand') || null;
        rightHandObj = loadedScene.getObjectByName('RightHand') || null;
        spine1Obj = loadedScene.getObjectByName('Spine1') || null;

        const clip = animGltf.animations[0];
        if (!clip) {
          throw new Error('El archivo de animación GLB no contiene ningún clip.');
        }

        clipDurationRef.current = clip.duration || 3.33;
        mixer = new THREE.AnimationMixer(loadedScene);
        mixerRef.current = mixer;
        action = mixer.clipAction(clip);
        action.setLoop(THREE.LoopRepeat, Infinity);
        action.play();
        mixer.setTime(0);
        setLoading(false);
      } catch (err) {
        if (!cancelled) {
          setLoadError(
            err instanceof Error ? err.message : 'No se pudo cargar el modelo anatómico 3D.',
          );
          setLoading(false);
        }
      }
    })();

    let lastTime = performance.now();
    let uiSyncAccum = 0;

    const animate = (now: number) => {
      frameId = requestAnimationFrame(animate);
      const dt = Math.min(0.05, Math.max(0, (now - lastTime) / 1000));
      lastTime = now;

      if (mixer && action) {
        if (isPlayingRef.current && !scrubbingRef.current) {
          mixer.update(dt * speedRef.current);
        } else {
          mixer.update(0);
        }

        const dur = Math.max(0.1, clipDurationRef.current);
        const norm = ((action.time % dur) + dur) % dur / dur;

        if (tensionBarRef.current) {
          const tension = highlightRef.current
            ? Math.round(25 + 75 * Math.sin(Math.PI * norm))
            : 0;
          tensionBarRef.current.style.width = `${tension}%`;
        }

        uiSyncAccum += dt;
        if (uiSyncAccum >= 0.06 && !scrubbingRef.current) {
          uiSyncAccum = 0;
          setProgressPct(Math.round(norm * 100));
        }
      }

      if (loadedScene && barbell) {
        loadedScene.updateMatrixWorld(true);
        if (leftHandObj && rightHandObj) {
          leftHandObj.getWorldPosition(leftHandWorld);
          rightHandObj.getWorldPosition(rightHandWorld);
          barMid.copy(leftHandWorld).add(rightHandWorld).multiplyScalar(0.5);
          barDir.copy(rightHandWorld).sub(leftHandWorld);
          if (barDir.lengthSq() > 0.0001) {
            barDir.normalize();
            barbell.group.quaternion.setFromUnitVectors(xAxis, barDir);
          }
          barbell.group.position.copy(barMid);
        } else if (spine1Obj) {
          spine1Obj.localToWorld(barMid.set(0, 0.16, -0.14));
          barbell.group.position.copy(barMid);
        }
      }

      controls.update();
      renderer.render(scene, camera);
    };

    frameId = requestAnimationFrame(animate);

    const handleResize = () => {
      if (!container) return;
      const w = container.clientWidth || 480;
      const h = container.clientHeight || 360;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener('resize', handleResize);

    return () => {
      cancelled = true;
      cancelAnimationFrame(frameId);
      window.removeEventListener('resize', handleResize);
      applyCameraResetRef.current = null;
      applySceneThemeRef.current = null;
      updateColorsRef.current = null;
      mixerRef.current = null;
      if (barbell) barbell.dispose();
      disposables.forEach((d) => d.dispose());
      shadowGeo.dispose();
      shadowMat.dispose();
      ringGeo.dispose();
      ringMat.dispose();
      controls.dispose();
      renderer.dispose();
    };
  }, [config.animUrl, config.equipment, muscleProfile]);

  const handleScrubChange = (val: number) => {
    const pct = Math.max(0, Math.min(100, val));
    setProgressPct(pct);
    const mixer = mixerRef.current;
    if (mixer) {
      const targetTime = (pct / 100) * Math.max(0.1, clipDurationRef.current);
      mixer.setTime(targetTime);
    }
    if (tensionBarRef.current) {
      const tension = highlightRef.current
        ? Math.round(25 + 75 * Math.sin(Math.PI * (pct / 100)))
        : 0;
      tensionBarRef.current.style.width = `${tension}%`;
    }
  };

  return (
    <div className="space-y-2.5">
      <div
        className={`w-full h-[320px] sm:h-[380px] rounded-xl overflow-hidden border border-border/70 relative select-none transition-colors ${
          isDark ? 'bg-[#0c1322]' : 'bg-[#f8fafc]'
        }`}
      >
        <div
          ref={containerRef}
          className="w-full h-full cursor-grab active:cursor-grabbing"
        />

        <div className="pointer-events-none absolute top-3 left-3 px-2.5 py-1 rounded-lg bg-card/85 dark:bg-slate-950/80 backdrop-blur-xs border border-border/70 text-[11px] font-semibold text-foreground shadow-xs">
          {config.badgeLabel}
        </div>

        {loading && (
          <div className="absolute inset-0 bg-background/75 backdrop-blur-xs flex flex-col items-center justify-center gap-2 text-xs font-medium text-muted-foreground">
            <Loader2 className="w-5 h-5 animate-spin text-blue-600" />
            <span>Cargando maniquí anatómico 3D...</span>
          </div>
        )}

        {loadError && (
          <div className="absolute inset-0 bg-background/90 flex flex-col items-center justify-center p-4 text-center gap-1.5">
            <p className="text-xs font-semibold text-destructive">{loadError}</p>
            <p className="text-[11px] text-muted-foreground">
              Puedes cambiar a Visor Clásico en la barra inferior sin perder la animación.
            </p>
          </div>
        )}

        {/* Leyenda anatómica */}
        {isLegendVisible && (
          <div className="pointer-events-none absolute bottom-3 left-3 right-3 sm:right-auto sm:max-w-[80%] px-3 py-2 pr-8 rounded-lg bg-card/88 dark:bg-slate-950/82 backdrop-blur-xs border border-border/70 text-[11px] text-foreground shadow-xs space-y-1">
            <button
              type="button"
              onClick={() =>
                onToggleLegend ? onToggleLegend() : setInternalShowLegend(false)
              }
              aria-label="Ocultar leyenda de músculos"
              title="Ocultar leyenda"
              className="pointer-events-auto absolute top-1.5 right-1.5 w-6 h-6 rounded-md flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted/80 transition-colors"
            >
              <X className="w-3.5 h-3.5" />
            </button>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="inline-flex items-center gap-1.5 font-semibold text-rose-600 dark:text-rose-300">
                <span className="w-2 h-2 rounded-full bg-rose-500 shadow-[0_0_6px_rgba(244,63,94,0.85)]" />
                <span>Primario:</span>
              </span>
              <span className="text-foreground font-medium">{primaryLabels}</span>
            </div>
            {secondaryLabels && (
              <div className="flex items-center gap-2 flex-wrap">
                <span className="inline-flex items-center gap-1.5 font-semibold text-amber-600 dark:text-amber-300">
                  <span className="w-2 h-2 rounded-full bg-amber-400 shadow-[0_0_6px_rgba(250,204,21,0.75)]" />
                  <span>Secundario:</span>
                </span>
                <span className="text-muted-foreground dark:text-slate-300">{secondaryLabels}</span>
              </div>
            )}
            <div className="pt-0.5 flex items-center gap-2">
              <span className="text-[10px] uppercase tracking-wider text-muted-foreground shrink-0">
                Activación
              </span>
              <div className="flex-1 h-1.5 rounded-full bg-muted dark:bg-slate-800 overflow-hidden min-w-[72px]">
                <div
                  ref={tensionBarRef}
                  className="h-full rounded-full bg-gradient-to-r from-rose-500 via-red-500 to-amber-400 transition-[width] duration-75"
                  style={{ width: highlightMuscles ? '25%' : '0%' }}
                />
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Deslizador interactivo para recorrer la repetición fotograma a fotograma */}
      <div className="min-h-[42px] rounded-xl border border-border/60 bg-muted/30 px-3.5 py-2 flex items-center gap-3">
        <span className="text-[11px] font-semibold text-muted-foreground shrink-0">
          Recorrido
        </span>
        <input
          type="range"
          min={0}
          max={100}
          step={1}
          value={progressPct}
          aria-label="Progreso de la repetición"
          onPointerDown={() => {
            scrubbingRef.current = true;
          }}
          onPointerUp={() => {
            scrubbingRef.current = false;
          }}
          onChange={(e) => handleScrubChange(Number(e.target.value))}
          className="w-full accent-blue-600 cursor-pointer"
        />
        <span className="text-xs font-bold tabular-nums text-foreground w-10 text-right shrink-0">
          {progressPct}%
        </span>
      </div>

      <p className="text-[11px] text-muted-foreground text-center">
        {BASE_MANNEQUIN_CREDIT}
      </p>
    </div>
  );
}
