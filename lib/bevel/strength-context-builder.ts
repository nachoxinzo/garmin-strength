import { EXERCISE_CATALOG } from '@/lib/exercise-catalog';
import { loadGarminWellnessSnapshot } from '@/lib/garmin-wellness-client';
import { loadProgressionHistory } from '@/lib/progressive-overload-engine';
import { analyzeWeeklyMuscleBalance, MuscleVolumeStatus } from '@/lib/weekly-volume-analyzer';
import { getTodayWeekKey, loadWeeklyPlan } from '@/lib/weekly-planner';
import { sanitizeText } from './validation';
import { loadIronSyncWorkoutLogs } from './workout-logs-bridge';

export interface StrengthSessionSummary {
  date: string;
  title: string;
  exercisesCount: number;
  totalSets: number;
  totalVolumeKg: number;
  avgRpe: number | null;
  topSets: string[];
}

export interface ExerciseStrengthSummary {
  name: string;
  lastWeightKg: number;
  lastReps: number;
  lastSets: number;
  estimated1RM: number;
  lastDate: string;
  effortRating: 'easy' | 'optimal' | 'hard';
  isStalled: boolean;
}

export interface StrengthCoachContext {
  sessionsLast28d: number;
  volumeLast7dKg: number;
  recentSessions: StrengthSessionSummary[];
  weeklyMuscleVolume: MuscleVolumeStatus[];
  topExercises: ExerciseStrengthSummary[];
  todayPlannedRoutine: {
    name: string;
    blocksCount: number;
    exercises: string[];
  } | null;
  localFatigue: {
    lowerBody: string;
    upperBody: string;
    weeklySportMinutes: Record<string, number>;
  } | null;
}

const catalogById = new Map(EXERCISE_CATALOG.map((e) => [e.id, e]));

/**
 * Recopila el contexto real de fuerza de IronSync (`workout_logs`, volumen semanal por
 * grupo muscular, progresión / mesetas de e1RM, rutina planificada para hoy y fatiga local)
 * para enriquecer tanto el Motor Local como Gemini/OpenAI del Entrenador.
 */
export async function buildStrengthCoachContext(): Promise<StrengthCoachContext> {
  const logs = await loadIronSyncWorkoutLogs();

  const cutoff28Iso = new Date(Date.now() - 28 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const cutoff7Iso = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

  const sessionMap = new Map<
    string,
    {
      date: string;
      title: string;
      exercises: Set<string>;
      totalSets: number;
      totalVolumeKg: number;
      rpeSum: number;
      rpeCount: number;
      bestByEx: Map<string, { weight: number; reps: number; vol: number }>;
    }
  >();

  let volumeLast7dKg = 0;

  for (const row of logs) {
    const date = String(row.performed_at || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < cutoff28Iso) continue;

    const title = sanitizeText(row.workout_title || 'Sesión de Fuerza', 60) || 'Sesión de Fuerza';
    const key = `${date}|${title.toLowerCase()}`;
    let sess = sessionMap.get(key);
    if (!sess) {
      sess = {
        date,
        title,
        exercises: new Set<string>(),
        totalSets: 0,
        totalVolumeKg: 0,
        rpeSum: 0,
        rpeCount: 0,
        bestByEx: new Map(),
      };
      sessionMap.set(key, sess);
    }

    const exName = sanitizeText(row.exercise_title || '', 60);
    const weight = Math.max(0, Number(row.weight_kg) || 0);
    const reps = Math.max(0, Number(row.reps) || 0);
    const setVol = weight > 0 ? weight * Math.max(1, reps) : reps * 10;

    if (exName) sess.exercises.add(exName);
    sess.totalSets++;
    sess.totalVolumeKg += weight * Math.max(1, reps);
    if (date >= cutoff7Iso) {
      volumeLast7dKg += weight * Math.max(1, reps);
    }

    const rpe = Number(row.rpe);
    if (Number.isFinite(rpe) && rpe >= 5 && rpe <= 10) {
      sess.rpeSum += rpe;
      sess.rpeCount++;
    }

    if (exName) {
      const prevBest = sess.bestByEx.get(exName);
      if (!prevBest || setVol > prevBest.vol) {
        sess.bestByEx.set(exName, { weight, reps, vol: setVol });
      }
    }
  }

  const allSessions = Array.from(sessionMap.values()).sort((a, b) =>
    b.date.localeCompare(a.date),
  );

  const recentSessions: StrengthSessionSummary[] = allSessions.slice(0, 5).map((s) => ({
    date: s.date,
    title: s.title,
    exercisesCount: s.exercises.size,
    totalSets: s.totalSets,
    totalVolumeKg: Math.round(s.totalVolumeKg),
    avgRpe: s.rpeCount > 0 ? Math.round((s.rpeSum / s.rpeCount) * 10) / 10 : null,
    topSets: Array.from(s.bestByEx.entries())
      .slice(0, 4)
      .map(([name, best]) => `${name}: ${best.weight} kg x ${best.reps}`),
  }));

  const weeklyMuscleVolume =
    typeof window !== 'undefined' ? analyzeWeeklyMuscleBalance() : [];

  const progressionMap = typeof window !== 'undefined' ? loadProgressionHistory() : {};
  const topExercises: ExerciseStrengthSummary[] = Object.values(progressionMap)
    .sort((a, b) => b.lastDate.localeCompare(a.lastDate))
    .slice(0, 8)
    .map((rec) => {
      const exMeta = catalogById.get(rec.exerciseId);
      const est1RM =
        typeof rec.bestEstimated1RM === 'number' && rec.bestEstimated1RM > 0
          ? rec.bestEstimated1RM
          : rec.lastWeightKg * (1 + rec.lastReps / 30);
      return {
        name: exMeta?.name || rec.exerciseId,
        lastWeightKg: rec.lastWeightKg,
        lastReps: rec.lastReps,
        lastSets: rec.lastSets,
        estimated1RM: Math.round(est1RM * 10) / 10,
        lastDate: rec.lastDate,
        effortRating: rec.effort,
        isStalled: rec.consecutiveHardCount >= 2,
      };
    });

  let todayPlannedRoutine: StrengthCoachContext['todayPlannedRoutine'] = null;
  if (typeof window !== 'undefined') {
    const plan = loadWeeklyPlan();
    const todayKey = getTodayWeekKey();
    const planned = plan[todayKey];
    if (planned && planned.blocks.length > 0) {
      todayPlannedRoutine = {
        name: sanitizeText(planned.name, 50) || 'Rutina de Hoy',
        blocksCount: planned.blocks.length,
        exercises: planned.blocks
          .slice(0, 8)
          .map((b) => `${b.exercise.name} (${b.sets}x${b.reps}, ${b.weightKg} kg)`),
      };
    }
  }

  const wellness = typeof window !== 'undefined' ? loadGarminWellnessSnapshot() : null;
  const localFatigue = wellness
    ? {
        lowerBody: wellness.lowerBodyFatigue,
        upperBody: wellness.upperBodyFatigue,
        weeklySportMinutes: wellness.weeklySportMinutes,
      }
    : null;

  return {
    sessionsLast28d: allSessions.length,
    volumeLast7dKg: Math.round(volumeLast7dKg),
    recentSessions,
    weeklyMuscleVolume,
    topExercises,
    todayPlannedRoutine,
    localFatigue,
  };
}
