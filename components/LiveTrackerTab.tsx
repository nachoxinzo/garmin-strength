'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  ArrowDownRight,
  Award,
  Bell,
  BellOff,
  Box,
  Check,
  CheckCircle2,
  Clock,
  Dumbbell,
  FileSpreadsheet,
  Flame,
  FolderOpen,
  Link2,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Shuffle,
  SkipForward,
  Sparkles,
  Square,
  Target,
  Timer,
  Trash2,
  TrendingUp,
  Trophy,
  Unlink,
  Volume2,
  VolumeX,
  X
} from 'lucide-react';
import { StrengthRoutine } from '@/lib/types';
import { CatalogExercise, isTimedExercise } from '@/lib/exercise-catalog';
import { loadGarminWellnessSnapshot } from '@/lib/garmin-wellness-client';
import {
  DbWorkoutLog,
  getWorkoutLogsCsvFromSupabase,
  isSupabaseConfigured,
  parseCsvToDbLogs,
  syncWorkoutLogsToSupabase,
} from '@/lib/supabase';
import { stripGarminImportedRowsForDate } from '@/lib/strength-sync-merger';
import {
  EffortRating,
  ExerciseProgressRecord,
  loadProgressionHistory,
  recordSingleExerciseCompletion
} from '@/lib/progressive-overload-engine';
import {
  clearActiveLiveSession,
  computeLiveElapsedSeconds,
  computeRestRemainingSeconds,
  loadActiveLiveSession,
  saveActiveLiveSession,
} from '@/lib/live-workout-storage';
import {
  buildSupersetMetaMap,
  cleanupSingletonSupersets,
  dissolveSupersetGroup,
  evaluateSupersetPostSet,
  togglePartnerInSuperset,
  unlinkExerciseFromSuperset,
} from '@/lib/live-supersets';
import {
  buildLastSessionSetsMap,
  ExerciseLastSessionSets,
  lookupLastSessionSet,
} from '@/lib/last-session-sets';
import { getExpertGymExercises } from '@/lib/expert-gym-guide';
import { generateSingleWarmupSet, generateWarmupRamp } from '@/lib/warmup-calculator';
import { calculateBarbellPlates } from '@/lib/plate-calculator';
import { ExerciseNoteRecord, loadExerciseNotes } from '@/lib/exercise-notes';
import { Exercise3DModal } from './Exercise3DModal';
import ExerciseSwapModal from './ExerciseSwapModal';
import LiveAddExerciseModal from './LiveAddExerciseModal';
import { NumericInput } from './NumericInput';
import { useWakeLock } from '@/lib/use-wake-lock';
import type { GoogleHealthWorkoutInput } from '@/lib/google-health-client';
import {
  buildGoogleHealthFingerprint,
  syncWorkoutsToGoogleHealthClient,
} from '@/lib/google-health-sync';
import {
  clearRestNotifications,
  getNotificationPermissionState,
  requestRestNotificationPermission,
  showOrUpdateRestNotification,
  startLockScreenMediaSession,
  stopLockScreenMediaSession,
  updateLockScreenMediaSession,
} from '@/lib/rest-lockscreen-controller';

type PrBadgeType = '1rm' | 'volume' | 'both';

interface LiveSetRow {
  id: string;
  weightKg: number;
  reps: number;
  completed: boolean;
  prType?: PrBadgeType;
  isWarmup?: boolean;
}

interface WorkoutObjectiveReport {
  durationSeconds: number;
  completionPct: number;
  completedSets: number;
  totalSets: number;
  volumeKg: number;
  densityKgPerMin: number;
  prsBeaten: { exerciseName: string; detail: string }[];
  muscleBreakdown: { muscle: string; sets: number }[];
  verdictTitle: string;
  verdictBody: string;
}

interface LiveExerciseState {
  blockId: string;
  exercise: StrengthRoutine['blocks'][number]['exercise'];
  restSeconds: number;
  supersetGroupId?: string;
  sets: LiveSetRow[];
  effort: EffortRating;
}

interface ActiveTimedSetState {
  exIndex: number;
  setIndex: number;
  exerciseName: string;
  setNumber: number;
  phase: 'prep' | 'active';
  targetSeconds: number;
  phaseEndsAtMs: number;
  activeStartedAtMs: number | null;
  remainingSeconds: number;
  elapsedHoldSeconds: number;
}

interface LiveTrackerTabProps {
  routine: StrengthRoutine;
  onOpenCatalog: () => void;
  onWorkoutSaved: (updatedHistory: Record<string, ExerciseProgressRecord>, summaryText: string) => void;
  onApplyNextProgression?: () => void;
  savedRoutines?: StrengthRoutine[];
  onSelectSavedRoutine?: (routine: StrengthRoutine) => void;
  onOpenHevyImport?: () => void;
  onUpdateRestSeconds?: (blockId: string | 'ALL', restSeconds: number) => void;
  onSwapLiveExercise?: (blockId: string, alternativeExercise: CatalogExercise, newWeightKg: number) => void;
  onAddLiveExercise?: (
    exercise: CatalogExercise,
    config: { sets: number; reps: number; weightKg: number; restSeconds: number },
    blockId: string
  ) => void;
  onRemoveLiveExercise?: (blockId: string) => void;
}

function computeEpley1RM(weightKg: number, reps: number): number {
  if (weightKg <= 0) return 0;
  if (reps <= 1) return weightKg;
  return Math.round(weightKg * (1 + reps / 30) * 10) / 10;
}

function playPrCelebrationChime() {
  playRestBeep(523.25, 0.12); // C5
  setTimeout(() => playRestBeep(659.25, 0.12), 110); // E5
  setTimeout(() => playRestBeep(783.99, 0.25), 220); // G5
}

function playRestBeep(frequency = 880, duration = 0.2) {
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(frequency, ctx.currentTime);
    gain.gain.setValueAtTime(0.25, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + duration);
  } catch {
    // ignore
  }
}

function triggerVibration(pattern: number[] = [150, 80, 150]) {
  try {
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      navigator.vibrate(pattern);
    }
  } catch {
    // ignore
  }
}

function formatDuration(totalSeconds: number): string {
  const hrs = Math.floor(totalSeconds / 3600);
  const mins = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

export function LiveTrackerTab({
  routine,
  onOpenCatalog,
  onWorkoutSaved,
  onApplyNextProgression,
  savedRoutines = [],
  onSelectSavedRoutine,
  onOpenHevyImport,
  onUpdateRestSeconds,
  onSwapLiveExercise,
  onAddLiveExercise,
  onRemoveLiveExercise,
}: LiveTrackerTabProps) {
  const [history, setHistory] = useState<Record<string, ExerciseProgressRecord>>({});
  const [lastSessionSetsMap, setLastSessionSetsMap] = useState<Record<string, ExerciseLastSessionSets>>({});
  const [notesMap, setNotesMap] = useState<Record<string, ExerciseNoteRecord>>({});
  const [liveExercises, setLiveExercises] = useState<LiveExerciseState[]>([]);

  // Mapa de fichas expertas para enriquecer el visor 3D contextual
  const expertMap = useMemo(() => {
    const list = getExpertGymExercises();
    return new Map(list.map((e) => [e.exerciseId, e]));
  }, []);

  // Estados de Visor 3D, Celebración de PR y Reporte Objetivo
  const [active3DExercise, setActive3DExercise] = useState<StrengthRoutine['blocks'][number]['exercise'] | null>(null);
  const [prToast, setPrToast] = useState<{ title: string; subtitle: string } | null>(null);
  const [objectiveReport, setObjectiveReport] = useState<WorkoutObjectiveReport | null>(null);
  const [googleHealthSync, setGoogleHealthSync] = useState<{
    status: 'idle' | 'syncing' | 'synced' | 'error';
    message?: string;
    payload?: GoogleHealthWorkoutInput & { fingerprint?: string };
  }>({ status: 'idle' });

  // Cronómetro global de la sesión (basado en reloj de pared para sobrevivir a cambios de pestaña)
  const [isSessionActive, setIsSessionActive] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [accumulatedElapsedMs, setAccumulatedElapsedMs] = useState(0);
  const [runningSinceMs, setRunningSinceMs] = useState<number | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [isFinished, setIsFinished] = useState(false);
  const [activeRoutineMeta, setActiveRoutineMeta] = useState<{ id: string; name: string }>({
    id: routine.id,
    name: routine.name,
  });

  // Temporizador automático de descanso entre series (basado en timestamp objetivo)
  const [restEndsAtMs, setRestEndsAtMs] = useState<number | null>(null);
  const [restRemaining, setRestRemaining] = useState(0);
  const [restTotal, setRestTotal] = useState(0);
  const [isRestRunning, setIsRestRunning] = useState(false);
  const [restExerciseName, setRestExerciseName] = useState('');
  const [isOledRestMode, setIsOledRestMode] = useState(false);
  const [notifPermission, setNotifPermission] = useState<NotificationPermission | 'unsupported'>('default');
  const [lockScreenAlertsEnabled, setLockScreenAlertsEnabled] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [editingRestExIndex, setEditingRestExIndex] = useState<number | null>(null);
  const [editingSupersetBlockId, setEditingSupersetBlockId] = useState<string | null>(null);
  const [supersetPrompt, setSupersetPrompt] = useState<{
    nextBlockId: string;
    nextExerciseName: string;
    nextSlotLabel: string;
    groupLabel: string;
    roundNumber: number;
    fallbackRestSeconds: number;
  } | null>(null);
  const [swappingExIndex, setSwappingExIndex] = useState<number | null>(null);
  const [isAddExerciseModalOpen, setIsAddExerciseModalOpen] = useState(false);
  const [activeTimedSet, setActiveTimedSet] = useState<ActiveTimedSetState | null>(null);
  const skipNextRoutineSyncRef = useRef(false);
  const hasHydratedSessionRef = useRef(false);
  const lastRestBeepSecondRef = useRef<number | null>(null);
  const lastTimedBeepSecondRef = useRef<number | null>(null);
  const lastNotifSecondRef = useRef<number | null>(null);
  const finishCtaRef = useRef<HTMLDivElement | null>(null);
  const exerciseCardRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const supersetMetaMap = useMemo(() => buildSupersetMetaMap(liveExercises), [liveExercises]);

  // Mantener pantalla encendida mientras el entreno está activo, en modo OLED o cronometrando plancha
  useWakeLock((isSessionActive && !isFinished) || (isRestRunning && isOledRestMode) || activeTimedSet !== null);

  // Cargar historial previo, estado de notificaciones y notas técnicas
  useEffect(() => {
    const perm = getNotificationPermissionState();
    setNotifPermission(perm);
    if (perm === 'granted') {
      setLockScreenAlertsEnabled(true);
    }

    const progHistory = loadProgressionHistory();
    setHistory(progHistory);
    setNotesMap(loadExerciseNotes());

    const rawCsv = typeof window !== 'undefined' ? localStorage.getItem('hevy_raw_csv_cache') : '';
    setLastSessionSetsMap(buildLastSessionSetsMap(rawCsv, progHistory));

    if ((!rawCsv || rawCsv.trim().length === 0) && isSupabaseConfigured()) {
      void getWorkoutLogsCsvFromSupabase().then((cloudCsv) => {
        if (!cloudCsv) return;
        try {
          localStorage.setItem('hevy_raw_csv_cache', cloudCsv);
        } catch {
          // ignore
        }
        setLastSessionSetsMap(buildLastSessionSetsMap(cloudCsv, progHistory));
      });
    }
  }, []);

  // Hidratar sesión en vivo activa si el usuario vuelve de otra pestaña o recarga
  useEffect(() => {
    const saved = loadActiveLiveSession();
    hasHydratedSessionRef.current = true;
    if (saved && saved.isSessionActive && saved.liveExercises.length > 0) {
      setLiveExercises(saved.liveExercises);
      setIsSessionActive(true);
      setIsPaused(saved.isPaused);
      setIsFinished(false);
      setAccumulatedElapsedMs(saved.accumulatedElapsedMs);
      setRunningSinceMs(saved.runningSinceMs);
      setElapsedSeconds(computeLiveElapsedSeconds(saved));
      setSoundEnabled(saved.soundEnabled);
      setActiveRoutineMeta({
        id: saved.routineId || routine.id,
        name: saved.routineName || routine.name,
      });

      if (saved.restEndsAtMs !== null) {
        const rem = computeRestRemainingSeconds(saved);
        if (rem > 0) {
          const activeLabel =
            saved.liveExercises.find((ex) => ex.sets.some((s) => !s.completed))?.exercise.name ||
            saved.liveExercises[0]?.exercise.name ||
            'Descanso';
          setRestExerciseName(activeLabel);
          setRestEndsAtMs(saved.restEndsAtMs);
          setRestTotal(saved.restTotalSeconds);
          setRestRemaining(rem);
          setIsRestRunning(true);
        } else {
          setRestEndsAtMs(null);
          setRestRemaining(0);
          setIsRestRunning(false);
        }
      }
    }
    return () => {
      stopLockScreenMediaSession();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (skipNextRoutineSyncRef.current) {
      skipNextRoutineSyncRef.current = false;
      return;
    }

    // Nunca sobrescribir si hay una sesión activa hidratada o en curso
    const persisted = loadActiveLiveSession();
    if (isSessionActive || (persisted && persisted.isSessionActive && persisted.liveExercises.length > 0)) {
      return;
    }

    setActiveRoutineMeta({ id: routine.id, name: routine.name });
    setLiveExercises(
      routine.blocks.map((block) => ({
        blockId: block.id,
        exercise: block.exercise,
        restSeconds: block.restSeconds ?? 90,
        supersetGroupId: block.supersetGroupId,
        effort: 'optimal',
        sets: Array.from({ length: block.sets }, (_, i) => ({
          id: `${block.id}-s-${i}`,
          weightKg: block.weightKg,
          reps: block.reps,
          completed: false,
        })),
      }))
    );
  }, [routine, isSessionActive]);

  // Persistir automáticamente la sesión en curso cada vez que cambia su estado
  useEffect(() => {
    if (!hasHydratedSessionRef.current) return;
    if (!isSessionActive || isFinished || liveExercises.length === 0) return;
    saveActiveLiveSession({
      routineId: activeRoutineMeta.id,
      routineName: activeRoutineMeta.name,
      isSessionActive: true,
      isPaused,
      accumulatedElapsedMs,
      runningSinceMs,
      restEndsAtMs,
      restTotalSeconds: restTotal,
      soundEnabled,
      liveExercises,
      updatedAtMs: Date.now(),
    });
  }, [
    isSessionActive,
    isFinished,
    isPaused,
    accumulatedElapsedMs,
    runningSinceMs,
    restEndsAtMs,
    restTotal,
    soundEnabled,
    liveExercises,
    activeRoutineMeta,
  ]);

  // Tick del cronómetro global usando reloj real (no se detiene al cambiar de pestaña)
  useEffect(() => {
    if (!isSessionActive || isPaused || isFinished || runningSinceMs === null) return;

    const updateClock = () => {
      const next = Math.max(
        0,
        Math.floor((accumulatedElapsedMs + Math.max(0, Date.now() - runningSinceMs)) / 1000)
      );
      setElapsedSeconds(next);
    };

    updateClock();
    const timer = setInterval(updateClock, 1000);
    const onVisibility = () => {
      if (!document.hidden) updateClock();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [isSessionActive, isPaused, isFinished, accumulatedElapsedMs, runningSinceMs]);

  const stopRestTimer = () => {
    setIsRestRunning(false);
    setRestEndsAtMs(null);
    setRestRemaining(0);
    setIsOledRestMode(false);
    lastRestBeepSecondRef.current = null;
    lastNotifSecondRef.current = null;
    stopLockScreenMediaSession();
    void clearRestNotifications();
  };

  const launchRestTimer = (restSecs: number, label: string) => {
    if (restSecs <= 0) return;
    lastRestBeepSecondRef.current = null;
    lastNotifSecondRef.current = restSecs;
    setRestExerciseName(label);
    setRestTotal(restSecs);
    setRestRemaining(restSecs);
    setRestEndsAtMs(Date.now() + restSecs * 1000);
    setIsRestRunning(true);
    startLockScreenMediaSession(label, restSecs, restSecs, stopRestTimer);
    if (lockScreenAlertsEnabled) {
      void showOrUpdateRestNotification({
        exerciseName: label,
        remainingSeconds: restSecs,
        totalSeconds: restSecs,
      });
    }
  };

  const applyPostSetTiming = (
    updatedExercises: LiveExerciseState[],
    exIndex: number,
    setIndex: number,
    fallbackLabel: string,
    fallbackRestSecs: number
  ) => {
    const targetExercise = updatedExercises[exIndex];
    const isLastExerciseSet =
      exIndex === updatedExercises.length - 1 &&
      setIndex === (targetExercise?.sets.length ?? 0) - 1;
    const remainingIncompleteOther = updatedExercises.some((ex, eIdx) =>
      ex.sets.some((s, sIdx) => !(eIdx === exIndex && sIdx === setIndex) && !s.completed)
    );
    const completesFinalWorkoutSet = isLastExerciseSet || !remainingIncompleteOther;

    if (completesFinalWorkoutSet) {
      stopRestTimer();
      setSupersetPrompt(null);
      setTimeout(() => {
        finishCtaRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 80);
      return;
    }

    const supersetDecision = evaluateSupersetPostSet(updatedExercises, exIndex, setIndex);
    if (supersetDecision?.action === 'advance') {
      stopRestTimer();
      setSupersetPrompt({
        nextBlockId: supersetDecision.nextBlockId,
        nextExerciseName: supersetDecision.nextExerciseName,
        nextSlotLabel: supersetDecision.nextSlotLabel,
        groupLabel: supersetDecision.groupLabel,
        roundNumber: supersetDecision.roundNumber,
        fallbackRestSeconds: supersetDecision.fallbackRestSeconds,
      });
      return;
    }

    setSupersetPrompt(null);
    if (supersetDecision?.action === 'rest') {
      launchRestTimer(supersetDecision.restSeconds, supersetDecision.restLabel);
      return;
    }

    launchRestTimer(fallbackRestSecs, fallbackLabel);
  };

  // Tick del temporizador de descanso automático usando timestamp objetivo
  useEffect(() => {
    if (!isRestRunning || restEndsAtMs === null) return;

    const activeLabel =
      restExerciseName ||
      liveExercises.find((ex) => ex.sets.some((s) => !s.completed))?.exercise.name ||
      'Entreno en curso';

    const checkRest = () => {
      const rem = Math.max(0, Math.ceil((restEndsAtMs - Date.now()) / 1000));
      if (rem <= 0) {
        setRestRemaining(0);
        setIsRestRunning(false);
        setRestEndsAtMs(null);
        setIsOledRestMode(false);
        lastRestBeepSecondRef.current = null;
        lastNotifSecondRef.current = null;
        stopLockScreenMediaSession();
        if (soundEnabled) playRestBeep(1046, 0.35);
        triggerVibration([200, 100, 200]);
        if (lockScreenAlertsEnabled || (typeof Notification !== 'undefined' && Notification.permission === 'granted' && document.hidden)) {
          void showOrUpdateRestNotification({
            exerciseName: activeLabel,
            remainingSeconds: 0,
            totalSeconds: restTotal || 90,
            finished: true,
          });
        }
        return;
      }

      updateLockScreenMediaSession(activeLabel, rem, restTotal || rem);

      if (
        lockScreenAlertsEnabled &&
        (lastNotifSecondRef.current === null ||
          (document.hidden && Math.abs(lastNotifSecondRef.current - rem) >= 5))
      ) {
        lastNotifSecondRef.current = rem;
        void showOrUpdateRestNotification({
          exerciseName: activeLabel,
          remainingSeconds: rem,
          totalSeconds: restTotal || rem,
        });
      }

      if (rem <= 3 && soundEnabled && lastRestBeepSecondRef.current !== rem) {
        lastRestBeepSecondRef.current = rem;
        playRestBeep(660, 0.1);
      }
      setRestRemaining(rem);
    };

    checkRest();
    const timer = setInterval(checkRest, 500);
    const onVis = () => {
      checkRest();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [
    isRestRunning,
    restEndsAtMs,
    restTotal,
    restExerciseName,
    liveExercises,
    soundEnabled,
    lockScreenAlertsEnabled,
  ]);

  const stats = useMemo(() => {
    let completedSets = 0;
    let totalSets = 0;
    let volumeKg = 0;

    for (const ex of liveExercises) {
      const timed = isTimedExercise(ex.exercise);
      for (const s of ex.sets) {
        totalSets += 1;
        if (s.completed) {
          completedSets += 1;
          volumeKg += timed ? s.weightKg : s.weightKg * s.reps;
        }
      }
    }
    return { completedSets, totalSets, volumeKg: Math.round(volumeKg) };
  }, [liveExercises]);

  const lastExercise = liveExercises[liveExercises.length - 1];
  const lastSetOfWorkout = lastExercise?.sets[lastExercise.sets.length - 1];
  const isLastSetCompleted = Boolean(lastSetOfWorkout?.completed);
  const areAllSetsCompleted = stats.totalSets > 0 && stats.completedSets === stats.totalSets;
  const showBottomFinishCta =
    !isFinished && liveExercises.length > 0 && (isLastSetCompleted || areAllSetsCompleted);

  const handleStartSession = () => {
    const now = Date.now();
    setIsSessionActive(true);
    setIsPaused(false);
    setIsFinished(false);
    setAccumulatedElapsedMs(0);
    setRunningSinceMs(now);
    setElapsedSeconds(0);
    setActiveRoutineMeta({ id: routine.id, name: routine.name });
  };

  const handleTogglePause = () => {
    if (isPaused) {
      setRunningSinceMs(Date.now());
      setIsPaused(false);
    } else {
      const delta = runningSinceMs !== null ? Math.max(0, Date.now() - runningSinceMs) : 0;
      const nextAcc = accumulatedElapsedMs + delta;
      setAccumulatedElapsedMs(nextAcc);
      setRunningSinceMs(null);
      setElapsedSeconds(Math.floor(nextAcc / 1000));
      setIsPaused(true);
    }
  };

  const completeTimedSetAndLaunchRest = (
    exIndex: number,
    setIndex: number,
    heldSeconds: number
  ) => {
    const targetExercise = liveExercises[exIndex];
    const targetSet = targetExercise?.sets[setIndex];
    setActiveTimedSet(null);
    lastTimedBeepSecondRef.current = null;
    if (!targetExercise || !targetSet) return;

    const finalSeconds = Math.max(1, Math.round(heldSeconds));

    const updatedExercises = liveExercises.map((ex, eIdx) => {
      if (eIdx !== exIndex) return ex;
      return {
        ...ex,
        sets: ex.sets.map((s, sIdx) =>
          sIdx === setIndex
            ? { ...s, reps: finalSeconds, completed: true, prType: undefined }
            : s
        ),
      };
    });
    setLiveExercises(updatedExercises);

    if (soundEnabled) {
      playRestBeep(1046, 0.3);
    }
    triggerVibration([150, 80, 200]);

    applyPostSetTiming(
      updatedExercises,
      exIndex,
      setIndex,
      targetExercise.exercise.name,
      targetExercise.restSeconds ?? 90
    );
  };

  // Tick de preparación (3-2-1) y cuenta atrás de ejercicios isométricos por tiempo (planchas)
  useEffect(() => {
    if (!activeTimedSet) return;

    const tickTimed = () => {
      const now = Date.now();
      if (activeTimedSet.phase === 'prep') {
        const rem = Math.max(0, Math.ceil((activeTimedSet.phaseEndsAtMs - now) / 1000));
        if (rem <= 0) {
          lastTimedBeepSecondRef.current = null;
          if (soundEnabled) playRestBeep(1046, 0.22);
          triggerVibration([150]);
          setActiveTimedSet((prev) =>
            prev
              ? {
                  ...prev,
                  phase: 'active',
                  activeStartedAtMs: now,
                  phaseEndsAtMs: now + prev.targetSeconds * 1000,
                  remainingSeconds: prev.targetSeconds,
                  elapsedHoldSeconds: 0,
                }
              : null
          );
          return;
        }
        if (rem !== lastTimedBeepSecondRef.current) {
          lastTimedBeepSecondRef.current = rem;
          if (soundEnabled) playRestBeep(660, 0.1);
          setActiveTimedSet((prev) => (prev ? { ...prev, remainingSeconds: rem } : null));
        }
        return;
      }

      // Fase activa de ejecución
      const rem = Math.max(0, Math.ceil((activeTimedSet.phaseEndsAtMs - now) / 1000));
      const held = Math.max(
        0,
        Math.floor((now - (activeTimedSet.activeStartedAtMs ?? now)) / 1000)
      );
      if (rem <= 0) {
        completeTimedSetAndLaunchRest(
          activeTimedSet.exIndex,
          activeTimedSet.setIndex,
          activeTimedSet.targetSeconds
        );
        return;
      }

      if (rem <= 3 && soundEnabled && lastTimedBeepSecondRef.current !== rem) {
        lastTimedBeepSecondRef.current = rem;
        playRestBeep(660, 0.1);
      }

      setActiveTimedSet((prev) =>
        prev
          ? {
              ...prev,
              remainingSeconds: rem,
              elapsedHoldSeconds: held,
            }
          : null
      );
    };

    const interval = setInterval(tickTimed, 200);
    return () => clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTimedSet, soundEnabled, lockScreenAlertsEnabled]);

  const handleStartTimedSet = (exIndex: number, setIndex: number) => {
    const targetExercise = liveExercises[exIndex];
    const targetSet = targetExercise?.sets[setIndex];
    if (!targetExercise || !targetSet) return;

    if (!isSessionActive) {
      const now = Date.now();
      setIsSessionActive(true);
      setIsPaused(false);
      setIsFinished(false);
      setAccumulatedElapsedMs(0);
      setRunningSinceMs(now);
      setActiveRoutineMeta({ id: routine.id, name: routine.name });
    }

    stopRestTimer();
    const workingSetNumber = targetExercise.sets
      .slice(0, setIndex + 1)
      .filter((s) => !s.isWarmup).length;
    const targetSeconds = Math.max(5, targetSet.reps || 45);
    const now = Date.now();

    lastTimedBeepSecondRef.current = 3;
    if (soundEnabled) playRestBeep(660, 0.1);

    setActiveTimedSet({
      exIndex,
      setIndex,
      exerciseName: targetExercise.exercise.name,
      setNumber: Math.max(1, workingSetNumber),
      phase: 'prep',
      targetSeconds,
      phaseEndsAtMs: now + 3000,
      activeStartedAtMs: null,
      remainingSeconds: 3,
      elapsedHoldSeconds: 0,
    });
  };

  const handleSkipTimedPrep = () => {
    if (!activeTimedSet || activeTimedSet.phase !== 'prep') return;
    const now = Date.now();
    lastTimedBeepSecondRef.current = null;
    if (soundEnabled) playRestBeep(1046, 0.2);
    triggerVibration([120]);
    setActiveTimedSet((prev) =>
      prev
        ? {
            ...prev,
            phase: 'active',
            activeStartedAtMs: now,
            phaseEndsAtMs: now + prev.targetSeconds * 1000,
            remainingSeconds: prev.targetSeconds,
            elapsedHoldSeconds: 0,
          }
        : null
    );
  };

  const handleStopTimedSetEarly = () => {
    if (!activeTimedSet || activeTimedSet.phase !== 'active') return;
    const held = Math.max(
      1,
      Math.min(
        activeTimedSet.targetSeconds,
        Math.round((Date.now() - (activeTimedSet.activeStartedAtMs ?? Date.now())) / 1000)
      )
    );
    completeTimedSetAndLaunchRest(activeTimedSet.exIndex, activeTimedSet.setIndex, held);
  };

  const handleCancelTimedSet = () => {
    setActiveTimedSet(null);
    lastTimedBeepSecondRef.current = null;
  };

  const handleToggleLockScreenAlerts = async () => {
    if (notifPermission === 'unsupported') return;
    if (notifPermission === 'granted') {
      setLockScreenAlertsEnabled((prev) => {
        const next = !prev;
        if (!next) void clearRestNotifications();
        return next;
      });
      return;
    }
    const result = await requestRestNotificationPermission();
    setNotifPermission(result);
    if (result === 'granted') {
      setLockScreenAlertsEnabled(true);
    }
  };

  const handleResetSession = () => {
    clearActiveLiveSession();
    stopRestTimer();
    setActiveTimedSet(null);
    lastTimedBeepSecondRef.current = null;
    setIsSessionActive(false);
    setIsPaused(false);
    setAccumulatedElapsedMs(0);
    setRunningSinceMs(null);
    setElapsedSeconds(0);
    setIsFinished(false);
    setObjectiveReport(null);
    setGoogleHealthSync({ status: 'idle' });
    setPrToast(null);
    setEditingSupersetBlockId(null);
    setSupersetPrompt(null);
    setActiveRoutineMeta({ id: routine.id, name: routine.name });
    setLiveExercises(
      routine.blocks.map((block) => ({
        blockId: block.id,
        exercise: block.exercise,
        restSeconds: block.restSeconds ?? 90,
        supersetGroupId: block.supersetGroupId,
        effort: 'optimal',
        sets: Array.from({ length: block.sets }, (_, i) => ({
          id: `${block.id}-s-${i}`,
          weightKg: block.weightKg,
          reps: block.reps,
          completed: false,
        })),
      }))
    );
  };

  const handleDiscardSession = () => {
    if (
      !window.confirm(
        '¿Descartar el entrenamiento en curso? Se perderán las series marcadas en esta sesión.'
      )
    ) {
      return;
    }
    handleResetSession();
  };

  const toggleSetCompleted = (exIndex: number, setIndex: number) => {
    if (!isSessionActive) {
      const now = Date.now();
      setIsSessionActive(true);
      setIsPaused(false);
      setIsFinished(false);
      setAccumulatedElapsedMs(0);
      setRunningSinceMs(now);
      setActiveRoutineMeta({ id: routine.id, name: routine.name });
    }

    const targetExercise = liveExercises[exIndex];
    const targetSet = targetExercise?.sets[setIndex];
    if (!targetExercise || !targetSet) return;

    const willComplete = !targetSet.completed;
    let detectedPrType: PrBadgeType | undefined = undefined;

    if (willComplete && targetSet.weightKg > 0 && targetSet.reps > 0) {
      const prevRecord = history[targetExercise.exercise.id];
      const current1RM = computeEpley1RM(targetSet.weightKg, targetSet.reps);
      const currentVol = targetSet.weightKg * targetSet.reps;

      // Máximos ya logrados en series anteriores de esta misma sesión
      const sessionCompletedSets = targetExercise.sets.filter((s, idx) => idx !== setIndex && s.completed);
      const sessionBest1RM = sessionCompletedSets.reduce(
        (max, s) => Math.max(max, computeEpley1RM(s.weightKg, s.reps)),
        0
      );
      const sessionBestVol = sessionCompletedSets.reduce(
        (max, s) => Math.max(max, s.weightKg * s.reps),
        0
      );

      const prevBest1RM = Math.max(prevRecord?.bestEstimated1RM || 0, sessionBest1RM);
      const prevBestVol = Math.max(
        (prevRecord?.bestWeightKg || 0) * (prevRecord?.bestReps || 0),
        sessionBestVol
      );

      const beat1RM = prevBest1RM > 0 && current1RM > prevBest1RM;
      const beatVolume = prevBestVol > 0 && currentVol > prevBestVol;

      if (beat1RM && beatVolume) detectedPrType = 'both';
      else if (beat1RM) detectedPrType = '1rm';
      else if (beatVolume) detectedPrType = 'volume';

      if (detectedPrType) {
        setPrToast({
          title: `¡NUEVO RÉCORD EN ${targetExercise.exercise.name.toUpperCase()}!`,
          subtitle:
            detectedPrType === 'both'
              ? `Superaste tu mejor 1RM (${current1RM} kg) y volumen de serie (${currentVol} kg)`
              : detectedPrType === '1rm'
              ? `Nuevo 1RM estimado: ${current1RM} kg (${targetSet.weightKg} kg × ${targetSet.reps})`
              : `Nuevo récord de volumen en una serie: ${currentVol} kg`,
        });
        setTimeout(() => setPrToast(null), 4500);
      }
    }

    const updatedExercises = liveExercises.map((ex, eIdx) => {
      if (eIdx !== exIndex) return ex;
      return {
        ...ex,
        sets: ex.sets.map((s, sIdx) =>
          sIdx === setIndex
            ? { ...s, completed: willComplete, prType: willComplete ? detectedPrType : undefined }
            : s
        ),
      };
    });
    setLiveExercises(updatedExercises);

    if (willComplete) {
      if (soundEnabled) {
        if (detectedPrType) playPrCelebrationChime();
        else playRestBeep(784, 0.14);
      }
      triggerVibration(detectedPrType ? [120, 60, 120, 60, 220] : [80]);

      applyPostSetTiming(
        updatedExercises,
        exIndex,
        setIndex,
        targetExercise.exercise.name,
        targetExercise.restSeconds ?? 90
      );
    }
  };

  const updateSetField = (
    exIndex: number,
    setIndex: number,
    field: 'weightKg' | 'reps',
    value: number
  ) => {
    setLiveExercises((prev) =>
      prev.map((ex, eIdx) => {
        if (eIdx !== exIndex) return ex;
        return {
          ...ex,
          sets: ex.sets.map((s, sIdx) =>
            sIdx === setIndex ? { ...s, [field]: Math.max(0, value) } : s
          ),
        };
      })
    );
  };

  const [dismissedWarmupExercises, setDismissedWarmupExercises] = useState<Record<number, boolean>>({});

  const addWarmupRampToExercise = (exIndex: number, mode: 'single' | 'ramp' = 'single') => {
    setLiveExercises((prev) =>
      prev.map((ex, eIdx) => {
        if (eIdx !== exIndex) return ex;
        // Evitar duplicar si ya tiene calentamiento
        if (ex.sets.some((s) => s.isWarmup)) return ex;
        const targetWeight = Math.max(...ex.sets.map((s) => s.weightKg), 0);
        const isBarbell = ex.exercise.equipment === 'Barra';
        const setsToInsert =
          mode === 'single'
            ? (() => {
                const single = generateSingleWarmupSet(targetWeight, isBarbell);
                return single ? [single] : [];
              })()
            : generateWarmupRamp(targetWeight, isBarbell);
        if (setsToInsert.length === 0) return ex;
        const warmupRows: LiveSetRow[] = setsToInsert.map((r, i) => ({
          id: `${ex.blockId}-wu-${Date.now()}-${i}`,
          weightKg: r.weightKg,
          reps: r.reps,
          completed: false,
          isWarmup: true,
        }));
        return {
          ...ex,
          sets: [...warmupRows, ...ex.sets],
        };
      })
    );
  };

  const addSetToExercise = (exIndex: number) => {
    setLiveExercises((prev) =>
      prev.map((ex, eIdx) => {
        if (eIdx !== exIndex) return ex;
        const lastSet = ex.sets[ex.sets.length - 1];
        return {
          ...ex,
          sets: [
            ...ex.sets,
            {
              id: `${ex.blockId}-s-${Date.now()}`,
              weightKg: lastSet ? lastSet.weightKg : 20,
              reps: lastSet ? lastSet.reps : 10,
              completed: false,
            },
          ],
        };
      })
    );
  };

  const removeSetFromExercise = (exIndex: number, setIndex: number) => {
    setLiveExercises((prev) =>
      prev.map((ex, eIdx) => {
        if (eIdx !== exIndex || ex.sets.length <= 1) return ex;
        return {
          ...ex,
          sets: ex.sets.filter((_, sIdx) => sIdx !== setIndex),
        };
      })
    );
  };

  const setExerciseEffort = (exIndex: number, effort: EffortRating) => {
    setLiveExercises((prev) =>
      prev.map((ex, eIdx) => (eIdx === exIndex ? { ...ex, effort } : ex))
    );
  };

  const updateExerciseRestSeconds = (exIndex: number, nextSeconds: number) => {
    const clamped = Math.max(0, Math.min(600, Math.round(nextSeconds)));
    const targetBlockId = liveExercises[exIndex]?.blockId;
    setLiveExercises((prev) =>
      prev.map((ex, eIdx) => (eIdx === exIndex ? { ...ex, restSeconds: clamped } : ex))
    );
    if (onUpdateRestSeconds && targetBlockId) {
      skipNextRoutineSyncRef.current = true;
      onUpdateRestSeconds(targetBlockId, clamped);
    }
  };

  const applyRestToAllExercises = (nextSeconds: number) => {
    const clamped = Math.max(0, Math.min(600, Math.round(nextSeconds)));
    setLiveExercises((prev) => prev.map((ex) => ({ ...ex, restSeconds: clamped })));
    if (onUpdateRestSeconds) {
      skipNextRoutineSyncRef.current = true;
      onUpdateRestSeconds('ALL', clamped);
    }
  };

  const adjustActiveRestRemaining = (delta: number) => {
    const baseRem =
      restEndsAtMs !== null
        ? Math.max(0, Math.ceil((restEndsAtMs - Date.now()) / 1000))
        : restRemaining;
    const next = delta < 0 ? Math.max(5, baseRem + delta) : baseRem + delta;
    setRestEndsAtMs(Date.now() + next * 1000);
    setRestRemaining(next);
    lastRestBeepSecondRef.current = null;
    if (delta > 0) {
      setRestTotal((t) => Math.max(t, next));
    }
  };

  const handleConfirmSwapExercise = (alternativeExercise: CatalogExercise, newWeightKg: number) => {
    if (swappingExIndex === null) return;
    const targetBlockId = liveExercises[swappingExIndex]?.blockId;
    setLiveExercises((prev) =>
      prev.map((ex, idx) => {
        if (idx !== swappingExIndex) return ex;
        return {
          ...ex,
          exercise: alternativeExercise,
          sets: ex.sets.map((s) =>
            s.completed || s.isWarmup ? s : { ...s, weightKg: newWeightKg }
          ),
        };
      })
    );
    if (onSwapLiveExercise && targetBlockId) {
      skipNextRoutineSyncRef.current = true;
      onSwapLiveExercise(targetBlockId, alternativeExercise, newWeightKg);
    }
    setSwappingExIndex(null);
  };

  const handleAddLiveExercise = (
    exercise: CatalogExercise,
    config: { sets: number; reps: number; weightKg: number; restSeconds: number }
  ) => {
    const newBlockId = `live-ex-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const newLiveExercise: LiveExerciseState = {
      blockId: newBlockId,
      exercise,
      restSeconds: config.restSeconds,
      effort: 'optimal',
      sets: Array.from({ length: config.sets }, (_, i) => ({
        id: `${newBlockId}-s-${i}`,
        weightKg: config.weightKg,
        reps: config.reps,
        completed: false,
      })),
    };

    setLiveExercises((prev) => [...prev, newLiveExercise]);

    if (onAddLiveExercise) {
      skipNextRoutineSyncRef.current = true;
      onAddLiveExercise(exercise, config, newBlockId);
    }
  };

  const handleToggleSupersetPartner = (anchorBlockId: string, partnerBlockId: string) => {
    setLiveExercises((prev) =>
      togglePartnerInSuperset(prev, anchorBlockId, partnerBlockId, true)
    );
    setSupersetPrompt(null);
  };

  const handleUnlinkSuperset = (blockId: string) => {
    setLiveExercises((prev) => unlinkExerciseFromSuperset(prev, blockId));
    setEditingSupersetBlockId((prev) => (prev === blockId ? null : prev));
    setSupersetPrompt((prev) => (prev?.nextBlockId === blockId ? null : prev));
  };

  const handleDissolveSuperset = (groupId: string) => {
    setLiveExercises((prev) => dissolveSupersetGroup(prev, groupId));
    setEditingSupersetBlockId(null);
    setSupersetPrompt(null);
  };

  const handleRemoveLiveExercise = (exIndex: number) => {
    if (liveExercises.length <= 1) return;
    const target = liveExercises[exIndex];
    if (!target) return;

    const hasCompleted = target.sets.some((s) => s.completed);
    if (
      hasCompleted &&
      !window.confirm(`¿Quitar "${target.exercise.name}" del entrenamiento en curso?`)
    ) {
      return;
    }

    setLiveExercises((prev) =>
      cleanupSingletonSupersets(prev.filter((_, idx) => idx !== exIndex))
    );
    setEditingSupersetBlockId((prev) => (prev === target.blockId ? null : prev));
    setSupersetPrompt((prev) => (prev?.nextBlockId === target.blockId ? null : prev));
    if (onRemoveLiveExercise) {
      skipNextRoutineSyncRef.current = true;
      onRemoveLiveExercise(target.blockId);
    }
  };

  const handleFinishWorkout = () => {
    const runningDelta =
      !isPaused && runningSinceMs !== null ? Math.max(0, Date.now() - runningSinceMs) : 0;
    const finalElapsedSeconds = Math.max(
      elapsedSeconds,
      Math.floor((accumulatedElapsedMs + runningDelta) / 1000)
    );

    clearActiveLiveSession();
    stopRestTimer();
    setSupersetPrompt(null);
    setEditingSupersetBlockId(null);
    setActiveTimedSet(null);
    lastTimedBeepSecondRef.current = null;
    setIsSessionActive(false);
    setIsPaused(false);
    setRunningSinceMs(null);
    setElapsedSeconds(finalElapsedSeconds);
    setIsFinished(true);

    let latestHistory = loadProgressionHistory();
    let loggedCount = 0;
    const prsBeaten: { exerciseName: string; detail: string }[] = [];
    const muscleMap = new Map<string, number>();
    let easyCount = 0;
    let hardCount = 0;
    const completedLogsToPersist: DbWorkoutLog[] = [];
    const timedKeySet = new Set<string>();
    const supersetLetterByRowKey = new Map<string, string>();
    const nowIso = new Date().toISOString();

    for (const ex of liveExercises) {
      const doneSets = ex.sets.filter((s) => s.completed && !s.isWarmup);
      if (doneSets.length === 0) continue;
      const timed = isTimedExercise(ex.exercise);
      const exSupersetMeta = supersetMetaMap.get(ex.blockId);

      doneSets.forEach((s, sIdx) => {
        if (s.reps > 0) {
          const rowKey = `${nowIso.slice(0, 10)}|${ex.exercise.name.trim().toLowerCase()}|${sIdx}`;
          if (timed) {
            timedKeySet.add(rowKey);
          }
          if (exSupersetMeta) {
            supersetLetterByRowKey.set(rowKey, exSupersetMeta.letter);
          }
          completedLogsToPersist.push({
            workout_title: routine.name || 'Entreno en Vivo',
            performed_at: nowIso,
            exercise_title: ex.exercise.name,
            set_index: sIdx,
            weight_kg: s.weightKg,
            reps: s.reps,
          });
        }
      });

      loggedCount += 1;
      if (ex.effort === 'easy') easyCount += 1;
      if (ex.effort === 'hard') hardCount += 1;

      muscleMap.set(
        ex.exercise.muscleGroup,
        (muscleMap.get(ex.exercise.muscleGroup) || 0) + doneSets.length
      );

      // Detectar si se batió PR en este ejercicio
      const prSet = doneSets.find((s) => s.prType);
      if (prSet) {
        const best1RM = Math.max(...doneSets.map((s) => computeEpley1RM(s.weightKg, s.reps)));
        prsBeaten.push({
          exerciseName: ex.exercise.name,
          detail: `1RM est. ${best1RM} kg (${prSet.weightKg}kg × ${prSet.reps})`,
        });
      }

      const maxWeight = Math.max(...doneSets.map((s) => s.weightKg));
      const avgReps = Math.round(
        doneSets.reduce((acc, s) => acc + s.reps, 0) / doneSets.length
      );

      const doneSetDetails = doneSets.map((s, idx) => ({
        setIndex: idx,
        weightKg: s.weightKg,
        reps: s.reps,
      }));

      latestHistory = recordSingleExerciseCompletion(
        {
          id: ex.blockId,
          exercise: ex.exercise,
          sets: doneSets.length,
          reps: avgReps,
          weightKg: maxWeight,
          restSeconds: ex.restSeconds,
        },
        ex.effort,
        doneSetDetails
      );
    }

    // Volcar series efectivas realizadas al historial de gráficas (CSV local + Supabase sin duplicados)
    // Si ya había series auto-importadas de Garmin ese mismo día, la App tiene prioridad en pesos y series
    if (completedLogsToPersist.length > 0 && typeof window !== 'undefined') {
      try {
        const workoutDate = completedLogsToPersist[0].performed_at.slice(0, 10);
        const rawCsv = localStorage.getItem('hevy_raw_csv_cache') || '';
        const currentCsv = stripGarminImportedRowsForDate(rawCsv, workoutDate);
        const existingParsed = currentCsv ? parseCsvToDbLogs(currentCsv) : [];
        const seen = new Set(
          existingParsed.map(
            (r) =>
              `${String(r.performed_at || '').slice(0, 10)}|${String(r.exercise_title || '')
                .trim()
                .toLowerCase()}|${Number(r.set_index) || 0}`
          )
        );
        const fresh = completedLogsToPersist.filter((r) => {
          const k = `${r.performed_at.slice(0, 10)}|${r.exercise_title.trim().toLowerCase()}|${r.set_index}`;
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        });

        if (fresh.length > 0) {
          const header =
            'title,start_time,end_time,description,exercise_title,superset_id,exercise_notes,set_index,set_type,weight_kg,reps,distance_km,duration_seconds,rpe';
          const newLines = fresh.map((r) => {
            const t = `"${(r.workout_title || 'Entreno en Vivo').replace(/"/g, '""')}"`;
            const d = `"${r.performed_at}"`;
            const exName = `"${r.exercise_title.replace(/"/g, '""')}"`;
            const rowKey = `${r.performed_at.slice(0, 10)}|${r.exercise_title
              .trim()
              .toLowerCase()}|${r.set_index}`;
            const isTimedRow = timedKeySet.has(rowKey);
            const supersetLetter = supersetLetterByRowKey.get(rowKey) || '';
            const supersetCsvCell = supersetLetter ? `"${supersetLetter}"` : '';
            const repsVal = isTimedRow ? 0 : r.reps || 0;
            const durationVal = isTimedRow ? r.reps || 0 : '';
            return `${t},${d},${d},"",${exName},${supersetCsvCell},"",${r.set_index},"normal",${r.weight_kg || 0},${repsVal},,${durationVal},`;
          });
          const baseLines =
            currentCsv.trim().length > 0 ? currentCsv.trim().split(/\r?\n/) : [header];
          localStorage.setItem('hevy_raw_csv_cache', [...baseLines, ...newLines].join('\n'));
        }

        if (isSupabaseConfigured()) {
          void syncWorkoutLogsToSupabase(completedLogsToPersist);
        }
      } catch {
        // ignore storage errors
      }
    }

    const completionPct =
      stats.totalSets > 0 ? Math.round((stats.completedSets / stats.totalSets) * 100) : 0;
    const durationMinutes = Math.max(1, finalElapsedSeconds / 60);
    const densityKgPerMin = Math.round(stats.volumeKg / durationMinutes);

    const muscleBreakdown = Array.from(muscleMap.entries())
      .map(([muscle, sets]) => ({ muscle, sets }))
      .sort((a, b) => b.sets - a.sets);

    // Diagnóstico objetivo del entrenador según cumplimiento, PRs y esfuerzo
    let verdictTitle = 'Sesión Sólida de Mantenimiento y Progreso';
    let verdictBody = `Has completado el ${completionPct}% de las series planificadas con una densidad de ${densityKgPerMin} kg/min.`;

    if (completionPct === 100 && prsBeaten.length > 0) {
      verdictTitle = 'Rendimiento Sobresaliente · Récords Batidos';
      verdictBody = `Completaste el 100% del volumen (${stats.volumeKg} kg) batiendo ${prsBeaten.length} ${prsBeaten.length === 1 ? 'récord personal' : 'récords personales'} a una densidad de ${densityKgPerMin} kg/min. Estás listo para aplicar Progresión Automática en la próxima sesión.`;
    } else if (completionPct >= 85 && easyCount > hardCount) {
      verdictTitle = 'Margen de Carga Disponible';
      verdictBody = `Completaste el ${completionPct}% de la sesión percibiendo varios ejercicios como "Fácil". Recomendación objetiva: aplica Progresión Auto para subir +2.5 kg o +1-2 reps en la siguiente sesión.`;
    } else if (hardCount >= Math.max(2, Math.ceil(loggedCount / 2))) {
      verdictTitle = 'Alta Exigencia Neural y Muscular';
      verdictBody = `Terminaste con ${stats.volumeKg} kg movidos y varios bloques al límite. Recomendación objetiva: consolida estas cargas y respeta tus descansos antes de volver a subir peso.`;
    }

    setObjectiveReport({
      durationSeconds: finalElapsedSeconds,
      completionPct,
      completedSets: stats.completedSets,
      totalSets: stats.totalSets,
      volumeKg: stats.volumeKg,
      densityKgPerMin,
      prsBeaten,
      muscleBreakdown,
      verdictTitle,
      verdictBody,
    });

    const refreshedCsv =
      typeof window !== 'undefined' ? localStorage.getItem('hevy_raw_csv_cache') || '' : '';
    setLastSessionSetsMap(buildLastSessionSetsMap(refreshedCsv, latestHistory));
    setHistory(latestHistory);
    onWorkoutSaved(
      latestHistory,
      `Entreno en vivo finalizado (${formatDuration(finalElapsedSeconds)} · ${stats.completedSets} series · ${stats.volumeKg} kg). Progreso guardado en ${loggedCount} ejercicios.`
    );

    if (completedLogsToPersist.length > 0) {
      const durationSec = Math.max(60, finalElapsedSeconds);
      const endDate = new Date(nowIso);
      const startDate = new Date(endDate.getTime() - durationSec * 1000);
      const utcOffsetSeconds = -endDate.getTimezoneOffset() * 60;
      const workoutTitle = routine.name || 'Entreno en Vivo';
      const workoutPayload: GoogleHealthWorkoutInput & { fingerprint?: string } = {
        title: workoutTitle,
        startTimeIso: startDate.toISOString(),
        endTimeIso: endDate.toISOString(),
        utcOffsetSeconds,
        durationSeconds: durationSec,
        volumeKg: stats.volumeKg,
        workoutType: 'strength',
        fingerprint: buildGoogleHealthFingerprint(
          nowIso.slice(0, 10),
          workoutTitle,
          Math.max(1, Math.round(durationSec / 60)),
        ),
      };

      setGoogleHealthSync({ status: 'syncing', payload: workoutPayload });
      void syncWorkoutsToGoogleHealthClient([workoutPayload], { auto: true }).then((res) => {
        if (res.skipped) {
          setGoogleHealthSync({ status: 'idle' });
        } else if (res.ok && res.syncedCount > 0) {
          setGoogleHealthSync({
            status: 'synced',
            message: 'Sesión enviada automáticamente a Google Health',
            payload: workoutPayload,
          });
        } else {
          setGoogleHealthSync({
            status: 'error',
            message: res.error || 'No se pudo enviar a Google Health',
            payload: workoutPayload,
          });
        }
      });
    }
  };

  const handleRetryGoogleHealthSync = async () => {
    const payload = googleHealthSync.payload;
    if (!payload) return;
    setGoogleHealthSync({ status: 'syncing', payload });
    const res = await syncWorkoutsToGoogleHealthClient([payload], { auto: false });
    if (res.ok && res.syncedCount > 0) {
      setGoogleHealthSync({
        status: 'synced',
        message: 'Sesión enviada a Google Health',
        payload,
      });
    } else {
      setGoogleHealthSync({
        status: 'error',
        message: res.error || 'No se pudo enviar a Google Health',
        payload,
      });
    }
  };

  if (routine.blocks.length === 0) {
    return (
      <div className="bg-card rounded-2xl border border-dashed border-border/80 p-8 sm:p-10 text-center saas-card space-y-6">
        <div className="w-14 h-14 rounded-2xl bg-blue-500/15 border border-blue-500/30 flex items-center justify-center mx-auto text-blue-600 dark:text-blue-400">
          <Dumbbell className="w-7 h-7" />
        </div>
        <div className="space-y-1 max-w-md mx-auto">
          <h3 className="text-lg font-bold text-foreground">No hay rutina cargada para entrenar</h3>
          <p className="text-sm text-muted-foreground">
            Añade ejercicios en el Diseñador, importa tu rutina desde Hevy o elige una de tus rutinas guardadas para empezar tu Entreno en Vivo.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2.5">
          <button
            type="button"
            onClick={onOpenCatalog}
            className="saas-btn btn-glow-blue min-h-[42px] inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-blue-600 text-white text-sm font-semibold"
          >
            <Plus className="w-4 h-4" />
            <span>Añadir Ejercicios</span>
          </button>
          {onOpenHevyImport && (
            <button
              type="button"
              onClick={onOpenHevyImport}
              className="saas-btn min-h-[42px] inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 text-amber-800 dark:text-amber-300 border border-amber-500/30 text-sm font-semibold"
            >
              <FileSpreadsheet className="w-4 h-4" />
              <span>Importar de Hevy</span>
            </button>
          )}
        </div>

        {savedRoutines.length > 0 && onSelectSavedRoutine && (
          <div className="pt-5 border-t border-border/60 text-left space-y-3">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-muted-foreground">
              <FolderOpen className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              <span>Tus rutinas guardadas — elige una para entrenar ahora</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {savedRoutines.map((sr) => (
                <button
                  key={sr.id}
                  type="button"
                  onClick={() => onSelectSavedRoutine(sr)}
                  className="p-3.5 rounded-xl border border-border/80 bg-muted/30 hover:bg-blue-500/10 hover:border-blue-500/40 text-left transition-all flex items-center justify-between gap-2 group"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-foreground truncate group-hover:text-blue-600 dark:group-hover:text-blue-400">
                      {sr.name}
                    </div>
                    <div className="text-[11px] text-muted-foreground tabular-nums mt-0.5">
                      {sr.blocks.length} ejercicios &bull;{' '}
                      {sr.blocks.reduce((acc, b) => acc + b.sets, 0)} series
                    </div>
                  </div>
                  <span className="w-8 h-8 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0 shadow-xs">
                    <Play className="w-3.5 h-3.5" />
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-20">
      {/* Selector rápido de rutina guardada / Hevy antes de iniciar */}
      {!isSessionActive && !isFinished && (savedRoutines.length > 0 || onOpenHevyImport) && (
        <div className="bg-card rounded-xl border border-border/70 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2 text-xs min-w-0">
            <FolderOpen className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
            <span className="text-muted-foreground">Rutina activa:</span>
            <strong className="text-foreground truncate">{routine.name}</strong>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {savedRoutines.length > 0 && onSelectSavedRoutine && (
              <select
                aria-label="Cambiar a otra rutina guardada"
                value=""
                onChange={(e) => {
                  const chosen = savedRoutines.find((sr) => sr.id === e.target.value);
                  if (chosen) onSelectSavedRoutine(chosen);
                }}
                className="min-h-[40px] bg-background text-foreground border border-border/80 rounded-lg px-3 text-base sm:text-xs font-semibold outline-none focus:ring-2 focus:ring-blue-500/25"
              >
                <option value="">Cambiar rutina guardada...</option>
                {savedRoutines.map((sr) => (
                  <option key={sr.id} value={sr.id}>
                    {sr.name} ({sr.blocks.length} ej.)
                  </option>
                ))}
              </select>
            )}
            {onOpenHevyImport && (
              <button
                type="button"
                onClick={onOpenHevyImport}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-800 dark:text-amber-300 border border-amber-500/30 text-xs font-semibold transition-all"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>Importar Hevy</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Cabecera Sticky de Sesión en Vivo */}
      <section className="bg-card rounded-2xl border border-border/60 p-5 sm:p-6 saas-card sticky top-[120px] z-10">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-blue-600 to-indigo-600 text-white flex items-center justify-center shadow-md shadow-blue-600/20 shrink-0">
              <Clock className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold uppercase tracking-wider text-blue-600">
                  {isFinished ? 'Sesión Finalizada' : isSessionActive ? 'Entreno en Curso' : 'Listo para empezar'}
                </span>
                {isSessionActive && !isPaused && !isFinished && (
                  <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                )}
              </div>
              <div className="text-2xl sm:text-3xl font-black text-foreground font-mono tabular-nums tracking-tight">
                {formatDuration(elapsedSeconds)}
              </div>
            </div>
          </div>

          {/* Métricas en tiempo real + Controles */}
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-3 bg-muted/40 px-3.5 py-2 rounded-xl border border-border/60 text-xs tabular-nums">
              <div>
                <span className="text-muted-foreground">Series: </span>
                <span className="font-bold text-foreground">
                  {stats.completedSets}/{stats.totalSets}
                </span>
              </div>
              <span className="text-border">|</span>
              <div>
                <span className="text-muted-foreground">Volumen: </span>
                <span className="font-bold text-blue-600">{stats.volumeKg} kg</span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setSoundEnabled((s) => !s)}
              title={soundEnabled ? 'Silenciar avisos de descanso' : 'Activar avisos de descanso'}
              className="saas-btn p-2.5 rounded-xl bg-muted/50 hover:bg-muted border border-border/60 text-foreground"
            >
              {soundEnabled ? <Volume2 className="w-4 h-4 text-blue-600" /> : <VolumeX className="w-4 h-4 text-muted-foreground" />}
            </button>

            {notifPermission !== 'unsupported' && (
              <button
                type="button"
                onClick={handleToggleLockScreenAlerts}
                title={
                  notifPermission === 'denied'
                    ? 'Notificaciones bloqueadas en el navegador'
                    : lockScreenAlertsEnabled
                    ? 'Avisos de cuenta atrás en pantalla de bloqueo activados'
                    : 'Activar cuenta atrás en notificación / pantalla de bloqueo'
                }
                className={`saas-btn p-2.5 rounded-xl border transition-all ${
                  lockScreenAlertsEnabled && notifPermission === 'granted'
                    ? 'bg-indigo-500/15 border-indigo-500/35 text-indigo-700 dark:text-indigo-300'
                    : 'bg-muted/50 hover:bg-muted border-border/60 text-muted-foreground'
                }`}
              >
                {lockScreenAlertsEnabled && notifPermission === 'granted' ? (
                  <Bell className="w-4 h-4" />
                ) : (
                  <BellOff className="w-4 h-4" />
                )}
              </button>
            )}

            {!isSessionActive ? (
              <button
                type="button"
                onClick={handleStartSession}
                className="saas-btn btn-glow-blue px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs sm:text-sm font-bold inline-flex items-center gap-1.5"
              >
                <Play className="w-4 h-4" />
                <span>Iniciar Entreno</span>
              </button>
            ) : !isFinished ? (
              <>
                <button
                  type="button"
                  onClick={handleTogglePause}
                  className="saas-btn min-h-[42px] px-3.5 py-2 rounded-xl bg-muted/60 hover:bg-muted border border-border/60 text-foreground text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  {isPaused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                  <span>{isPaused ? 'Reanudar' : 'Pausar'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleDiscardSession}
                  title="Descartar entrenamiento en curso"
                  className="saas-btn min-h-[42px] px-3 py-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/25 text-rose-700 dark:text-rose-300 text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Descartar</span>
                </button>
                <button
                  type="button"
                  onClick={handleFinishWorkout}
                  className="saas-btn min-h-[42px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 shadow-sm"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Finalizar</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={handleResetSession}
                className="saas-btn px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center gap-1.5"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Nueva Sesión</span>
              </button>
            )}
          </div>
        </div>

        {/* Barra de progreso de sesión en tiempo real */}
        {stats.totalSets > 0 && (
          <div className="space-y-1.5 pt-1">
            <div className="flex items-center justify-between text-[11px] text-muted-foreground tabular-nums">
              <span>Progreso de la sesión</span>
              <span className="font-semibold text-foreground">
                {stats.completedSets}/{stats.totalSets} series (
                {Math.round((stats.completedSets / stats.totalSets) * 100)}%)
              </span>
            </div>
            <div className="w-full h-1.5 bg-muted rounded-full overflow-hidden">
              <div
                className="h-full bg-blue-600 rounded-full transition-all duration-300"
                style={{
                  width: `${Math.min(100, Math.round((stats.completedSets / stats.totalSets) * 100))}%`,
                }}
              />
            </div>
          </div>
        )}
      </section>

      {/* Celebración Emergente Centrada de Nuevo PR con GIF */}
      {prToast && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Nuevo récord personal"
          onClick={() => setPrToast(null)}
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150 cursor-pointer"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm bg-card border-2 border-amber-400 rounded-2xl shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200"
          >
            <div className="bg-gradient-to-r from-amber-500 via-yellow-500 to-amber-600 px-4 py-3 flex items-center justify-between gap-2 text-slate-950">
              <div className="flex items-center gap-2 min-w-0">
                <Trophy className="w-5 h-5 shrink-0 animate-bounce" />
                <span className="text-xs font-black uppercase tracking-wide truncate">
                  {prToast.title}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setPrToast(null)}
                aria-label="Cerrar celebración de récord"
                className="px-2 py-1 rounded-lg bg-slate-950/15 hover:bg-slate-950/25 text-[11px] font-bold shrink-0"
              >
                Cerrar
              </button>
            </div>

            <div className="p-4 space-y-3 text-center">
              <div className="rounded-xl overflow-hidden border border-border/60 bg-slate-900 max-h-[300px] flex items-center justify-center">
                <img
                  src="/pr-celebration.gif"
                  alt="Celebración de nuevo récord personal"
                  className="w-full h-full max-h-[300px] object-contain"
                />
              </div>

              <p className="text-xs sm:text-sm font-semibold text-foreground leading-snug">
                {prToast.subtitle}
              </p>

              <button
                type="button"
                onClick={() => setPrToast(null)}
                className="w-full min-h-[42px] rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-black uppercase tracking-wide transition-all active:scale-[0.98]"
              >
                A seguir
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Informe de Feedback Objetivo Post-Sesión (C) */}
      {isFinished && objectiveReport && (
        <section className="bg-card border border-emerald-200/80 rounded-2xl p-6 sm:p-7 saas-card space-y-5 animate-in fade-in slide-in-from-bottom-3 duration-300">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
            <div className="flex items-start gap-3.5">
              <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-600 text-white flex items-center justify-center shrink-0 shadow-md shadow-emerald-600/20">
                <Award className="w-6 h-6" />
              </div>
              <div>
                <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">
                  Análisis Objetivo Post-Sesión
                </span>
                <h3 className="font-bold text-lg text-foreground leading-snug">
                  {objectiveReport.verdictTitle}
                </h3>
                <p className="text-xs sm:text-sm text-muted-foreground mt-1 leading-relaxed">
                  {objectiveReport.verdictBody}
                </p>
              </div>
            </div>
          </div>

          {/* 4 Métricas Clave */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="bg-muted/30 border border-border/60 rounded-xl p-3.5">
              <div className="text-[11px] font-semibold text-muted-foreground">Cumplimiento</div>
              <div className="text-xl font-black text-foreground tabular-nums mt-0.5">
                {objectiveReport.completionPct}%
              </div>
              <div className="text-[11px] text-muted-foreground tabular-nums">
                {objectiveReport.completedSets}/{objectiveReport.totalSets} series
              </div>
            </div>

            <div className="bg-muted/30 border border-border/60 rounded-xl p-3.5">
              <div className="text-[11px] font-semibold text-muted-foreground">Tonelaje Total</div>
              <div className="text-xl font-black text-blue-600 tabular-nums mt-0.5">
                {objectiveReport.volumeKg} kg
              </div>
              <div className="text-[11px] text-muted-foreground tabular-nums">
                {formatDuration(objectiveReport.durationSeconds)}
              </div>
            </div>

            <div className="bg-muted/30 border border-border/60 rounded-xl p-3.5">
              <div className="text-[11px] font-semibold text-muted-foreground">Densidad</div>
              <div className="text-xl font-black text-indigo-600 tabular-nums mt-0.5">
                {objectiveReport.densityKgPerMin} kg/m
              </div>
              <div className="text-[11px] text-muted-foreground">Ritmo de trabajo</div>
            </div>

            <div className="bg-amber-50/70 border border-amber-200/80 rounded-xl p-3.5">
              <div className="text-[11px] font-semibold text-amber-800">Récords Hoy</div>
              <div className="text-xl font-black text-amber-700 tabular-nums mt-0.5">
                {objectiveReport.prsBeaten.length} PR
              </div>
              <div className="text-[11px] text-amber-800/80">1RM o Volumen</div>
            </div>
          </div>

          {(() => {
            const wellness = loadGarminWellnessSnapshot();
            if (!wellness) return null;
            return (
              <div className="rounded-xl bg-blue-50/70 border border-blue-200/80 p-3.5 space-y-1.5">
                <div className="flex items-center gap-1.5 text-xs font-bold text-blue-900">
                  <Activity className="w-3.5 h-3.5 text-blue-600" />
                  <span>Contexto Garmin (Readiness {wellness.readinessIndex}/100)</span>
                </div>
                <p className="text-xs text-blue-900/90 leading-relaxed">
                  {wellness.sleep ? `Sueño anoche: ${wellness.sleep.durationHours}h. ` : ''}
                  {wellness.recovery.bodyBatteryCurrent !== undefined
                    ? `Body Battery: ${wellness.recovery.bodyBatteryCurrent}. `
                    : ''}
                  {wellness.coachInsights[0] || ''}
                </p>
              </div>
            );
          })()}

          {/* Reparto Muscular + PRs Batidos */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-border/60">
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                <Target className="w-3.5 h-3.5 text-blue-600" />
                <span>Estímulo por Grupo Muscular</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {objectiveReport.muscleBreakdown.map((m) => (
                  <span
                    key={m.muscle}
                    className="px-2.5 py-1 rounded-lg bg-blue-50 text-blue-800 border border-blue-200/70 text-xs font-semibold tabular-nums"
                  >
                    {m.muscle}: {m.sets} series
                  </span>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                <Trophy className="w-3.5 h-3.5 text-amber-600" />
                <span>Marcas Superadas Hoy</span>
              </div>
              {objectiveReport.prsBeaten.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  Sin nuevos récords hoy; sesión sólida de consolidación.
                </p>
              ) : (
                <ul className="space-y-1">
                  {objectiveReport.prsBeaten.map((pr, idx) => (
                    <li key={idx} className="text-xs text-amber-900 font-medium flex items-center gap-1.5">
                      <Sparkles className="w-3 h-3 text-amber-600 shrink-0" />
                      <span className="truncate">
                        <strong>{pr.exerciseName}:</strong> {pr.detail}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          {googleHealthSync.status !== 'idle' && (
            <div
              className={`rounded-xl border px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs ${
                googleHealthSync.status === 'synced'
                  ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-700 dark:text-emerald-300'
                  : googleHealthSync.status === 'syncing'
                    ? 'bg-muted/40 border-border text-muted-foreground'
                    : 'bg-destructive/10 border-destructive/25 text-destructive'
              }`}
            >
              <div className="flex items-center gap-2">
                {googleHealthSync.status === 'synced' ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                ) : googleHealthSync.status === 'syncing' ? (
                  <RefreshCw className="w-4 h-4 shrink-0 animate-spin" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0" />
                )}
                <span className="font-medium">
                  {googleHealthSync.status === 'syncing'
                    ? 'Enviando sesión a Google Health...'
                    : googleHealthSync.message}
                </span>
              </div>
              {googleHealthSync.status === 'error' && googleHealthSync.payload && (
                <button
                  type="button"
                  onClick={handleRetryGoogleHealthSync}
                  className="saas-btn min-h-[42px] px-3 py-1.5 rounded-lg bg-destructive text-destructive-foreground text-xs font-semibold"
                >
                  Reintentar
                </button>
              )}
            </div>
          )}

          {onApplyNextProgression && (
            <div className="pt-3 border-t border-border/60 flex justify-end">
              <button
                type="button"
                onClick={onApplyNextProgression}
                className="saas-btn min-h-[42px] px-4 py-2.5 rounded-xl text-xs font-bold inline-flex items-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white btn-glow-indigo"
              >
                <TrendingUp className="w-4 h-4" />
                <span>Ver Recomendación de Progresión</span>
              </button>
            </div>
          )}
        </section>
      )}

      {/* Lista Interactiva de Ejercicios y Series */}
      <div className="space-y-4">
        {liveExercises.map((ex, exIndex) => {
          const prevRecord = history[ex.exercise.id];
          const completedInEx = ex.sets.filter((s) => s.completed).length;
          const supersetMeta = supersetMetaMap.get(ex.blockId);
          const isEditingSuperset = editingSupersetBlockId === ex.blockId && !isFinished;

          return (
            <div
              key={ex.blockId}
              ref={(el) => {
                exerciseCardRefs.current[ex.blockId] = el;
              }}
              className={`bg-card rounded-2xl border border-border/60 p-5 sm:p-6 saas-card space-y-4 ${
                supersetMeta ? supersetMeta.theme.cardBorderLeft : ''
              }`}
            >
              {/* Cabecera del Ejercicio */}
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 border border-blue-200/70 text-[11px] font-bold">
                      {ex.exercise.muscleGroup}
                    </span>
                    <span className="text-xs font-semibold text-muted-foreground tabular-nums">
                      {completedInEx}/{ex.sets.length} series
                    </span>
                    {supersetMeta && (
                      <span
                        className={`text-[11px] font-bold px-2 py-0.5 rounded-md inline-flex items-center gap-1 ${supersetMeta.theme.badgeClass}`}
                      >
                        <span className={`w-1.5 h-1.5 rounded-full ${supersetMeta.theme.dotClass}`} />
                        <span>{supersetMeta.slotLabel}</span>
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-base sm:text-lg font-bold text-foreground">
                      {exIndex + 1}. {ex.exercise.name}
                    </h3>
                    {!isFinished && liveExercises.length > 1 && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingRestExIndex(null);
                          setEditingSupersetBlockId((prev) =>
                            prev === ex.blockId ? null : ex.blockId
                          );
                        }}
                        aria-expanded={isEditingSuperset}
                        title={
                          supersetMeta
                            ? `Editar ${supersetMeta.groupLabel} (${supersetMeta.slotLabel})`
                            : 'Vincular este ejercicio en superserie con otro'
                        }
                        className={`saas-btn min-h-[42px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold transition-all ${
                          isEditingSuperset
                            ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                            : supersetMeta
                              ? supersetMeta.theme.buttonActiveClass
                              : 'bg-muted/50 hover:bg-indigo-500/10 hover:text-indigo-700 dark:hover:text-indigo-300 border-border/70 text-muted-foreground'
                        }`}
                      >
                        <Link2 className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          {supersetMeta
                            ? `${supersetMeta.groupLabel} · ${supersetMeta.slotLabel}`
                            : 'Superserie'}
                        </span>
                      </button>
                    )}
                  </div>
                  {notesMap[ex.exercise.id]?.setupNote && (
                    <p className="text-xs text-blue-700 bg-blue-50/70 border border-blue-200/60 px-2.5 py-1 rounded-lg inline-block">
                      Ajuste: {notesMap[ex.exercise.id].setupNote}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSwappingExIndex(exIndex)}
                    title="Cambiar este ejercicio por otro similar o de otro grupo muscular"
                    className="saas-btn min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500/10 hover:bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-500/30 text-xs font-semibold"
                  >
                    <Shuffle className="w-3.5 h-3.5" />
                    <span>Cambiar</span>
                  </button>

                  {!isFinished && liveExercises.length > 1 && (
                    <button
                      type="button"
                      onClick={() => handleRemoveLiveExercise(exIndex)}
                      aria-label={`Quitar ${ex.exercise.name}`}
                      title="Quitar ejercicio de esta sesión"
                      className="saas-btn min-h-[38px] inline-flex items-center justify-center px-2.5 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-700 dark:text-rose-300 border border-rose-500/25 text-xs font-semibold"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => setActive3DExercise(ex.exercise)}
                    title="Ver técnica correcta en 3D sin pausar tu cronómetro"
                    className="saas-btn min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-500/10 hover:bg-blue-500/20 text-blue-700 dark:text-blue-300 border border-blue-500/30 text-xs font-semibold"
                  >
                    <Box className="w-3.5 h-3.5" />
                    <span>Ayuda 3D</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setEditingSupersetBlockId(null);
                      setEditingRestExIndex((prev) => (prev === exIndex ? null : exIndex));
                    }}
                    aria-expanded={editingRestExIndex === exIndex}
                    aria-label="Modificar tiempo de descanso"
                    title="Modificar tiempo de descanso entre series"
                    className={`saas-btn min-h-[38px] text-xs inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border tabular-nums font-semibold transition-all ${
                      editingRestExIndex === exIndex
                        ? 'bg-emerald-500/15 hover:bg-emerald-500/20 border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                        : 'bg-muted/40 hover:bg-muted border-border/60 text-foreground'
                    }`}
                  >
                    <Timer className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    <span>{ex.restSeconds === 0 ? 'Sin descanso' : `${ex.restSeconds}s`}</span>
                  </button>
                </div>
              </div>

              {/* Selector Inline de Superserie (Vincular 2 o más ejercicios) */}
              {isEditingSuperset && (
                <div className="rounded-xl bg-muted/35 border border-border/70 p-3.5 space-y-3 animate-in fade-in duration-150">
                  <div className="flex items-start justify-between gap-2">
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2 text-xs font-bold text-foreground">
                        <Link2 className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                        <span>Vincular ejercicios en superserie</span>
                      </div>
                      <p className="text-[11px] text-muted-foreground leading-snug">
                        Marca 1 o más ejercicios para alternarlos en superserie o triserie. Se agruparán juntos automáticamente y el descanso saltará al completar la ronda.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setEditingSupersetBlockId(null)}
                      aria-label="Cerrar selector de superserie"
                      className="min-h-[42px] min-w-[42px] inline-flex items-center justify-center rounded-lg hover:bg-accent text-muted-foreground hover:text-foreground shrink-0"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="space-y-1.5 max-h-64 overflow-y-auto pr-0.5">
                    {liveExercises.map((otherEx, otherIdx) => {
                      if (otherEx.blockId === ex.blockId) return null;
                      const otherMeta = supersetMetaMap.get(otherEx.blockId);
                      const isLinkedToThis =
                        Boolean(supersetMeta) &&
                        otherMeta?.groupId === supersetMeta?.groupId;

                      return (
                        <button
                          key={otherEx.blockId}
                          type="button"
                          onClick={() =>
                            handleToggleSupersetPartner(ex.blockId, otherEx.blockId)
                          }
                          className={`saas-btn w-full min-h-[42px] px-3 py-2 rounded-lg border text-left flex items-center justify-between gap-2.5 transition-all ${
                            isLinkedToThis
                              ? 'bg-indigo-500/10 border-indigo-500/40 text-foreground'
                              : 'bg-card hover:bg-accent border-border/70 text-foreground'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span
                              className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                                isLinkedToThis
                                  ? 'bg-indigo-600 border-indigo-600 text-white'
                                  : 'border-border bg-background text-transparent'
                              }`}
                            >
                              <Check className="w-3.5 h-3.5" />
                            </span>
                            <div className="min-w-0">
                              <div className="text-xs font-semibold truncate">
                                {otherIdx + 1}. {otherEx.exercise.name}
                              </div>
                              <div className="text-[11px] text-muted-foreground">
                                {otherEx.exercise.muscleGroup}
                              </div>
                            </div>
                          </div>

                          {isLinkedToThis && otherMeta ? (
                            <span
                              className={`text-[10px] font-bold px-2 py-0.5 rounded-md shrink-0 ${otherMeta.theme.badgeClass}`}
                            >
                              {otherMeta.slotLabel}
                            </span>
                          ) : otherMeta ? (
                            <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-muted text-muted-foreground border border-border/60 shrink-0">
                              En {otherMeta.groupLabel}
                            </span>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border/50">
                    <div className="flex flex-wrap items-center gap-2">
                      {supersetMeta && (
                        <>
                          <button
                            type="button"
                            onClick={() => handleUnlinkSuperset(ex.blockId)}
                            className="saas-btn min-h-[42px] px-3 py-1.5 rounded-lg bg-card hover:bg-accent border border-border/80 text-xs font-semibold text-foreground inline-flex items-center gap-1.5"
                          >
                            <Unlink className="w-3.5 h-3.5" />
                            <span>Desvincular este</span>
                          </button>
                          {supersetMeta.memberCount > 2 && (
                            <button
                              type="button"
                              onClick={() => handleDissolveSuperset(supersetMeta.groupId)}
                              className="saas-btn min-h-[42px] px-3 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/25 text-xs font-semibold text-rose-700 dark:text-rose-300"
                            >
                              Disolver {supersetMeta.groupLabel}
                            </button>
                          )}
                        </>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => setEditingSupersetBlockId(null)}
                      className="saas-btn min-h-[42px] px-4 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold ml-auto"
                    >
                      Listo
                    </button>
                  </div>
                </div>
              )}

              {/* Panel Inline de Modificación de Descanso */}
              {editingRestExIndex === exIndex && (
                <div className="rounded-xl bg-muted/35 border border-border/70 p-3.5 space-y-3 animate-in fade-in duration-150">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-bold text-foreground">
                      <Timer className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                      <span>Descanso entre series</span>
                    </div>
                    <span className="text-xs font-bold tabular-nums px-2 py-0.5 rounded-md bg-card border border-border/70 text-foreground">
                      {ex.restSeconds === 0 ? 'Desactivado (0s)' : `${formatDuration(ex.restSeconds)} (${ex.restSeconds}s)`}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => updateExerciseRestSeconds(exIndex, ex.restSeconds - 15)}
                      className="saas-btn min-h-[42px] px-3 py-2 rounded-lg bg-card hover:bg-accent border border-border/80 text-xs font-bold text-foreground tabular-nums"
                    >
                      -15s
                    </button>

                    <div className="flex items-center gap-1.5 bg-card border border-border/80 rounded-lg px-2.5 min-h-[42px]">
                      <NumericInput
                        value={ex.restSeconds}
                        onChange={(val) => updateExerciseRestSeconds(exIndex, val)}
                        min={0}
                        max={600}
                        ariaLabel="Segundos de descanso"
                        className="w-16 text-center font-bold text-foreground bg-transparent outline-none"
                      />
                      <span className="text-xs text-muted-foreground font-semibold">seg</span>
                    </div>

                    <button
                      type="button"
                      onClick={() => updateExerciseRestSeconds(exIndex, ex.restSeconds + 15)}
                      className="saas-btn min-h-[42px] px-3 py-2 rounded-lg bg-card hover:bg-accent border border-border/80 text-xs font-bold text-foreground tabular-nums"
                    >
                      +15s
                    </button>

                    <div className="flex flex-wrap items-center gap-1.5 sm:ml-auto">
                      {[0, 45, 60, 90, 120, 180].map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => updateExerciseRestSeconds(exIndex, preset)}
                          className={`min-h-[38px] px-2.5 py-1 rounded-lg text-xs font-semibold border tabular-nums transition-all active:scale-[0.98] ${
                            ex.restSeconds === preset
                              ? 'bg-emerald-600 border-emerald-600 text-white shadow-2xs'
                              : 'bg-card hover:bg-accent border-border/70 text-foreground'
                          }`}
                        >
                          {preset}s
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-border/50">
                    <button
                      type="button"
                      onClick={() => applyRestToAllExercises(ex.restSeconds)}
                      className="saas-btn min-h-[38px] px-3 py-1.5 rounded-lg bg-card hover:bg-accent border border-border/80 text-xs font-semibold text-foreground"
                    >
                      Aplicar {ex.restSeconds}s a todos
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingRestExIndex(null)}
                      className="saas-btn min-h-[38px] px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold"
                    >
                      Listo
                    </button>
                  </div>
                </div>
              )}

              {/* Píldora Contextual de Calentamiento (Opción B) encima de Serie 1 */}
              {(() => {
                const targetWeight = Math.max(...ex.sets.map((s) => s.weightKg), 0);
                const hasWarmup = ex.sets.some((s) => s.isWarmup);
                const isBarbell = ex.exercise.equipment === 'Barra';
                const singleWarmup =
                  !hasWarmup && !dismissedWarmupExercises[exIndex] && targetWeight >= 25
                    ? generateSingleWarmupSet(targetWeight, isBarbell)
                    : null;
                if (!singleWarmup) return null;
                const plateInfo = isBarbell ? calculateBarbellPlates(singleWarmup.weightKg) : null;
                const plateText =
                  plateInfo && plateInfo.perSide.length > 0
                    ? plateInfo.perSide.map((p) => `${p.count}×${p.weightKg}kg`).join('+') + '/lado'
                    : null;

                return (
                  <div className="rounded-xl bg-amber-500/10 border border-amber-500/25 px-3 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                    <div className="text-foreground tabular-nums">
                      <span className="font-bold">Calentamiento sugerido:</span>{' '}
                      <span className="font-semibold">
                        {singleWarmup.weightKg} kg &times; {singleWarmup.reps}
                      </span>
                      {plateText && (
                        <span className="text-[11px] text-amber-800 ml-1.5">
                          ({plateText})
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => addWarmupRampToExercise(exIndex, 'single')}
                        className="min-h-[36px] px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-[11px] font-bold transition-all active:scale-95"
                      >
                        + 1 serie
                      </button>
                      <button
                        type="button"
                        onClick={() => addWarmupRampToExercise(exIndex, 'ramp')}
                        className="min-h-[36px] px-2.5 py-1 rounded-lg bg-card hover:bg-amber-100/60 border border-amber-300 text-amber-900 text-[11px] font-semibold transition-all"
                      >
                        Rampa &times;3
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setDismissedWarmupExercises((prev) => ({ ...prev, [exIndex]: true }))
                        }
                        className="min-h-[36px] px-2 py-1 rounded-lg text-[11px] font-medium text-amber-800 hover:text-amber-950"
                      >
                        Omitir
                      </button>
                    </div>
                  </div>
                );
              })()}

              {/* Tabla de Series Interactiva */}
              {(() => {
                const isTimed = isTimedExercise(ex.exercise);
                return (
                  <div className="space-y-2">
                    <div className="grid grid-cols-12 gap-2 px-2 text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                      <div className="col-span-2 text-center">Serie</div>
                      <div className="col-span-3 text-center">Anterior</div>
                      <div className="col-span-3 text-center">Kg</div>
                      <div className="col-span-2 text-center">{isTimed ? 'Seg' : 'Reps'}</div>
                      <div className="col-span-2 text-center">{isTimed ? 'Tiempo' : 'Hecho'}</div>
                    </div>

                    {ex.sets.map((setRow, setIndex) => {
                      const workingSetNumber = ex.sets
                        .slice(0, setIndex + 1)
                        .filter((s) => !s.isWarmup).length;
                      const prevSet = !setRow.isWarmup
                        ? lookupLastSessionSet(
                            lastSessionSetsMap,
                            ex.exercise,
                            workingSetNumber,
                            prevRecord
                          )
                        : null;
                      const isThisSetTiming =
                        activeTimedSet !== null &&
                        activeTimedSet.exIndex === exIndex &&
                        activeTimedSet.setIndex === setIndex;
                      const prevLabel = prevSet
                        ? isTimed
                          ? `${prevSet.weightKg > 0 ? `${prevSet.weightKg}kg × ` : ''}${prevSet.reps}s`
                          : `${prevSet.weightKg}kg × ${prevSet.reps}`
                        : null;

                      return (
                        <div
                          key={setRow.id}
                          className={`grid grid-cols-12 gap-2 items-center p-2 rounded-xl border transition-all duration-300 ${
                            isThisSetTiming
                              ? 'bg-blue-500/10 border-blue-500/50 ring-2 ring-blue-400/35 shadow-sm'
                              : setRow.prType
                              ? 'bg-amber-500/15 border-amber-500/50 ring-2 ring-amber-400/40 shadow-sm'
                              : setRow.completed
                              ? 'bg-emerald-500/10 border-emerald-500/35'
                              : setRow.isWarmup
                              ? 'bg-amber-500/10 border-amber-500/30'
                              : 'bg-muted/25 border-border/60 hover:bg-muted/40'
                          }`}
                        >
                          <div className="col-span-2 flex items-center justify-center gap-1">
                            <span
                              className={`px-1.5 min-w-[28px] h-7 rounded-lg border text-[10px] font-bold flex items-center justify-center tabular-nums ${
                                setRow.prType
                                  ? 'bg-amber-500 border-amber-400 text-white animate-pulse'
                                  : setRow.isWarmup
                                  ? 'bg-amber-100 border-amber-300 text-amber-800'
                                  : 'bg-card border-border/60 text-foreground text-xs'
                              }`}
                              title={
                                setRow.prType
                                  ? '¡Nuevo PR!'
                                  : setRow.isWarmup
                                  ? 'Serie de calentamiento'
                                  : undefined
                              }
                            >
                              {setRow.prType ? (
                                <Trophy className="w-3.5 h-3.5" />
                              ) : setRow.isWarmup ? (
                                'Calentamiento'
                              ) : (
                                workingSetNumber
                              )}
                            </span>
                            {ex.sets.length > 1 && !setRow.completed && !isThisSetTiming && (
                              <button
                                type="button"
                                onClick={() => removeSetFromExercise(exIndex, setIndex)}
                                title="Eliminar serie"
                                className="p-1 text-muted-foreground hover:text-rose-600 transition-colors"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            )}
                          </div>

                          <div className="col-span-3 text-center text-xs text-muted-foreground font-medium tabular-nums">
                            {setRow.isWarmup ? (
                              <span>Calent.</span>
                            ) : prevSet && prevLabel ? (
                              setRow.completed ? (
                                <span>{prevLabel}</span>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => {
                                    updateSetField(exIndex, setIndex, 'weightKg', prevSet.weightKg);
                                    updateSetField(exIndex, setIndex, 'reps', prevSet.reps);
                                  }}
                                  title={
                                    isTimed
                                      ? 'Aplicar peso y tiempo de tu última serie'
                                      : 'Aplicar peso y repeticiones de tu última serie'
                                  }
                                  className="px-1.5 py-1 rounded-md hover:bg-muted hover:text-foreground transition-colors tabular-nums"
                                >
                                  {prevLabel}
                                </button>
                              )
                            ) : (
                              '—'
                            )}
                          </div>

                          <div className="col-span-3">
                            <NumericInput
                              value={setRow.weightKg}
                              onChange={(val) => updateSetField(exIndex, setIndex, 'weightKg', val)}
                              allowDecimal
                              min={0}
                              max={1000}
                              ariaLabel={
                                isTimed ? 'Lastre adicional en kilogramos' : 'Peso en kilogramos'
                              }
                              className="w-full min-h-[38px] text-center font-bold text-foreground bg-card border border-border/70 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                            />
                          </div>

                          <div className="col-span-2">
                            <NumericInput
                              value={setRow.reps}
                              onChange={(val) => updateSetField(exIndex, setIndex, 'reps', val)}
                              min={isTimed ? 5 : 0}
                              max={600}
                              ariaLabel={isTimed ? 'Tiempo objetivo en segundos' : 'Repeticiones'}
                              className="w-full min-h-[38px] text-center font-bold text-foreground bg-card border border-border/70 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                            />
                          </div>

                          <div className="col-span-2 flex justify-center">
                            {isTimed ? (
                              isThisSetTiming && activeTimedSet ? (
                                activeTimedSet.phase === 'prep' ? (
                                  <button
                                    type="button"
                                    onClick={handleSkipTimedPrep}
                                    title="Empezar cuenta atrás ahora"
                                    className="saas-btn min-h-[40px] px-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-[11px] font-bold tabular-nums inline-flex items-center justify-center shadow-xs"
                                  >
                                    {activeTimedSet.remainingSeconds}s
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={handleStopTimedSetEarly}
                                    title="Parar y guardar tiempo aguantado"
                                    className="saas-btn min-h-[40px] px-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold tabular-nums inline-flex items-center justify-center gap-1 shadow-xs"
                                  >
                                    <Square className="w-3 h-3 fill-current" />
                                    <span>{activeTimedSet.remainingSeconds}s</span>
                                  </button>
                                )
                              ) : setRow.completed ? (
                                <button
                                  type="button"
                                  onClick={() => toggleSetCompleted(exIndex, setIndex)}
                                  aria-label="Serie de plancha completada (pulsar para desmarcar)"
                                  title="Completada (pulsar para desmarcar)"
                                  className="saas-btn w-10 h-10 rounded-xl flex items-center justify-center border bg-emerald-600 border-emerald-600 text-white shadow-sm transition-all"
                                >
                                  <Check className="w-5 h-5" strokeWidth={2.5} />
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => handleStartTimedSet(exIndex, setIndex)}
                                  aria-label={`Iniciar plancha serie ${workingSetNumber}`}
                                  className="saas-btn min-h-[40px] px-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1 shadow-xs transition-all"
                                >
                                  <Play className="w-3 h-3 fill-current" />
                                  <span>Inicio</span>
                                </button>
                              )
                            ) : (
                              <button
                                type="button"
                                onClick={() => toggleSetCompleted(exIndex, setIndex)}
                                aria-label="Marcar serie como realizada"
                                className={`saas-btn w-10 h-10 rounded-xl flex items-center justify-center border transition-all ${
                                  setRow.completed
                                    ? 'bg-emerald-600 border-emerald-600 text-white shadow-sm'
                                    : 'bg-card border-border/80 text-muted-foreground hover:border-emerald-400 hover:text-emerald-600'
                                }`}
                              >
                                <Check className="w-5 h-5" strokeWidth={2.5} />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                );
              })()}

              {/* Pie del ejercicio: Añadir serie + Rampa Calentamiento + Selector de dificultad */}
              <div className="pt-2 border-t border-border/60 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => addSetToExercise(exIndex)}
                    className="saas-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-muted/50 hover:bg-muted text-foreground border border-border/60 text-xs font-semibold"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Añadir Serie</span>
                  </button>

                  {!ex.sets.some((s) => s.isWarmup) && Math.max(...ex.sets.map((s) => s.weightKg), 0) >= 25 && (
                    <button
                      type="button"
                      onClick={() => addWarmupRampToExercise(exIndex)}
                      title="Generar series progresivas de aproximación (sin fatiga)"
                      className="saas-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200/80 text-xs font-semibold"
                    >
                      <Flame className="w-3.5 h-3.5 text-amber-600" />
                      <span>Rampa Calent.</span>
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] font-semibold text-muted-foreground mr-1">
                    Esfuerzo:
                  </span>
                  {(
                    [
                      { id: 'easy', label: 'Fácil', cls: 'bg-emerald-600 text-white border-emerald-600' },
                      { id: 'optimal', label: 'Óptimo', cls: 'bg-blue-600 text-white border-blue-600' },
                      { id: 'hard', label: 'Al límite', cls: 'bg-amber-600 text-white border-amber-600' }
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setExerciseEffort(exIndex, opt.id)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-all ${
                        ex.effort === opt.id
                          ? opt.cls
                          : 'bg-muted/30 text-muted-foreground border-border/60 hover:text-foreground'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Botón para añadir nuevos ejercicios durante el entreno en vivo */}
      {!isFinished && (
        <div className="flex justify-center">
          <button
            type="button"
            onClick={() => setIsAddExerciseModalOpen(true)}
            className="saas-btn min-h-[44px] w-full sm:w-auto px-5 py-2.5 rounded-xl bg-card hover:bg-accent border border-dashed border-border/90 text-foreground text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 shadow-2xs"
          >
            <Plus className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <span>Añadir ejercicio al entreno</span>
          </button>
        </div>
      )}

      {/* Botón contextual al completar la última serie del entrenamiento */}
      {showBottomFinishCta && (
        <div
          ref={finishCtaRef}
          className="rounded-2xl bg-emerald-500/10 border-2 border-emerald-500/40 p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-sm animate-in fade-in slide-in-from-bottom-3 duration-200"
        >
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 className="w-4 h-4" />
              <span>Última serie completada</span>
            </div>
            <p className="text-sm font-bold text-foreground tabular-nums">
              {stats.completedSets}/{stats.totalSets} series &bull; {stats.volumeKg} kg &bull; {formatDuration(elapsedSeconds)}
            </p>
          </div>
          <button
            type="button"
            onClick={handleFinishWorkout}
            className="saas-btn min-h-[48px] px-6 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold inline-flex items-center justify-center gap-2 shadow-md shadow-emerald-600/20"
          >
            <CheckCircle2 className="w-5 h-5" />
            <span>Finalizar Entrenamiento</span>
          </button>
        </div>
      )}

      {/* Barra Flotante de Plancha / Ejercicio por Tiempo Activo */}
      {activeTimedSet && (
        <div className="fixed bottom-4 left-4 right-4 z-40 max-w-md mx-auto bg-slate-900 text-white rounded-2xl p-4 shadow-2xl border border-slate-700 animate-in fade-in slide-in-from-bottom-4 duration-200">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <div
                className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border ${
                  activeTimedSet.phase === 'prep'
                    ? 'bg-amber-500/20 border-amber-400/40 text-amber-400'
                    : 'bg-emerald-500/20 border-emerald-400/40 text-emerald-400'
                }`}
              >
                <Timer className="w-5 h-5 animate-pulse" />
              </div>
              <div className="min-w-0">
                <div
                  className={`text-[11px] font-bold uppercase tracking-wider truncate ${
                    activeTimedSet.phase === 'prep' ? 'text-amber-400' : 'text-emerald-400'
                  }`}
                >
                  {activeTimedSet.phase === 'prep'
                    ? `Prepárate · Serie ${activeTimedSet.setNumber}`
                    : `Aguantando · Serie ${activeTimedSet.setNumber}`}
                </div>
                <div className="text-2xl font-mono font-black tabular-nums">
                  {activeTimedSet.phase === 'prep'
                    ? `${activeTimedSet.remainingSeconds}s`
                    : formatDuration(activeTimedSet.remainingSeconds)}
                </div>
                <div className="text-[11px] text-slate-400 truncate">
                  {activeTimedSet.exerciseName}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {activeTimedSet.phase === 'prep' ? (
                <button
                  type="button"
                  onClick={handleSkipTimedPrep}
                  className="min-h-[42px] px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold inline-flex items-center gap-1"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>Empezar ya</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleStopTimedSetEarly}
                  className="min-h-[42px] px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold inline-flex items-center gap-1.5 tabular-nums"
                >
                  <Square className="w-3.5 h-3.5 fill-current" />
                  <span>Parar ({activeTimedSet.elapsedHoldSeconds}s)</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleCancelTimedSet}
                className="min-h-[42px] px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold"
              >
                Cancelar
              </button>
            </div>
          </div>

          {activeTimedSet.phase === 'active' && activeTimedSet.targetSeconds > 0 && (
            <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden mt-3">
              <div
                className="h-full bg-emerald-500 transition-all duration-200 ease-linear"
                style={{
                  width: `${Math.min(
                    100,
                    Math.round(
                      (activeTimedSet.remainingSeconds / activeTimedSet.targetSeconds) * 100
                    )
                  )}%`,
                }}
              />
            </div>
          )}
        </div>
      )}

      {/* Aviso Flotante: Siguiente ejercicio dentro de la Superserie */}
      {!activeTimedSet && !isRestRunning && supersetPrompt && !isFinished && (
        <div className="fixed bottom-4 left-4 right-4 z-40 max-w-md mx-auto bg-slate-900 text-white rounded-2xl p-4 shadow-2xl border border-indigo-500/50 animate-in fade-in slide-in-from-bottom-4 duration-200">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-indigo-500/20 border border-indigo-400/40 text-indigo-300 flex items-center justify-center shrink-0">
                <Link2 className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="text-[11px] font-bold uppercase tracking-wider text-indigo-300">
                  {supersetPrompt.groupLabel} · Ronda {supersetPrompt.roundNumber}
                </div>
                <div className="text-sm font-bold text-white truncate">
                  Siguiente: {supersetPrompt.nextSlotLabel} · {supersetPrompt.nextExerciseName}
                </div>
                <div className="text-[11px] text-slate-400">
                  Pasa directo al compañero sin descansar aún
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSupersetPrompt(null)}
              aria-label="Cerrar aviso de superserie"
              className="min-h-[42px] min-w-[42px] -mr-1 -mt-1 inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 mt-3">
            <button
              type="button"
              onClick={() => {
                exerciseCardRefs.current[supersetPrompt.nextBlockId]?.scrollIntoView({
                  behavior: 'smooth',
                  block: 'center',
                });
                setSupersetPrompt(null);
              }}
              className="min-h-[42px] flex-1 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5"
            >
              <ArrowDownRight className="w-4 h-4" />
              <span>Ir a {supersetPrompt.nextSlotLabel}</span>
            </button>
            {supersetPrompt.fallbackRestSeconds > 0 && (
              <button
                type="button"
                onClick={() => {
                  const { fallbackRestSeconds, groupLabel } = supersetPrompt;
                  setSupersetPrompt(null);
                  launchRestTimer(fallbackRestSeconds, groupLabel);
                }}
                className="min-h-[42px] px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 tabular-nums"
              >
                <Timer className="w-3.5 h-3.5 text-emerald-400" />
                <span>Descansar {supersetPrompt.fallbackRestSeconds}s</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Barra Flotante del Temporizador de Descanso Automático */}
      {!activeTimedSet && isRestRunning && restRemaining > 0 && (
        <div className="fixed bottom-4 left-4 right-4 z-40 max-w-md mx-auto bg-slate-900 text-white rounded-2xl p-4 shadow-2xl border border-slate-700 animate-in fade-in slide-in-from-bottom-4 duration-200">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-blue-600/20 border border-blue-500/40 text-blue-400 flex items-center justify-center">
                <Flame className="w-5 h-5 animate-pulse" />
              </div>
              <div>
                <div className="text-[11px] font-bold uppercase tracking-wider text-blue-400">
                  Descanso Automático
                </div>
                <div className="text-2xl font-mono font-black tabular-nums">
                  {formatDuration(restRemaining)}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => adjustActiveRestRemaining(-15)}
                className="min-h-[40px] px-2.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold tabular-nums"
              >
                -15s
              </button>
              <button
                type="button"
                onClick={() => adjustActiveRestRemaining(15)}
                className="min-h-[40px] px-2.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold tabular-nums"
              >
                +15s
              </button>
              <button
                type="button"
                onClick={() => adjustActiveRestRemaining(30)}
                className="min-h-[40px] px-2.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold tabular-nums"
              >
                +30s
              </button>
              <button
                type="button"
                onClick={() => setIsOledRestMode(true)}
                title="Abrir cuenta atrás a pantalla completa OLED sin bloquear el móvil"
                className="min-h-[40px] px-2.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold inline-flex items-center gap-1 text-slate-200"
              >
                <Maximize2 className="w-3.5 h-3.5 text-blue-400" />
                <span className="hidden sm:inline">Pantalla OLED</span>
              </button>
              <button
                type="button"
                onClick={stopRestTimer}
                className="min-h-[40px] px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-bold inline-flex items-center gap-1"
              >
                <SkipForward className="w-3.5 h-3.5" />
                <span>Saltar</span>
              </button>
            </div>
          </div>

          {restTotal > 0 && (
            <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden mt-3">
              <div
                className="h-full bg-blue-500 transition-all duration-1000 ease-linear"
                style={{ width: `${Math.min(100, Math.round((restRemaining / restTotal) * 100))}%` }}
              />
            </div>
          )}
        </div>
      )}

      {/* Pantalla Completa Always-On OLED para Descanso sin bloquear */}
      {isOledRestMode && isRestRunning && restRemaining > 0 && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Modo pantalla activa de descanso"
          className="fixed inset-0 z-50 bg-black text-white flex flex-col justify-between p-6 select-none animate-in fade-in duration-150"
        >
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs text-slate-400 tabular-nums">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
              <span>Sesión: {formatDuration(elapsedSeconds)}</span>
            </div>
            <button
              type="button"
              onClick={() => setIsOledRestMode(false)}
              className="min-h-[42px] px-3.5 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs font-semibold text-slate-200 hover:bg-slate-800 inline-flex items-center gap-1.5"
            >
              <Minimize2 className="w-3.5 h-3.5" />
              <span>Salir pantalla OLED</span>
            </button>
          </div>

          <div className="flex-1 flex flex-col items-center justify-center text-center space-y-5 max-w-md w-full mx-auto">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider bg-blue-500/15 text-blue-400 border border-blue-500/30">
              <Flame className="w-3.5 h-3.5 animate-pulse" />
              <span>Modo Pantalla Activa &middot; Descanso</span>
            </div>

            <div className="text-7xl sm:text-8xl font-mono font-black tracking-wider tabular-nums text-white">
              {formatDuration(restRemaining)}
            </div>

            {restExerciseName && (
              <p className="text-sm font-medium text-slate-400">
                Recuperando para continuar con{' '}
                <strong className="text-slate-200">{restExerciseName}</strong>
              </p>
            )}

            {restTotal > 0 && (
              <div className="w-full h-2 bg-slate-900 rounded-full overflow-hidden border border-slate-800">
                <div
                  className="h-full bg-blue-500 transition-all duration-1000 ease-linear"
                  style={{
                    width: `${Math.min(100, Math.round((restRemaining / restTotal) * 100))}%`,
                  }}
                />
              </div>
            )}

            <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2 w-full">
              <button
                type="button"
                onClick={() => adjustActiveRestRemaining(-15)}
                className="min-h-[46px] px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-sm font-bold text-slate-200 tabular-nums"
              >
                -15s
              </button>
              <button
                type="button"
                onClick={() => adjustActiveRestRemaining(15)}
                className="min-h-[46px] px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-sm font-bold text-slate-200 tabular-nums"
              >
                +15s
              </button>
              <button
                type="button"
                onClick={() => adjustActiveRestRemaining(30)}
                className="min-h-[46px] px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-sm font-bold text-slate-200 tabular-nums"
              >
                +30s
              </button>
              <button
                type="button"
                onClick={stopRestTimer}
                className="min-h-[46px] px-6 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-sm font-bold text-white inline-flex items-center gap-1.5"
              >
                <SkipForward className="w-4 h-4" />
                <span>Saltar</span>
              </button>
            </div>
          </div>

          <div className="text-center text-[11px] text-slate-500">
            Pantalla mantenida encendida en negro OLED para ahorrar batería
          </div>
        </div>
      )}

      {/* Visor 3D Contextual sin detener el cronómetro (A) */}
      <Exercise3DModal
        exercise={active3DExercise}
        cues={active3DExercise ? expertMap.get(active3DExercise.id)?.executionCues : undefined}
        machineLabel={active3DExercise ? expertMap.get(active3DExercise.id)?.machineLabel : undefined}
        onClose={() => setActive3DExercise(null)}
      />

      {/* Modal de Sustitución de Ejercicio en Vivo */}
      {swappingExIndex !== null && liveExercises[swappingExIndex] && (
        <ExerciseSwapModal
          currentExercise={liveExercises[swappingExIndex].exercise}
          currentWeightKg={
            liveExercises[swappingExIndex].sets.find((s) => !s.isWarmup)?.weightKg ?? 20
          }
          isOpen={true}
          onClose={() => setSwappingExIndex(null)}
          onSelectAlternative={handleConfirmSwapExercise}
        />
      )}

      {/* Modal para Añadir Nuevo Ejercicio Durante el Entreno en Vivo */}
      <LiveAddExerciseModal
        isOpen={isAddExerciseModalOpen}
        onClose={() => setIsAddExerciseModalOpen(false)}
        existingExerciseIds={liveExercises.map((ex) => ex.exercise.id)}
        lastSessionSetsMap={lastSessionSetsMap}
        history={history}
        onAddExercise={handleAddLiveExercise}
      />
    </div>
  );
}
