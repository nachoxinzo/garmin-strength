import { loadIronSyncWorkoutLogs } from '@/lib/bevel/workout-logs-bridge';
import {
  CatalogExercise,
  EXERCISE_CATALOG,
  MuscleGroup,
} from '@/lib/exercise-catalog';
import { loadProgressionHistory } from '@/lib/progressive-overload-engine';

export interface RecentExerciseEntry {
  id?: string;
  name: string;
  muscleGroup?: MuscleGroup;
  pattern?: string;
  date: string; // YYYY-MM-DD
  sets: number;
}

export interface RecentTrainingContext {
  recentExercises: RecentExerciseEntry[];
  recentExerciseIds: string[];
  last48hExerciseIds: string[];
  weeklySetsByMuscle: Record<MuscleGroup, number>;
  realWeeklyDeficits: MuscleGroup[];
  sessionsThisWeek: number;
}

export const WEEKLY_MIN_SETS_BY_MUSCLE: Record<MuscleGroup, number> = {
  Pecho: 10,
  Espalda: 12,
  Piernas: 12,
  Hombros: 10,
  Brazos: 8,
  Core: 6,
};

const ALL_MUSCLE_GROUPS: MuscleGroup[] = [
  'Pecho',
  'Espalda',
  'Piernas',
  'Hombros',
  'Brazos',
  'Core',
];

function normalizeText(raw: string): string {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const STOPWORDS = new Set([
  'de',
  'con',
  'en',
  'a',
  'al',
  'la',
  'el',
  'los',
  'las',
  'y',
  'o',
  'para',
  'por',
]);

function tokenizeMeaningful(raw: string): string[] {
  return normalizeText(raw)
    .split(' ')
    .filter((w) => w.length > 1 && !STOPWORDS.has(w));
}

const catalogById = new Map(EXERCISE_CATALOG.map((e) => [e.id, e]));
const catalogByNormName = new Map(EXERCISE_CATALOG.map((e) => [normalizeText(e.name), e]));
const catalogByNormGarmin = new Map(
  EXERCISE_CATALOG.map((e) => [normalizeText(e.garminName), e]),
);
const catalogTokens = EXERCISE_CATALOG.map((e) => ({
  ex: e,
  tokens: new Set(tokenizeMeaningful(e.name)),
}));

export function matchExerciseToCatalog(rawTitle: string): CatalogExercise | undefined {
  const trimmed = String(rawTitle || '').trim();
  if (!trimmed) return undefined;

  const byId = catalogById.get(trimmed);
  if (byId) return byId;

  const norm = normalizeText(trimmed);
  if (!norm) return undefined;

  const byName = catalogByNormName.get(norm);
  if (byName) return byName;

  const byGarmin = catalogByNormGarmin.get(norm.replace(/_/g, ' '));
  if (byGarmin) return byGarmin;

  const inputTokens = tokenizeMeaningful(trimmed);
  if (inputTokens.length === 0) return undefined;

  let bestEx: CatalogExercise | undefined;
  let bestScore = 0;

  for (const { ex, tokens } of catalogTokens) {
    if (tokens.size === 0) continue;
    let overlap = 0;
    for (const t of inputTokens) {
      if (tokens.has(t)) overlap++;
    }
    const ratio = overlap / Math.max(inputTokens.length, tokens.size);
    if (ratio >= 0.65 && ratio > bestScore) {
      bestScore = ratio;
      bestEx = ex;
    }
  }

  return bestEx;
}

/**
 * Recopila los ejercicios reales realizados en los últimos `daysWindow` días
 * combinando `workout_logs` (Supabase RLS), `hevy_raw_csv_cache` y `progressionHistory`,
 * deduplicando por `(fecha, ejercicio)` para que el generador evite repeticiones y cubra déficits reales.
 */
export async function collectRecentTrainingContext(
  daysWindow = 7,
): Promise<RecentTrainingContext> {
  const nowMs = Date.now();
  const cutoffIso = new Date(nowMs - daysWindow * 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);
  const cutoff48Iso = new Date(nowMs - 48 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);

  const byDateAndEx = new Map<string, RecentExerciseEntry>();
  const distinctSessionKeys = new Set<string>();

  // 1. Fuente primaria: workout_logs (Supabase) + hevy_raw_csv_cache (local)
  const logs = await loadIronSyncWorkoutLogs();
  for (const row of logs) {
    const date = String(row.performed_at || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < cutoffIso) continue;

    const rawName = String(row.exercise_title || '').trim();
    const normName = normalizeText(rawName);
    if (!normName) continue;

    const sessionTitle = String(row.workout_title || 'Sesión').trim().toLowerCase();
    distinctSessionKeys.add(`${date}|${sessionTitle}`);

    const key = `${date}|${normName}`;
    const existing = byDateAndEx.get(key);
    if (existing) {
      existing.sets += 1;
    } else {
      const cat = matchExerciseToCatalog(rawName);
      byDateAndEx.set(key, {
        id: cat?.id,
        name: cat?.name || rawName,
        muscleGroup: cat?.muscleGroup,
        pattern: cat?.pattern,
        date,
        sets: 1,
      });
    }
  }

  // 2. Complemento: historial local de Entreno en Vivo (loadProgressionHistory) sin duplicar
  if (typeof window !== 'undefined') {
    const history = loadProgressionHistory();
    for (const rec of Object.values(history)) {
      const date = String(rec.lastDate || '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < cutoffIso) continue;

      const cat = catalogById.get(rec.exerciseId);
      const exName = cat?.name || rec.exerciseId;
      const normName = normalizeText(exName);
      if (!normName) continue;

      const key = `${date}|${normName}`;
      if (!byDateAndEx.has(key)) {
        distinctSessionKeys.add(`${date}|live`);
        byDateAndEx.set(key, {
          id: cat?.id || rec.exerciseId,
          name: exName,
          muscleGroup: cat?.muscleGroup,
          pattern: cat?.pattern,
          date,
          sets: Math.max(1, Number(rec.lastSets) || 3),
        });
      }
    }
  }

  const recentExercises = Array.from(byDateAndEx.values())
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 35);

  const recentIdSet = new Set<string>();
  const last48hSet = new Set<string>();
  const weeklySetsByMuscle: Record<MuscleGroup, number> = {
    Pecho: 0,
    Espalda: 0,
    Piernas: 0,
    Hombros: 0,
    Brazos: 0,
    Core: 0,
  };

  for (const item of recentExercises) {
    if (item.id) {
      recentIdSet.add(item.id);
      if (item.date >= cutoff48Iso) {
        last48hSet.add(item.id);
      }
    }
    if (item.muscleGroup && item.muscleGroup in weeklySetsByMuscle) {
      weeklySetsByMuscle[item.muscleGroup] += item.sets;
    }
  }

  const realWeeklyDeficits = ALL_MUSCLE_GROUPS.filter(
    (m) => weeklySetsByMuscle[m] < WEEKLY_MIN_SETS_BY_MUSCLE[m],
  );

  return {
    recentExercises,
    recentExerciseIds: Array.from(recentIdSet),
    last48hExerciseIds: Array.from(last48hSet),
    weeklySetsByMuscle,
    realWeeklyDeficits,
    sessionsThisWeek: distinctSessionKeys.size,
  };
}
