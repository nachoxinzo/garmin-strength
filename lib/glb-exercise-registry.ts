export const BASE_MANNEQUIN_GLB_URL = '/models/base-mannequin-muscular.glb?v=4';
export const BASE_MANNEQUIN_CREDIT =
  'Modelo 3D: "Male Base Muscular Anatomy" por Harshit Prajapati (Sketchfab) · CC BY 4.0';

export interface GlbExerciseConfig {
  animUrl: string;
  equipment: 'barbell_back_squat' | 'none';
  badgeLabel: string;
}

export const GLB_EXERCISE_MANIFEST: Record<string, GlbExerciseConfig> = {
  squat_back_barbell: {
    animUrl: '/models/anim-squat_back_barbell.glb?v=4',
    equipment: 'barbell_back_squat',
    badgeLabel: 'Modelo Muscular 3D v4 · Sentadilla GLB',
  },
};

export function getGlbExerciseConfig(exerciseId?: string | null): GlbExerciseConfig | null {
  if (!exerciseId) return null;
  return GLB_EXERCISE_MANIFEST[exerciseId] || null;
}

const glbBufferCache = new Map<string, Promise<ArrayBuffer>>();

export function fetchCachedGlbBuffer(url: string): Promise<ArrayBuffer> {
  const existing = glbBufferCache.get(url);
  if (existing) return existing;

  const promise = fetch(url).then(async (res) => {
    if (!res.ok) {
      throw new Error(`No se pudo descargar el modelo 3D (${res.status})`);
    }
    return res.arrayBuffer();
  });

  // Si falla la descarga, eliminamos la promesa fallida para permitir reintentos
  promise.catch(() => {
    if (glbBufferCache.get(url) === promise) {
      glbBufferCache.delete(url);
    }
  });

  glbBufferCache.set(url, promise);
  return promise;
}
