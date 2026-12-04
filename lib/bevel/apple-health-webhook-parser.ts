import { buildDefaultSleep, buildIntradayCurve, formatDateISO } from './helpers';
import { estimateWorkoutStrain, recomputeAllDays } from './scoring';
import type {
  BevelUserProfile,
  DailyMetrics,
  SleepStages,
  WorkoutCategory,
  WorkoutLog,
} from './types';
import { clampNum, sanitizeText } from './validation';

export interface AppleWebhookImportResult {
  days: DailyMetrics[];
  daysImported: number;
  hrvRecords: number;
  sleepNights: number;
  workoutsImported: number;
}

interface DayAccumulator {
  hrvs: number[];
  rhrs: number[];
  resps: number[];
  spo2s: number[];
  temps: number[];
  activeKcal: number;
  steps: number;
  sleepDeepMin: number;
  sleepRemMin: number;
  sleepCoreMin: number;
  sleepAwakeMin: number;
  sleepTotalMin: number;
  inBedMin: number;
  workouts: WorkoutLog[];
}

function getAcc(map: Map<string, DayAccumulator>, date: string): DayAccumulator {
  let acc = map.get(date);
  if (!acc) {
    acc = {
      hrvs: [],
      rhrs: [],
      resps: [],
      spo2s: [],
      temps: [],
      activeKcal: 0,
      steps: 0,
      sleepDeepMin: 0,
      sleepRemMin: 0,
      sleepCoreMin: 0,
      sleepAwakeMin: 0,
      sleepTotalMin: 0,
      inBedMin: 0,
      workouts: [],
    };
    map.set(date, acc);
  }
  return acc;
}

function extractDate(raw: unknown): string | null {
  const m = String(raw || '').match(/(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
}

function extractTime(raw: unknown): string {
  const m = String(raw || '').match(/\d{4}-\d{2}-\d{2}[T\s](\d{2}:\d{2})/);
  return m ? m[1] : '08:00';
}

function mapWorkoutCategory(rawName: string): WorkoutCategory {
  const lower = rawName.toLowerCase();
  if (lower.includes('strength') || lower.includes('fuerza') || lower.includes('weight')) {
    return 'strength';
  }
  if (lower.includes('hiit') || lower.includes('interval') || lower.includes('cross')) {
    return 'hiit';
  }
  if (lower.includes('cycl') || lower.includes('bici') || lower.includes('ride')) {
    return 'cycling';
  }
  if (lower.includes('walk') || lower.includes('camin')) return 'walk';
  if (lower.includes('yoga') || lower.includes('pilates') || lower.includes('flex')) {
    return 'yoga';
  }
  if (
    lower.includes('run') ||
    lower.includes('corr') ||
    lower.includes('swim') ||
    lower.includes('cardio') ||
    lower.includes('row')
  ) {
    return 'cardio';
  }
  return 'other';
}

function avg(arr: number[], fallback: number): number {
  if (arr.length === 0) return fallback;
  return arr.reduce((s, n) => s + n, 0) / arr.length;
}

function finalizeAccumulators(
  accMap: Map<string, DayAccumulator>,
  existingDays: DailyMetrics[],
  profile: BevelUserProfile,
): AppleWebhookImportResult {
  const existingByDate = new Map(existingDays.map((d) => [d.date, d]));
  const sortedDates = Array.from(accMap.keys()).sort();

  let hrvRecords = 0;
  let sleepNights = 0;
  let workoutsImported = 0;

  for (const date of sortedDates) {
    const acc = accMap.get(date)!;
    const prev = existingByDate.get(date);

    hrvRecords += acc.hrvs.length;
    workoutsImported += acc.workouts.length;

    const hrvMs = Math.round(avg(acc.hrvs, prev?.vitals.hrvMs ?? 60) * 10) / 10;
    const rhrBpm = Math.round(avg(acc.rhrs, prev?.vitals.rhrBpm ?? 54));
    const respRate = Math.round(avg(acc.resps, prev?.vitals.respRate ?? 14.5) * 10) / 10;
    const spo2Pct = Math.round(avg(acc.spo2s, prev?.vitals.spo2Pct ?? 98) * 10) / 10;
    const skinTempDeltaC =
      Math.round(avg(acc.temps, prev?.vitals.skinTempDeltaC ?? 0) * 100) / 100;

    let sleep: SleepStages =
      prev?.sleep ?? buildDefaultSleep(profile.sleepGoalMin, 90, date.length + 11);

    const totalSleepMin =
      acc.sleepTotalMin > 0
        ? Math.round(clampNum(acc.sleepTotalMin, 60, 840, profile.sleepGoalMin))
        : Math.round(
            clampNum(acc.sleepDeepMin + acc.sleepRemMin + acc.sleepCoreMin, 0, 840, 0),
          );

    if (totalSleepMin >= 60) {
      sleepNights++;
      const deepMin =
        acc.sleepDeepMin > 0
          ? Math.round(acc.sleepDeepMin)
          : Math.round(totalSleepMin * 0.2);
      const remMin =
        acc.sleepRemMin > 0
          ? Math.round(acc.sleepRemMin)
          : Math.round(totalSleepMin * 0.22);
      const coreMin =
        acc.sleepCoreMin > 0
          ? Math.round(acc.sleepCoreMin)
          : Math.max(20, totalSleepMin - deepMin - remMin);
      const awakeMin = Math.max(6, Math.round(acc.sleepAwakeMin || totalSleepMin * 0.06));
      const inBed = Math.max(totalSleepMin + awakeMin, Math.round(acc.inBedMin || 0));
      const eff = clampNum((totalSleepMin / Math.max(1, inBed)) * 100, 55, 99, 90);
      sleep = {
        ...buildDefaultSleep(totalSleepMin, eff, date.charCodeAt(date.length - 1)),
        totalSleepMin,
        timeInBedMin: inBed,
        awakeMin,
        deepMin,
        remMin,
        coreMin,
        efficiencyPct: Math.round(eff),
      };
    }

    const baseWorkouts = (prev?.workouts ?? []).filter((w) => w.source !== 'apple_health');
    const workouts = [...baseWorkouts, ...acc.workouts];
    const activeKcal = Math.max(
      prev?.activeKcal ?? 0,
      Math.round(acc.activeKcal || workouts.reduce((s, w) => s + w.calories, 0)),
    );
    const steps = Math.max(prev?.steps ?? 0, Math.round(acc.steps));
    const intraday =
      prev?.intraday ?? buildIntradayCurve(rhrBpm, workouts, 23, date.length + rhrBpm);
    const sources = Array.from(new Set([...(prev?.sources ?? []), 'apple_health' as const]));

    existingByDate.set(date, {
      date,
      vitals: { hrvMs, rhrBpm, respRate, spo2Pct, skinTempDeltaC },
      sleep,
      workouts,
      naps: prev?.naps ?? [],
      activeKcal,
      steps,
      intraday,
      recoveryScore: prev?.recoveryScore ?? 72,
      sleepScore: prev?.sleepScore ?? 80,
      strainScore: prev?.strainScore ?? 45,
      targetStrainMin: prev?.targetStrainMin ?? 48,
      targetStrainMax: prev?.targetStrainMax ?? 70,
      stressAvg: prev?.stressAvg ?? 24,
      stressCurrent: prev?.stressCurrent ?? 22,
      energyCurrent: prev?.energyCurrent ?? 70,
      energyPeak: prev?.energyPeak ?? 82,
      energyRecharged: prev?.energyRecharged ?? 44,
      energyDrained: prev?.energyDrained ?? 26,
      sources,
    });
  }

  const merged = recomputeAllDays(Array.from(existingByDate.values()), profile);
  return {
    days: merged,
    daysImported: sortedDates.length,
    hrvRecords,
    sleepNights,
    workoutsImported,
  };
}

function addWorkoutToAcc(
  acc: DayAccumulator,
  date: string,
  idx: number,
  wObj: Record<string, unknown>,
  profile: BevelUserProfile,
) {
  const durRaw = Number(wObj.durationMinutes ?? wObj.durationMin ?? wObj.duration ?? 30);
  const durationMin = Math.max(
    5,
    Math.round(durRaw > 300 ? clampNum(durRaw / 60, 5, 720, 30) : clampNum(durRaw, 5, 720, 30)),
  );
  const hrObj = (wObj.heartRateData as Record<string, unknown> | undefined) ?? {};
  const avgHr = Math.round(
    clampNum(hrObj.avg ?? wObj.avgHeartRate ?? wObj.avgHr, 60, 220, 142),
  );
  const maxHr = Math.round(
    clampNum(hrObj.max ?? wObj.maxHeartRate ?? wObj.maxHr, avgHr, 230, avgHr + 20),
  );
  const energyObj = (wObj.activeEnergyBurned as Record<string, unknown> | undefined) ?? {};
  const calories = Math.round(
    clampNum(energyObj.qty ?? wObj.calories ?? wObj.kcal, 10, 6000, durationMin * 8),
  );
  const title =
    sanitizeText(wObj.name || wObj.title || 'Entrenamiento Apple Health', 80) ||
    'Entrenamiento Apple Health';

  acc.workouts.push({
    id: `ah-wh-${date}-${idx}`,
    title,
    type: mapWorkoutCategory(title),
    startTime: extractTime(wObj.start ?? wObj.startDate ?? wObj.date),
    durationMin,
    avgHr,
    maxHr,
    calories,
    strainContribution: estimateWorkoutStrain(durationMin, avgHr, profile.maxHr, 53),
    source: 'apple_health',
  });
}

/**
 * Parsea tanto payloads nativos de **Health Auto Export** (`{ data: { metrics, workouts } }`)
 * como JSON sencillos generados por la app **Atajos (Shortcuts)** de iOS.
 */
export function parseAppleHealthWebhookPayload(
  payload: unknown,
  existingDays: DailyMetrics[],
  profile: BevelUserProfile,
): AppleWebhookImportResult {
  if (!payload || (typeof payload !== 'object' && !Array.isArray(payload))) {
    throw new Error('Payload JSON inválido para Apple Health.');
  }

  const accMap = new Map<string, DayAccumulator>();
  const rootObj = !Array.isArray(payload) ? (payload as Record<string, unknown>) : null;
  const dataObj =
    rootObj && rootObj.data && typeof rootObj.data === 'object'
      ? (rootObj.data as Record<string, unknown>)
      : rootObj;

  // Formato A: Health Auto Export (`metrics` + `workouts`)
  if (dataObj && Array.isArray(dataObj.metrics)) {
    const metrics = dataObj.metrics;
    const workouts = Array.isArray(dataObj.workouts) ? dataObj.workouts : [];

    for (const metric of metrics.slice(0, 64)) {
      if (!metric || typeof metric !== 'object') continue;
      const mObj = metric as Record<string, unknown>;
      const name = sanitizeText(mObj.name, 80).toLowerCase();
      const rows = Array.isArray(mObj.data) ? mObj.data.slice(0, 1000) : [];

      for (const row of rows) {
        if (!row || typeof row !== 'object') continue;
        const rObj = row as Record<string, unknown>;
        const date = extractDate(rObj.date) ?? formatDateISO(new Date());
        const acc = getAcc(accMap, date);

        if (name.includes('sleep')) {
          const unitMul = String(mObj.units || 'hr').toLowerCase().includes('min') ? 1 : 60;
          const asleep = clampNum(rObj.asleep ?? rObj.totalSleep, 0, 24, 0) * unitMul;
          const deep = clampNum(rObj.deep, 0, 24, 0) * unitMul;
          const rem = clampNum(rObj.rem, 0, 24, 0) * unitMul;
          const core = clampNum(rObj.core, 0, 24, 0) * unitMul;
          const awake = clampNum(rObj.awake, 0, 24, 0) * unitMul;
          const inBed = clampNum(rObj.inBed, 0, 24, 0) * unitMul;
          if (asleep > 0) acc.sleepTotalMin += asleep;
          if (deep > 0) acc.sleepDeepMin += deep;
          if (rem > 0) acc.sleepRemMin += rem;
          if (core > 0) acc.sleepCoreMin += core;
          if (awake > 0) acc.sleepAwakeMin += awake;
          if (inBed > 0) acc.inBedMin += inBed;
          continue;
        }

        const qty = Number(rObj.qty ?? rObj.Avg ?? rObj.value);
        if (!Number.isFinite(qty)) continue;

        if (name.includes('heart_rate_variability') || name.includes('hrv')) {
          if (qty >= 5 && qty <= 250) acc.hrvs.push(qty);
        } else if (name.includes('resting_heart_rate') || name === 'rhr') {
          if (qty >= 30 && qty <= 140) acc.rhrs.push(qty);
        } else if (name.includes('respiratory_rate')) {
          if (qty >= 5 && qty <= 45) acc.resps.push(qty);
        } else if (name.includes('blood_oxygen') || name.includes('spo2')) {
          acc.spo2s.push(qty <= 1.1 ? qty * 100 : qty);
        } else if (name.includes('sleeping_wrist_temperature') || name.includes('temperature')) {
          acc.temps.push(qty > 25 ? qty - 36.6 : qty);
        } else if (name.includes('active_energy')) {
          if (qty >= 0 && qty <= 12000) acc.activeKcal += qty;
        } else if (name.includes('step_count') || name === 'steps') {
          if (qty >= 0 && qty <= 120000) acc.steps += qty;
        }
      }
    }

    for (let i = 0; i < Math.min(workouts.length, 200); i++) {
      const w = workouts[i];
      if (!w || typeof w !== 'object') continue;
      const wObj = w as Record<string, unknown>;
      const date = extractDate(wObj.start ?? wObj.startDate ?? wObj.date) ?? formatDateISO(new Date());
      addWorkoutToAcc(accMap.get(date) ?? getAcc(accMap, date), date, i, wObj, profile);
    }

    return finalizeAccumulators(accMap, existingDays, profile);
  }

  // Formato B: JSON sencillo de Atajos de iOS (objeto diario o lista en `days`)
  const entries: Record<string, unknown>[] = Array.isArray(payload)
    ? payload.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
    : rootObj && Array.isArray(rootObj.days)
      ? rootObj.days.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
      : rootObj
        ? [rootObj]
        : [];

  for (const item of entries.slice(0, 60)) {
    const date = extractDate(item.date) ?? formatDateISO(new Date());
    const acc = getAcc(accMap, date);

    const hrvVal = Number(item.hrv ?? item.hrvMs);
    if (Number.isFinite(hrvVal) && hrvVal >= 5 && hrvVal <= 250) acc.hrvs.push(hrvVal);

    const rhrVal = Number(item.rhr ?? item.rhrBpm ?? item.restingHeartRate);
    if (Number.isFinite(rhrVal) && rhrVal >= 30 && rhrVal <= 140) acc.rhrs.push(rhrVal);

    const respVal = Number(item.respRate ?? item.respiratoryRate);
    if (Number.isFinite(respVal) && respVal >= 5 && respVal <= 45) acc.resps.push(respVal);

    const spo2Val = Number(item.spo2 ?? item.spo2Pct ?? item.bloodOxygen);
    if (Number.isFinite(spo2Val) && spo2Val > 0) {
      acc.spo2s.push(spo2Val <= 1.1 ? spo2Val * 100 : spo2Val);
    }

    const tempVal = Number(item.tempDelta ?? item.skinTempDeltaC ?? item.temperature);
    if (Number.isFinite(tempVal)) acc.temps.push(tempVal > 25 ? tempVal - 36.6 : tempVal);

    const sleepHoursVal = Number(item.sleepHours);
    const sleepMinVal = Number(item.sleepMinutes ?? item.sleepMin);
    if (Number.isFinite(sleepMinVal) && sleepMinVal >= 30) {
      acc.sleepTotalMin += sleepMinVal;
    } else if (Number.isFinite(sleepHoursVal) && sleepHoursVal >= 0.5) {
      acc.sleepTotalMin += sleepHoursVal * 60;
    }

    const deepH = Number(item.deepHours);
    const remH = Number(item.remHours);
    const coreH = Number(item.coreHours);
    const awakeH = Number(item.awakeHours);
    if (Number.isFinite(deepH) && deepH > 0) acc.sleepDeepMin += deepH * 60;
    if (Number.isFinite(remH) && remH > 0) acc.sleepRemMin += remH * 60;
    if (Number.isFinite(coreH) && coreH > 0) acc.sleepCoreMin += coreH * 60;
    if (Number.isFinite(awakeH) && awakeH > 0) acc.sleepAwakeMin += awakeH * 60;

    const stepsVal = Number(item.steps);
    if (Number.isFinite(stepsVal) && stepsVal >= 0) acc.steps = Math.max(acc.steps, stepsVal);

    const kcalVal = Number(item.activeKcal ?? item.calories);
    if (Number.isFinite(kcalVal) && kcalVal >= 0) acc.activeKcal += kcalVal;

    const workoutsArr = Array.isArray(item.workouts) ? item.workouts : [];
    for (let i = 0; i < Math.min(workoutsArr.length, 50); i++) {
      const w = workoutsArr[i];
      if (w && typeof w === 'object') {
        addWorkoutToAcc(acc, date, i, w as Record<string, unknown>, profile);
      }
    }
  }

  return finalizeAccumulators(accMap, existingDays, profile);
}
