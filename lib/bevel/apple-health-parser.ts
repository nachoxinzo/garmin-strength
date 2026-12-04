import { buildDefaultSleep, buildIntradayCurve } from './helpers';
import { estimateWorkoutStrain, recomputeAllDays } from './scoring';
import type {
  BevelUserProfile,
  DailyMetrics,
  SleepStages,
  WorkoutCategory,
  WorkoutLog,
} from './types';
import { clampNum, safeJsonParse, sanitizeText } from './validation';

export const MAX_XML_BYTES = 50 * 1024 * 1024; // 50 MB
export const MAX_JSON_BYTES = 15 * 1024 * 1024; // 15 MB
const MAX_XML_RECORDS = 150_000;

export interface AppleHealthImportResult {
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

const ATTR_REGEXES = {
  type: /\btype="([^"]{0,120})"/,
  startDate: /\bstartDate="([^"]{0,64})"/,
  endDate: /\bendDate="([^"]{0,64})"/,
  value: /\bvalue="([^"]{0,64})"/,
  workoutActivityType: /\bworkoutActivityType="([^"]{0,100})"/,
  duration: /\bduration="([^"]{0,32})"/,
  totalEnergyBurned: /\btotalEnergyBurned="([^"]{0,32})"/,
} as const;

function getAttr(tag: string, attr: keyof typeof ATTR_REGEXES): string | null {
  const m = tag.match(ATTR_REGEXES[attr]);
  return m ? m[1] : null;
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

function extractDate(rawDate: string): string | null {
  const m = rawDate.match(/(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
}

function shiftIsoDate(isoDate: string, deltaDays: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const utc = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + deltaDays));
  const yy = utc.getUTCFullYear();
  const mm = String(utc.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(utc.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

/**
 * Agrupa segmentos nocturnos pre-medianoche (19:00-23:59) con los segmentos de la madrugada
 * siguiente asignándolos al día del despertar.
 */
function resolveSleepWakeDate(startDate: string, endDate: string): string | null {
  const ref = endDate || startDate;
  const m = ref.match(/(\d{4}-\d{2}-\d{2})(?:[T\s](\d{2}):\d{2})?/);
  if (!m) return null;
  const datePart = m[1];
  const hour = m[2] !== undefined ? Number(m[2]) : NaN;
  if (Number.isFinite(hour) && hour >= 19) {
    return shiftIsoDate(datePart, 1);
  }
  return datePart;
}

function extractTime(rawDate: string): string {
  const m = rawDate.match(/\d{4}-\d{2}-\d{2}[T\s](\d{2}:\d{2})/);
  return m ? m[1] : '08:00';
}

function mapWorkoutCategory(rawName: string): WorkoutCategory {
  const lower = rawName.toLowerCase();
  if (lower.includes('strength') || lower.includes('fuerza') || lower.includes('weight'))
    return 'strength';
  if (lower.includes('hiit') || lower.includes('interval') || lower.includes('cross'))
    return 'hiit';
  if (lower.includes('cycl') || lower.includes('bici') || lower.includes('ride'))
    return 'cycling';
  if (lower.includes('walk') || lower.includes('camin')) return 'walk';
  if (lower.includes('yoga') || lower.includes('pilates') || lower.includes('flex'))
    return 'yoga';
  if (
    lower.includes('run') ||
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
  profile: BevelUserProfile
): AppleHealthImportResult {
  const existingByDate = new Map(existingDays.map((d) => [d.date, d]));
  let hrvRecords = 0;
  let sleepNights = 0;
  let workoutsImported = 0;

  const sortedDates = Array.from(accMap.keys()).sort().slice(-30);

  for (const date of sortedDates) {
    const acc = accMap.get(date)!;
    hrvRecords += acc.hrvs.length;
    if (acc.sleepTotalMin > 60) sleepNights += 1;
    workoutsImported += acc.workouts.length;

    const prev = existingByDate.get(date);
    const rhrBpm = Math.round(clampNum(avg(acc.rhrs, prev?.vitals.rhrBpm ?? 53), 30, 140, 53));
    const hrvMs = Math.round(clampNum(avg(acc.hrvs, prev?.vitals.hrvMs ?? 58), 5, 250, 58));
    const respRate =
      Math.round(clampNum(avg(acc.resps, prev?.vitals.respRate ?? 14.4), 5, 45, 14.4) * 10) / 10;
    const rawSpo2 = avg(acc.spo2s, prev?.vitals.spo2Pct ?? 98.0);
    const normalizedSpo2 = rawSpo2 <= 1 ? rawSpo2 * 100 : rawSpo2;
    const spo2Pct = Math.round(clampNum(normalizedSpo2, 70, 100, 98.0) * 10) / 10;
    const skinTempDeltaC =
      Math.round(clampNum(avg(acc.temps, prev?.vitals.skinTempDeltaC ?? 0), -3, 3, 0) * 100) /
      100;

    let sleep: SleepStages;
    if (acc.sleepTotalMin >= 90) {
      const totalSleepMin = Math.round(clampNum(acc.sleepTotalMin, 90, 960, 450));
      const deepMin =
        acc.sleepDeepMin > 0
          ? Math.round(clampNum(acc.sleepDeepMin, 0, totalSleepMin, totalSleepMin * 0.19))
          : Math.round(totalSleepMin * 0.19);
      const remMin =
        acc.sleepRemMin > 0
          ? Math.round(clampNum(acc.sleepRemMin, 0, totalSleepMin, totalSleepMin * 0.23))
          : Math.round(totalSleepMin * 0.23);
      const coreMin =
        acc.sleepCoreMin > 0
          ? Math.round(clampNum(acc.sleepCoreMin, 0, totalSleepMin, totalSleepMin * 0.5))
          : Math.max(40, totalSleepMin - deepMin - remMin);
      const awakeMin =
        acc.sleepAwakeMin > 0 ? Math.round(clampNum(acc.sleepAwakeMin, 0, 240, 22)) : 22;
      const timeInBedMin =
        acc.inBedMin > totalSleepMin
          ? Math.round(clampNum(acc.inBedMin, totalSleepMin, 1200, totalSleepMin + awakeMin))
          : totalSleepMin + awakeMin;
      const efficiencyPct = Math.min(
        99,
        Math.max(65, Math.round((totalSleepMin / Math.max(1, timeInBedMin)) * 100))
      );
      const base = buildDefaultSleep(totalSleepMin, efficiencyPct, date.charCodeAt(date.length - 1));
      sleep = {
        ...base,
        timeInBedMin,
        totalSleepMin,
        awakeMin,
        deepMin,
        remMin,
        coreMin,
        efficiencyPct,
      };
    } else if (prev) {
      sleep = prev.sleep;
    } else {
      sleep = buildDefaultSleep(450, 91, date.charCodeAt(date.length - 1));
    }

    const preservedIronSync = (prev?.workouts ?? []).filter((w) => w.source === 'ironsync');
    const workouts =
      acc.workouts.length > 0
        ? [...acc.workouts.slice(0, 12), ...preservedIronSync]
        : prev?.workouts ?? [];
    const activeKcal =
      acc.activeKcal > 0
        ? Math.round(clampNum(acc.activeKcal, 0, 12000, 420))
        : prev?.activeKcal ?? 420;
    const steps =
      acc.steps > 0 ? Math.round(clampNum(acc.steps, 0, 120000, 8200)) : prev?.steps ?? 8200;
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

function parseHealthAutoExportJson(
  rawText: string,
  existingDays: DailyMetrics[],
  profile: BevelUserProfile
): AppleHealthImportResult {
  const parsed = safeJsonParse<Record<string, unknown>>(rawText);
  const dataObj = (parsed?.data as Record<string, unknown> | undefined) ?? parsed;
  const metrics = Array.isArray(dataObj?.metrics) ? dataObj.metrics : [];
  const workouts = Array.isArray(dataObj?.workouts) ? dataObj.workouts : [];
  const accMap = new Map<string, DayAccumulator>();

  for (const metric of metrics.slice(0, 64)) {
    if (!metric || typeof metric !== 'object') continue;
    const mObj = metric as Record<string, unknown>;
    const name = sanitizeText(mObj.name, 80).toLowerCase();
    const rows = Array.isArray(mObj.data) ? mObj.data.slice(0, 10000) : [];

    for (const row of rows) {
      if (!row || typeof row !== 'object') continue;
      const rObj = row as Record<string, unknown>;
      const date = extractDate(String(rObj.date || ''));
      if (!date) continue;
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
      } else if (name.includes('resting_heart_rate')) {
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

  for (let i = 0; i < Math.min(workouts.length, 500); i++) {
    const w = workouts[i];
    if (!w || typeof w !== 'object') continue;
    const wObj = w as Record<string, unknown>;
    const startRaw = String(wObj.start || wObj.startDate || '');
    const date = extractDate(startRaw);
    if (!date) continue;
    const acc = getAcc(accMap, date);
    const durSec = clampNum(wObj.duration, 60, 43200, 1800);
    const durationMin = Math.max(5, Math.round(durSec > 300 ? durSec / 60 : durSec));
    const hrObj = (wObj.heartRateData as Record<string, unknown> | undefined) ?? {};
    const avgHr = Math.round(clampNum(hrObj.avg ?? wObj.avgHeartRate, 60, 220, 142));
    const maxHr = Math.round(clampNum(hrObj.max ?? wObj.maxHeartRate, avgHr, 230, avgHr + 20));
    const energyObj = (wObj.activeEnergyBurned as Record<string, unknown> | undefined) ?? {};
    const calories = Math.round(clampNum(energyObj.qty ?? wObj.calories, 10, 6000, durationMin * 8));
    const title = sanitizeText(wObj.name || 'Entrenamiento Apple Health', 80) || 'Entrenamiento';

    acc.workouts.push({
      id: `ah-w-${date}-${i}`,
      title,
      type: mapWorkoutCategory(title),
      startTime: extractTime(startRaw),
      durationMin,
      avgHr,
      maxHr,
      calories,
      strainContribution: estimateWorkoutStrain(durationMin, avgHr, profile.maxHr, 53),
      source: 'apple_health',
    });
  }

  return finalizeAccumulators(accMap, existingDays, profile);
}

function parseAppleHealthXml(
  rawXml: string,
  existingDays: DailyMetrics[],
  profile: BevelUserProfile
): AppleHealthImportResult {
  if (rawXml.includes('<!ENTITY')) {
    throw new Error('Archivo XML rechazado por contener declaraciones de entidades no permitidas.');
  }

  const accMap = new Map<string, DayAccumulator>();
  const recordRe = /<Record\s+([^>]{1,1000}?)\/?>/g;
  let match: RegExpExecArray | null;
  let recordsScanned = 0;

  while ((match = recordRe.exec(rawXml)) !== null && recordsScanned < MAX_XML_RECORDS) {
    recordsScanned++;
    const attrs = match[1];
    const type = getAttr(attrs, 'type') || '';
    const startDate = getAttr(attrs, 'startDate') || '';
    const endDate = getAttr(attrs, 'endDate') || '';
    const valueRaw = getAttr(attrs, 'value') || '';
    const date = extractDate(startDate);
    if (!date) continue;

    if (type.includes('SleepAnalysis')) {
      const sMs = Date.parse(startDate);
      const eMs = Date.parse(endDate);
      if (Number.isFinite(sMs) && Number.isFinite(eMs) && eMs > sMs) {
        const mins = clampNum((eMs - sMs) / 60000, 0, 960, 0);
        const sleepDate = resolveSleepWakeDate(startDate, endDate) || date;
        const acc = getAcc(accMap, sleepDate);
        if (valueRaw.includes('InBed')) {
          acc.inBedMin += mins;
        } else if (valueRaw.includes('Awake')) {
          acc.sleepAwakeMin += mins;
        } else if (valueRaw.includes('AsleepDeep')) {
          acc.sleepDeepMin += mins;
          acc.sleepTotalMin += mins;
        } else if (valueRaw.includes('AsleepREM')) {
          acc.sleepRemMin += mins;
          acc.sleepTotalMin += mins;
        } else if (valueRaw.includes('AsleepCore') || valueRaw.includes('Asleep')) {
          acc.sleepCoreMin += mins;
          acc.sleepTotalMin += mins;
        }
      }
      continue;
    }

    const num = Number(valueRaw);
    if (!Number.isFinite(num)) continue;
    const acc = getAcc(accMap, date);

    if (type.includes('HeartRateVariabilitySDNN')) {
      if (num >= 5 && num <= 250) acc.hrvs.push(num);
    } else if (type.includes('RestingHeartRate')) {
      if (num >= 30 && num <= 140) acc.rhrs.push(num);
    } else if (type.includes('RespiratoryRate')) {
      if (num >= 5 && num <= 45) acc.resps.push(num);
    } else if (type.includes('OxygenSaturation')) {
      acc.spo2s.push(num <= 1.1 ? num * 100 : num);
    } else if (type.includes('AppleSleepingWristTemperature')) {
      acc.temps.push(num > 25 ? num - 36.6 : num);
    } else if (type.includes('ActiveEnergyBurned')) {
      if (num >= 0 && num <= 12000) acc.activeKcal += num;
    } else if (type.includes('StepCount')) {
      if (num >= 0 && num <= 120000) acc.steps += num;
    }
  }

  const workoutRe = /<Workout\s+([^>]{1,1000}?)>/g;
  let wIdx = 0;
  while ((match = workoutRe.exec(rawXml)) !== null && wIdx < 500) {
    const attrs = match[1];
    const startDate = getAttr(attrs, 'startDate') || '';
    const date = extractDate(startDate);
    if (!date) continue;
    const rawType = (getAttr(attrs, 'workoutActivityType') || 'Workout').replace(
      'HKWorkoutActivityType',
      ''
    );
    const activityType = sanitizeText(rawType, 60) || 'Entrenamiento';
    const durationMin = Math.round(clampNum(getAttr(attrs, 'duration'), 5, 720, 30));
    const calories = Math.round(
      clampNum(getAttr(attrs, 'totalEnergyBurned'), 10, 6000, durationMin * 8)
    );
    const acc = getAcc(accMap, date);
    acc.workouts.push({
      id: `ah-xml-w-${date}-${wIdx++}`,
      title: activityType,
      type: mapWorkoutCategory(activityType),
      startTime: extractTime(startDate),
      durationMin,
      avgHr: 144,
      maxHr: 168,
      calories,
      strainContribution: estimateWorkoutStrain(durationMin, 144, profile.maxHr, 53),
      source: 'apple_health',
    });
  }

  return finalizeAccumulators(accMap, existingDays, profile);
}

export async function importAppleHealthFile(
  file: File,
  existingDays: DailyMetrics[],
  profile: BevelUserProfile
): Promise<AppleHealthImportResult> {
  const lowerName = file.name.toLowerCase();
  const isJsonExt = lowerName.endsWith('.json');
  const isXmlExt = lowerName.endsWith('.xml');

  if (!isJsonExt && !isXmlExt) {
    throw new Error('Extensión no permitida. Solo se aceptan archivos .xml o .json.');
  }

  const maxBytes = isJsonExt ? MAX_JSON_BYTES : MAX_XML_BYTES;
  if (file.size > maxBytes) {
    const maxMb = Math.round(maxBytes / (1024 * 1024));
    throw new Error(`El archivo supera el límite seguro de ${maxMb} MB.`);
  }

  const text = await file.text();
  const trimmed = text.trim();

  if (isJsonExt || trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return parseHealthAutoExportJson(trimmed, existingDays, profile);
  }
  if (trimmed.includes('<HealthData') || trimmed.includes('<Record')) {
    return parseAppleHealthXml(trimmed, existingDays, profile);
  }
  throw new Error(
    'Formato no reconocido. Sube un export.xml de Apple Health o un JSON de Health Auto Export.'
  );
}
