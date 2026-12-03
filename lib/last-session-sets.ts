import { CatalogExercise, isTimedExercise } from './exercise-catalog';
import { mapHevyToGarminCatalog } from './hevy-mapper';
import {
  ExerciseProgressRecord,
  RecordedSetPerformance,
} from './progressive-overload-engine';

export interface ExerciseLastSessionSets {
  date: string;
  timestampMs: number;
  sets: RecordedSetPerformance[];
}

function normalizeNameKey(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

function parseCsvLine(line: string): string[] {
  const values: string[] = [];
  let currentValue = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (char === '"') {
      if (inQuotes && line[i + 1] === '"') {
        currentValue += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (char === ',' && !inQuotes) {
      values.push(currentValue.trim());
      currentValue = '';
    } else {
      currentValue += char;
    }
  }
  values.push(currentValue.trim());
  return values;
}

const MONTHS_ES_EN: Record<string, number> = {
  jan: 0, ene: 0,
  feb: 1,
  mar: 2,
  apr: 3, abr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7, ago: 7,
  sep: 8, set: 8,
  oct: 9,
  nov: 10,
  dec: 11, dic: 11,
};

function parseFlexibleTimestamp(rawDate: string): { timestampMs: number; isoDate: string } {
  if (!rawDate) {
    return { timestampMs: 0, isoDate: '' };
  }
  const direct = Date.parse(rawDate);
  if (!Number.isNaN(direct)) {
    return {
      timestampMs: direct,
      isoDate: new Date(direct).toISOString().slice(0, 10),
    };
  }
  // Formato típico de Hevy: "25 Nov 2025, 18:30" o "12 Ene 2026, 09:15"
  const m = rawDate
    .trim()
    .match(/^(\d{1,2})\s+([A-Za-zÀ-ÿ]{3,})[.,]?\s+(\d{4})(?:,\s*(\d{1,2}):(\d{2}))?/);
  if (m) {
    const day = parseInt(m[1], 10);
    const monKey = m[2].toLowerCase().slice(0, 3);
    const year = parseInt(m[3], 10);
    const hh = m[4] ? parseInt(m[4], 10) : 12;
    const mm = m[5] ? parseInt(m[5], 10) : 0;
    const monthIdx = MONTHS_ES_EN[monKey];
    if (monthIdx !== undefined) {
      const dt = new Date(year, monthIdx, day, hh, mm, 0);
      const ts = dt.getTime();
      const pad = (n: number) => String(n).padStart(2, '0');
      return {
        timestampMs: ts,
        isoDate: `${year}-${pad(monthIdx + 1)}-${pad(day)}`,
      };
    }
  }
  return { timestampMs: 0, isoDate: rawDate.slice(0, 10) };
}

interface RawSessionBucket {
  timestampMs: number;
  isoDate: string;
  rows: { rawSetIndex: number; order: number; weightKg: number; reps: number }[];
}

/**
 * Construye un mapa por ejercicio con las series exactas (Serie 1, Serie 2, ...)
 * de la última sesión registrada en el historial CSV/Supabase y en la progresión local.
 */
export function buildLastSessionSetsMap(
  csvRaw: string | null | undefined,
  progressionHistory: Record<string, ExerciseProgressRecord>
): Record<string, ExerciseLastSessionSets> {
  // key -> (sessionKey -> bucket)
  const grouped = new Map<string, Map<string, RawSessionBucket>>();

  if (csvRaw && csvRaw.trim().length > 0) {
    const lines = csvRaw.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length >= 2) {
      const headers = parseCsvLine(lines[0]).map((h) => h.toLowerCase());
      const titleIdx = headers.indexOf('title');
      const startTimeIdx = headers.indexOf('start_time');
      const exTitleIdx = headers.indexOf('exercise_title');
      const setIdxCol = headers.indexOf('set_index');
      const setTypeCol = headers.indexOf('set_type');
      const weightCol = headers.indexOf('weight_kg');
      const repsCol = headers.indexOf('reps');
      const durationCol = headers.indexOf('duration_seconds');

      if (exTitleIdx !== -1) {
        for (let i = 1; i < lines.length; i++) {
          const cols = parseCsvLine(lines[i]);
          const exerciseTitle = cols[exTitleIdx]?.trim();
          if (!exerciseTitle) continue;

          const setType =
            setTypeCol !== -1 ? (cols[setTypeCol] || '').trim().toLowerCase() : 'normal';
          if (setType === 'warmup') continue;

          const weightKg = weightCol !== -1 ? parseFloat(cols[weightCol]) || 0 : 0;
          const rawReps = repsCol !== -1 ? parseInt(cols[repsCol], 10) || 0 : 0;
          const rawDuration =
            durationCol !== -1 ? Math.round(parseFloat(cols[durationCol]) || 0) : 0;
          const mapped = mapHevyToGarminCatalog(exerciseTitle);
          const timed = isTimedExercise(mapped);
          const effectiveValue = timed ? (rawDuration > 0 ? rawDuration : rawReps) : rawReps;
          if (effectiveValue <= 0 && weightKg <= 0) continue;

          const rawStartTime = startTimeIdx !== -1 ? cols[startTimeIdx]?.trim() || '' : '';
          const workoutTitle = titleIdx !== -1 ? cols[titleIdx]?.trim() || '' : '';
          const { timestampMs, isoDate } = parseFlexibleTimestamp(rawStartTime);
          const sessionKey = `${rawStartTime || isoDate || 'unknown'}|${workoutTitle}`;
          const rawSetIndex =
            setIdxCol !== -1 ? parseInt(cols[setIdxCol], 10) || i : i;

          const keys = [`name:${normalizeNameKey(exerciseTitle)}`];
          if (mapped && !mapped.id.startsWith('custom_')) {
            keys.unshift(mapped.id);
          }

          for (const key of keys) {
            let sessions = grouped.get(key);
            if (!sessions) {
              sessions = new Map<string, RawSessionBucket>();
              grouped.set(key, sessions);
            }
            let bucket = sessions.get(sessionKey);
            if (!bucket) {
              bucket = { timestampMs, isoDate, rows: [] };
              sessions.set(sessionKey, bucket);
            }
            bucket.rows.push({
              rawSetIndex,
              order: i,
              weightKg: Math.round(weightKg * 10) / 10,
              reps: effectiveValue,
            });
          }
        }
      }
    }
  }

  const result: Record<string, ExerciseLastSessionSets> = {};

  grouped.forEach((sessions, key) => {
    let latestBucket: RawSessionBucket | null = null;
    sessions.forEach((bucket) => {
      if (bucket.rows.length === 0) return;
      if (
        !latestBucket ||
        bucket.timestampMs > latestBucket.timestampMs ||
        (bucket.timestampMs === latestBucket.timestampMs &&
          bucket.isoDate > latestBucket.isoDate)
      ) {
        latestBucket = bucket;
      }
    });

    if (latestBucket) {
      const chosen = latestBucket as RawSessionBucket;
      const sorted = [...chosen.rows].sort((a, b) =>
        a.rawSetIndex !== b.rawSetIndex
          ? a.rawSetIndex - b.rawSetIndex
          : a.order - b.order
      );
      result[key] = {
        date: chosen.isoDate,
        timestampMs: chosen.timestampMs,
        sets: sorted.map((r, idx) => ({
          setIndex: idx,
          weightKg: r.weightKg,
          reps: r.reps,
        })),
      };
    }
  });

  // Fusionar con historial detallado guardado al finalizar entrenos en vivo
  for (const [exerciseId, record] of Object.entries(progressionHistory)) {
    if (!record.lastSetDetails || record.lastSetDetails.length === 0) continue;
    const existing = result[exerciseId];
    const recordDate = record.lastDate || '';
    const recordTs = recordDate ? Date.parse(`${recordDate}T23:59:59Z`) || 0 : 0;

    if (!existing || recordDate >= existing.date) {
      result[exerciseId] = {
        date: recordDate,
        timestampMs: Math.max(recordTs, existing?.timestampMs || 0),
        sets: record.lastSetDetails.map((s, idx) => ({
          setIndex: idx,
          weightKg: s.weightKg,
          reps: s.reps,
        })),
      };
    }
  }

  return result;
}

/**
 * Devuelve exactamente la serie `workingSetNumber` (1-based) de la última sesión
 * del ejercicio, sin repetir la mejor serie en filas diferentes.
 */
export function lookupLastSessionSet(
  map: Record<string, ExerciseLastSessionSets>,
  exercise: Pick<CatalogExercise, 'id' | 'name'>,
  workingSetNumber: number,
  fallbackRecord?: ExerciseProgressRecord
): RecordedSetPerformance | null {
  if (workingSetNumber < 1) return null;
  const idx = workingSetNumber - 1;

  const byId = map[exercise.id];
  if (byId) {
    return byId.sets[idx] ?? null;
  }

  const byName = map[`name:${normalizeNameKey(exercise.name)}`];
  if (byName) {
    return byName.sets[idx] ?? null;
  }

  if (fallbackRecord?.lastSetDetails && fallbackRecord.lastSetDetails.length > 0) {
    return fallbackRecord.lastSetDetails[idx] ?? null;
  }

  if (fallbackRecord && workingSetNumber <= Math.max(1, fallbackRecord.lastSets || 1)) {
    return {
      setIndex: idx,
      weightKg: fallbackRecord.lastWeightKg,
      reps: fallbackRecord.lastReps,
    };
  }

  return null;
}
