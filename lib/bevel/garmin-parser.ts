import { buildDefaultSleep, buildIntradayCurve } from './helpers';
import { estimateWorkoutStrain, recomputeAllDays } from './scoring';
import type { BevelUserProfile, DailyMetrics, WorkoutCategory, WorkoutLog } from './types';
import { clampNum, safeJsonParse, sanitizeText } from './validation';

const MAX_GARMIN_FILE_BYTES = 15 * 1024 * 1024; // 15 MB

export interface GarminImportResult {
  days: DailyMetrics[];
  daysImported: number;
  workoutsImported: number;
}

function mapCategory(raw: string): WorkoutCategory {
  const t = raw.toLowerCase();
  if (t.includes('strength') || t.includes('fuerza') || t.includes('weight')) return 'strength';
  if (t.includes('hiit') || t.includes('interval') || t.includes('cardio_training'))
    return 'hiit';
  if (t.includes('cycl') || t.includes('bike') || t.includes('ciclismo') || t.includes('bici'))
    return 'cycling';
  if (t.includes('walk') || t.includes('hik') || t.includes('camin')) return 'walk';
  if (t.includes('yoga') || t.includes('pilates')) return 'yoga';
  if (
    t.includes('run') ||
    t.includes('carr') ||
    t.includes('swim') ||
    t.includes('natac') ||
    t.includes('row')
  ) {
    return 'cardio';
  }
  return 'other';
}

function parseCsvLine(line: string): string[] {
  const cells: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

function parseDurationToMin(raw: string): number {
  const parts = raw.split(':').map(Number);
  if (parts.length === 3 && parts.every((n) => Number.isFinite(n))) {
    return Math.max(5, Math.round(parts[0] * 60 + parts[1] + parts[2] / 60));
  }
  if (parts.length === 2 && parts.every((n) => Number.isFinite(n))) {
    return Math.max(5, Math.round(parts[0] + parts[1] / 60));
  }
  return Math.round(clampNum(raw, 5, 600, 35));
}

function parseGarminActivitiesCsv(
  text: string,
  existingDays: DailyMetrics[],
  profile: BevelUserProfile
): GarminImportResult {
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) {
    throw new Error('El CSV de Garmin está vacío o no tiene filas de actividades.');
  }

  const headers = parseCsvLine(lines[0]).map((h) => h.toLowerCase());
  const idxType = headers.findIndex((h) => h.includes('tipo') || h.includes('activity type'));
  const idxDate = headers.findIndex((h) => h === 'fecha' || h === 'date');
  const idxTitle = headers.findIndex((h) => h.includes('título') || h.includes('title'));
  const idxCal = headers.findIndex((h) => h.includes('calor'));
  const idxTime = headers.findIndex((h) => h.includes('tiempo') || h === 'time');
  const idxAvgHr = headers.findIndex(
    (h) => h.includes('fc media') || h.includes('avg hr') || h.includes('average hr')
  );
  const idxMaxHr = headers.findIndex((h) => h.includes('fc máxima') || h.includes('max hr'));

  if (idxDate === -1) {
    throw new Error('No se encontró la columna de fecha en el CSV de Garmin.');
  }

  const byDate = new Map(existingDays.map((d) => [d.date, { ...d, workouts: [...d.workouts] }]));
  let workoutsImported = 0;
  const touchedDates = new Set<string>();

  for (let i = 1; i < Math.min(lines.length, 500); i++) {
    const cols = parseCsvLine(lines[i]);
    const rawDate = cols[idxDate] || '';
    const dateMatch = rawDate.match(/(\d{4}-\d{2}-\d{2})/);
    if (!dateMatch) continue;
    const date = dateMatch[1];
    const startTime = rawDate.match(/(\d{2}:\d{2})/)?.[1] || '18:00';

    const title =
      sanitizeText(cols[idxTitle] || cols[idxType] || 'Actividad Garmin', 80) || 'Actividad Garmin';
    const rawType = cols[idxType] || title;
    const durationMin = idxTime >= 0 ? parseDurationToMin(cols[idxTime] || '35') : 35;
    const avgHr = Math.round(clampNum(idxAvgHr >= 0 ? cols[idxAvgHr] : 142, 60, 220, 142));
    const maxHr = Math.round(
      clampNum(idxMaxHr >= 0 ? cols[idxMaxHr] : avgHr + 18, avgHr, 230, avgHr + 18)
    );
    const calories = Math.round(
      clampNum(
        idxCal >= 0 ? String(cols[idxCal]).replace(/[^\d.]/g, '') : durationMin * 8,
        10,
        6000,
        durationMin * 8
      )
    );

    const extId = `garmin-csv-${date}-${i}`;
    let day = byDate.get(date);
    if (!day) {
      day = {
        date,
        vitals: { hrvMs: 56, rhrBpm: 54, respRate: 14.4, spo2Pct: 98.0, skinTempDeltaC: 0 },
        sleep: buildDefaultSleep(450, 91, date.length + i),
        workouts: [],
        naps: [],
        activeKcal: 0,
        steps: 8500,
        intraday: [],
        recoveryScore: 70,
        sleepScore: 78,
        strainScore: 35,
        targetStrainMin: 45,
        targetStrainMax: 70,
        stressAvg: 24,
        stressCurrent: 22,
        energyCurrent: 68,
        energyPeak: 82,
        energyRecharged: 45,
        energyDrained: 30,
        sources: ['garmin'],
      };
    }

    const workout: WorkoutLog = {
      id: extId,
      externalId: extId,
      title,
      type: mapCategory(rawType),
      startTime,
      durationMin,
      avgHr,
      maxHr,
      calories,
      strainContribution: estimateWorkoutStrain(
        durationMin,
        avgHr,
        profile.maxHr,
        day.vitals.rhrBpm
      ),
      source: 'garmin',
    };

    day.workouts.push(workout);
    day.activeKcal += calories;
    day.sources = Array.from(new Set([...day.sources, 'garmin' as const]));
    day.intraday = buildIntradayCurve(
      day.vitals.rhrBpm,
      day.workouts,
      day.stressAvg,
      date.length + i
    );
    byDate.set(date, day);
    touchedDates.add(date);
    workoutsImported++;
  }

  return {
    days: recomputeAllDays(Array.from(byDate.values()), profile),
    daysImported: touchedDates.size,
    workoutsImported,
  };
}

function parseGarminJson(
  rawText: string,
  existingDays: DailyMetrics[],
  profile: BevelUserProfile
): GarminImportResult {
  const parsed = safeJsonParse<unknown>(rawText);
  const byDate = new Map(existingDays.map((d) => [d.date, { ...d }]));
  let daysImported = 0;
  let workoutsImported = 0;

  const list: unknown[] = Array.isArray(parsed)
    ? parsed
    : Array.isArray((parsed as Record<string, unknown>)?.days)
      ? ((parsed as Record<string, unknown>).days as unknown[])
      : [parsed];

  for (let i = 0; i < Math.min(list.length, 365); i++) {
    const item = list[i];
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;

    if (
      typeof obj.date === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(obj.date) &&
      obj.vitals &&
      obj.sleep
    ) {
      const incoming = obj as unknown as DailyMetrics;
      const cleanSources = Array.from(
        new Set([
          ...(incoming.sources || []).filter((s) => (s as string) !== 'demo'),
          'garmin' as const,
        ])
      );
      byDate.set(incoming.date, { ...incoming, sources: cleanSources });
      daysImported++;
      workoutsImported += Array.isArray(incoming.workouts) ? incoming.workouts.length : 0;
      continue;
    }

    const rawDate = String(obj.calendarDate || obj.date || '');
    const dateMatch = rawDate.match(/(\d{4}-\d{2}-\d{2})/);
    if (!dateMatch) continue;
    const date = dateMatch[1];

    const prev = byDate.get(date);
    const rhrBpm = Math.round(clampNum(obj.restingHeartRate ?? prev?.vitals.rhrBpm, 30, 140, 54));
    const hrvMs = Math.round(
      clampNum(obj.hrvMs ?? obj.lastNightAvg ?? prev?.vitals.hrvMs, 5, 250, 56)
    );
    const respRate =
      Math.round(
        clampNum(obj.avgWakingRespirationValue ?? prev?.vitals.respRate, 5, 45, 14.4) * 10
      ) / 10;
    const spo2Pct =
      Math.round(clampNum(obj.averageSpo2 ?? prev?.vitals.spo2Pct, 70, 100, 98.0) * 10) / 10;
    const sleepMin = Math.round(
      clampNum(
        Number(obj.sleepTimeSeconds || 0) > 0
          ? Number(obj.sleepTimeSeconds) / 60
          : prev?.sleep.totalSleepMin ?? 440,
        90,
        960,
        440
      )
    );
    const activeKcal = Math.round(
      clampNum(obj.activeKilocalories ?? prev?.activeKcal, 0, 12000, 350)
    );
    const steps = Math.round(clampNum(obj.totalSteps ?? prev?.steps, 0, 120000, 8000));
    const stressAvg = Math.round(
      clampNum(
        obj.averageStressLevel ?? obj.overallStressLevel ?? prev?.stressAvg,
        5,
        95,
        24
      )
    );

    const sleep = prev?.sleep ?? buildDefaultSleep(sleepMin, 91, date.length + i);
    const workouts = prev?.workouts ?? [];
    const intraday =
      prev?.intraday ?? buildIntradayCurve(rhrBpm, workouts, stressAvg, date.length + i);

    byDate.set(date, {
      date,
      vitals: { hrvMs, rhrBpm, respRate, spo2Pct, skinTempDeltaC: 0 },
      sleep,
      workouts,
      naps: prev?.naps ?? [],
      activeKcal,
      steps,
      intraday,
      recoveryScore: prev?.recoveryScore ?? 70,
      sleepScore: prev?.sleepScore ?? 78,
      strainScore: prev?.strainScore ?? 35,
      targetStrainMin: prev?.targetStrainMin ?? 45,
      targetStrainMax: prev?.targetStrainMax ?? 70,
      stressAvg,
      stressCurrent: prev?.stressCurrent ?? stressAvg,
      energyCurrent: prev?.energyCurrent ?? 68,
      energyPeak: prev?.energyPeak ?? 82,
      energyRecharged: prev?.energyRecharged ?? 45,
      energyDrained: prev?.energyDrained ?? 30,
      sources: Array.from(new Set([...(prev?.sources ?? []), 'garmin' as const])),
    });
    daysImported++;
  }

  if (daysImported === 0) {
    throw new Error('No se encontraron registros válidos de Garmin en el JSON.');
  }

  return {
    days: recomputeAllDays(Array.from(byDate.values()), profile),
    daysImported,
    workoutsImported,
  };
}

export async function importGarminExportFile(
  file: File,
  existingDays: DailyMetrics[],
  profile: BevelUserProfile
): Promise<GarminImportResult> {
  const lower = file.name.toLowerCase();
  const isCsv = lower.endsWith('.csv');
  const isJson = lower.endsWith('.json');
  if (!isCsv && !isJson) {
    throw new Error(
      'Extensión no permitida. Sube un archivo .csv o .json exportado de Garmin.'
    );
  }
  if (file.size > MAX_GARMIN_FILE_BYTES) {
    throw new Error('El archivo supera el límite seguro de 15 MB.');
  }

  const text = (await file.text()).trim();
  if (isCsv) {
    return parseGarminActivitiesCsv(text, existingDays, profile);
  }
  return parseGarminJson(text, existingDays, profile);
}
