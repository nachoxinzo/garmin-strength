import { DbWorkoutLog, isSupabaseConfigured, parseCsvToDbLogs, supabase } from '@/lib/supabase';
import { buildDefaultSleep, buildIntradayCurve } from './helpers';
import { recomputeAllDays } from './scoring';
import type { BevelUserProfile, DailyMetrics, WorkoutLog } from './types';

function extractIsoDate(raw: string): string | null {
  const m = String(raw || '').match(/(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
}

function extractTimeHHmm(raw: string): string {
  const m = String(raw || '').match(/\d{4}-\d{2}-\d{2}[T\s](\d{2}:\d{2})/);
  return m ? m[1] : '18:00';
}

function hhmmToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

/**
 * Lee los entrenamientos existentes desde `workout_logs` (Supabase RLS del usuario autenticado,
 * modo estrictamente solo lectura) y `hevy_raw_csv_cache` local, deduplicando por serie.
 */
export async function loadIronSyncWorkoutLogs(): Promise<DbWorkoutLog[]> {
  const dedup = new Map<string, DbWorkoutLog>();

  const pushUnique = (rows: DbWorkoutLog[]) => {
    for (const r of rows) {
      const dateStr = extractIsoDate(r.performed_at) || '';
      if (!dateStr) continue;
      const exKey = String(r.exercise_title || '').trim().toLowerCase();
      if (!exKey) continue;
      const key = `${dateStr}|${exKey}|${Number(r.set_index) || 0}`;
      if (!dedup.has(key)) {
        dedup.set(key, r);
      }
    }
  };

  if (typeof window !== 'undefined') {
    try {
      const cachedCsv = localStorage.getItem('hevy_raw_csv_cache');
      if (cachedCsv) {
        pushUnique(parseCsvToDbLogs(cachedCsv));
      }
    } catch {
      // ignore storage errors
    }
  }

  if (isSupabaseConfigured() && supabase) {
    try {
      const { data: authData } = await supabase.auth.getUser();
      const userId = authData?.user?.id;
      if (userId) {
        const { data, error } = await supabase
          .from('workout_logs')
          .select('workout_title, performed_at, exercise_title, set_index, weight_kg, reps, rpe')
          .eq('user_id', userId)
          .order('performed_at', { ascending: true })
          .limit(2000);

        if (!error && Array.isArray(data)) {
          pushUnique(data as DbWorkoutLog[]);
        }
      }
    } catch {
      // Fall back quietly to local cache
    }
  }

  return Array.from(dedup.values());
}

/**
 * Convierte sesiones agrupadas de `workout_logs` en `WorkoutLog` de Bevel e inyecta su
 * carga neuromuscular/cardiovascular en el Strain diario (idempotente).
 */
export function mergeWorkoutLogsIntoBevelDays(
  existingDays: DailyMetrics[],
  logs: DbWorkoutLog[],
  profile: BevelUserProfile
): { days: DailyMetrics[]; syncedSessionsCount: number } {
  // Agrupar series por sesión (fecha + título)
  interface SessionAccumulator {
    date: string;
    title: string;
    startTime: string;
    setsCount: number;
    exercises: Set<string>;
    volumeKg: number;
  }

  const sessionsMap = new Map<string, SessionAccumulator>();

  for (const row of logs) {
    const date = extractIsoDate(row.performed_at);
    if (!date) continue;
    const title = (row.workout_title || 'Entreno de Fuerza').trim();
    const key = `${date}|${title.toLowerCase()}`;
    let acc = sessionsMap.get(key);
    if (!acc) {
      acc = {
        date,
        title,
        startTime: extractTimeHHmm(row.performed_at),
        setsCount: 0,
        exercises: new Set<string>(),
        volumeKg: 0,
      };
      sessionsMap.set(key, acc);
    }
    acc.setsCount += 1;
    acc.exercises.add(row.exercise_title.trim());
    const reps = Math.max(0, Number(row.reps) || 0);
    const weight = Math.max(0, Number(row.weight_kg) || 0);
    acc.volumeKg += weight * Math.max(1, reps);
  }

  // Limpiar previos `ironsync` para garantizar idempotencia antes de re-inyectar
  const byDate = new Map<string, DailyMetrics>();
  for (const d of existingDays) {
    const keptWorkouts = d.workouts.filter((w) => w.source !== 'ironsync');
    const keptSources = d.sources.filter((s) => s !== 'ironsync');
    byDate.set(d.date, {
      ...d,
      workouts: keptWorkouts,
      sources: keptSources.length > 0 ? keptSources : ['manual'],
    });
  }

  let syncedSessionsCount = 0;

  // Ordenar sesiones por fecha para tener métricas consistentes (últimos 90 días)
  const sessions = Array.from(sessionsMap.values()).sort((a, b) => a.date.localeCompare(b.date));

  for (const sess of sessions) {
    // Estima duración y carga realista de entrenamiento de fuerza (3 min/serie entre trabajo + descanso)
    const durationMin = Math.max(18, Math.min(130, Math.round(sess.setsCount * 3.1)));
    const avgHr = Math.min(162, Math.max(114, 118 + Math.round(sess.setsCount * 0.85)));
    const maxHr = Math.min(profile.maxHr, avgHr + 24);
    const calories = Math.round(durationMin * 6.2 + sess.volumeKg * 0.012);
    // Contribución de Strain ajustada al esfuerzo neuromuscular real + tonelaje
    const strengthStrain = Math.max(
      8,
      Math.min(54, Math.round(sess.setsCount * 1.35 + Math.sqrt(Math.max(0, sess.volumeKg)) * 0.16))
    );

    let day = byDate.get(sess.date);
    if (!day) {
      day = {
        date: sess.date,
        vitals: { hrvMs: 56, rhrBpm: 54, respRate: 14.4, spo2Pct: 98.0, skinTempDeltaC: 0 },
        sleep: buildDefaultSleep(450, 91, sess.date.length + sess.setsCount),
        workouts: [],
        naps: [],
        activeKcal: Math.max(220, calories),
        steps: 7800,
        intraday: [],
        recoveryScore: 70,
        sleepScore: 78,
        strainScore: 30,
        targetStrainMin: 45,
        targetStrainMax: 70,
        stressAvg: 24,
        stressCurrent: 22,
        energyCurrent: 70,
        energyPeak: 82,
        energyRecharged: 44,
        energyDrained: 28,
        sources: ['ironsync'],
      };
      day.intraday = buildIntradayCurve(day.vitals.rhrBpm, [], day.stressAvg, sess.date.length);
    }

    // Evitar doble conteo si Garmin ya importó la misma sesión de fuerza en una ventana de ±60 min
    const sessMin = hhmmToMinutes(sess.startTime);
    const hasGarminDuplicate = day.workouts.some(
      (w) =>
        w.source === 'garmin' &&
        w.type === 'strength' &&
        Math.abs(hhmmToMinutes(w.startTime) - sessMin) <= 60
    );

    if (hasGarminDuplicate) {
      // Reforzar la sesión Garmin existente añadiendo detalle del volumen IronSync sin duplicar
      day.workouts = day.workouts.map((w) =>
        w.source === 'garmin' &&
        w.type === 'strength' &&
        Math.abs(hhmmToMinutes(w.startTime) - sessMin) <= 60
          ? {
              ...w,
              strainContribution: Math.max(w.strainContribution, strengthStrain),
            }
          : w
      );
    } else {
      const ironWorkout: WorkoutLog = {
        id: `ironsync-${sess.date}-${sess.title.slice(0, 16)}-${syncedSessionsCount}`,
        title: `${sess.title} (${sess.exercises.size} ej · ${Math.round(sess.volumeKg)} kg)`,
        type: 'strength',
        startTime: sess.startTime,
        durationMin,
        avgHr,
        maxHr,
        calories,
        strainContribution: strengthStrain,
        source: 'ironsync',
      };
      day.workouts = [...day.workouts, ironWorkout];
      day.activeKcal = Math.max(day.activeKcal, calories);
    }

    day.sources = Array.from(new Set([...day.sources, 'ironsync' as const]));
    day.intraday = buildIntradayCurve(
      day.vitals.rhrBpm,
      day.workouts,
      day.stressAvg,
      sess.date.length + sess.setsCount
    );
    byDate.set(sess.date, day);
    syncedSessionsCount++;
  }

  const allDays = Array.from(byDate.values());
  if (allDays.length === 0) {
    return { days: [], syncedSessionsCount: 0 };
  }

  return {
    days: recomputeAllDays(allDays, profile),
    syncedSessionsCount,
  };
}
