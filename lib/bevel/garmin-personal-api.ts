import { buildIntradayCurve, buildSleepSegments } from './helpers';
import { estimateWorkoutStrain, recomputeAllDays } from './scoring';
import type {
  BevelUserProfile,
  DailyMetrics,
  SleepStages,
  WorkoutCategory,
  WorkoutLog,
} from './types';

const DEFAULT_GARMIN_BASE = 'https://personal.connectapi.garmin.com';
const CHINA_GARMIN_BASE = 'https://personal.connectapi.garmin.cn';

function clamp(n: unknown, min: number, max: number, fallback: number): number {
  const num = Number(n);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, num));
}

function isoDateOffset(daysAgo: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - daysAgo);
  return d.toISOString().slice(0, 10);
}

function buildDateRange(daysCount: number): string[] {
  const dates: string[] = [];
  for (let i = daysCount - 1; i >= 0; i--) {
    dates.push(isoDateOffset(i));
  }
  return dates;
}

function splitIntoChunks(dates: string[], chunkSize = 20): Array<{ from: string; to: string }> {
  const chunks: Array<{ from: string; to: string }> = [];
  for (let i = 0; i < dates.length; i += chunkSize) {
    const slice = dates.slice(i, i + chunkSize);
    chunks.push({ from: slice[0], to: slice[slice.length - 1] });
  }
  return chunks;
}

async function exchangeGarminApiKeyForBearer(baseUrl: string, apiKey: string): Promise<string> {
  const res = await fetch(
    `${baseUrl}/personalapitoken-service/personal-api/personal-api-key/token`,
    {
      method: 'POST',
      headers: {
        Authorization: `ApiKey ${apiKey}`,
        Accept: '*/*',
      },
    }
  );

  if (!res.ok) {
    throw new Error(`Garmin rechazó la Personal API Key (HTTP ${res.status}).`);
  }

  const text = await res.text();
  try {
    const parsed = JSON.parse(text);
    const token = parsed?.access_token || parsed?.token || parsed?.jwt;
    if (typeof token === 'string' && token.length > 10) return token;
  } catch {
    const clean = text.replace(/^"|"$/g, '').trim();
    if (clean.length > 10) return clean;
  }
  throw new Error('No se recibió un token válido desde Garmin Personal API.');
}

async function fetchGarminJson(url: string, bearer: string): Promise<any> {
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${bearer}`,
      Accept: 'application/json, */*',
    },
  });
  if (!res.ok) {
    throw new Error(`Garmin endpoint HTTP ${res.status}`);
  }
  return res.json();
}

function mapGarminActivityCategory(rawType: unknown): WorkoutCategory {
  const t = String(rawType || '').toLowerCase();
  if (t.includes('strength') || t.includes('weight')) return 'strength';
  if (t.includes('hiit') || t.includes('cardio_training') || t.includes('cross')) return 'hiit';
  if (t.includes('cycl') || t.includes('biking') || t.includes('bike')) return 'cycling';
  if (t.includes('walk') || t.includes('hik')) return 'walk';
  if (t.includes('yoga') || t.includes('pilates') || t.includes('breath')) return 'yoga';
  if (t.includes('run') || t.includes('swim') || t.includes('row') || t.includes('elliptical')) {
    return 'cardio';
  }
  return 'other';
}

function fmtHHmm(tsMs: number, fallback: string): string {
  if (!Number.isFinite(tsMs) || tsMs <= 0) return fallback;
  const d = new Date(tsMs);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function buildIntradayWithSeries(
  rhr: number,
  workouts: WorkoutLog[],
  stressSeries: Array<[number, number]>,
  batterySeries: Array<[number, number]>,
  avgStress: number,
  seed: number
) {
  const base = buildIntradayCurve(rhr, workouts, avgStress, seed);
  if (stressSeries.length === 0 && batterySeries.length === 0) return base;

  const stressBySlot = new Map<number, number[]>();
  for (const pair of stressSeries) {
    if (!Array.isArray(pair) || pair.length < 2) continue;
    const [ts, val] = pair;
    if (!Number.isFinite(ts) || !Number.isFinite(val) || val < 0) continue;
    const d = new Date(ts);
    const slot = Math.min(47, Math.max(0, d.getHours() * 2 + (d.getMinutes() >= 30 ? 1 : 0)));
    const arr = stressBySlot.get(slot) || [];
    arr.push(Math.min(100, val));
    stressBySlot.set(slot, arr);
  }

  const batteryBySlot = new Map<number, number[]>();
  for (const pair of batterySeries) {
    if (!Array.isArray(pair) || pair.length < 2) continue;
    const [ts, val] = pair;
    if (!Number.isFinite(ts) || !Number.isFinite(val) || val < 0) continue;
    const d = new Date(ts);
    const slot = Math.min(47, Math.max(0, d.getHours() * 2 + (d.getMinutes() >= 30 ? 1 : 0)));
    const arr = batteryBySlot.get(slot) || [];
    arr.push(Math.min(100, val));
    batteryBySlot.set(slot, arr);
  }

  return base.map((pt, idx) => {
    const sVals = stressBySlot.get(idx);
    const bVals = batteryBySlot.get(idx);
    return {
      ...pt,
      stress:
        sVals && sVals.length > 0
          ? Math.round(sVals.reduce((a, b) => a + b, 0) / sVals.length)
          : pt.stress,
      energy:
        bVals && bVals.length > 0
          ? Math.round(bVals.reduce((a, b) => a + b, 0) / bVals.length)
          : pt.energy,
    };
  });
}

export interface GarminPersonalApiResult {
  days: DailyMetrics[];
  syncedDays: number;
  endpointsSucceeded: number;
  endpointsFailed: number;
}

interface GarminDayAccumulator {
  hrvMs: number | null;
  rhrBpm: number | null;
  respRate: number | null;
  spo2Pct: number | null;
  skinTempDeltaC: number;
  activeKcal: number;
  steps: number;
  stressAvg: number;
  stressSeries: Array<[number, number]>;
  batterySeries: Array<[number, number]>;
  batteryCharged: number | null;
  batteryDrained: number | null;
  batteryPeak: number | null;
  batteryLatest: number | null;
  sleep: SleepStages | null;
  workouts: WorkoutLog[];
}

export async function fetchGarminPersonalApiDays(params: {
  apiKey: string;
  region?: 'global' | 'china';
  daysCount?: number;
  profile: BevelUserProfile;
}): Promise<GarminPersonalApiResult> {
  const cleanKey = params.apiKey.trim();
  if (!cleanKey) {
    throw new Error('Falta tu Garmin Personal API Key.');
  }

  const baseUrl = (params.region === 'china' ? CHINA_GARMIN_BASE : DEFAULT_GARMIN_BASE).replace(
    /\/+$/,
    ''
  );
  const safeDays = Math.max(7, Math.min(90, Math.round(Number(params.daysCount) || 60)));
  const dates = buildDateRange(safeDays);
  const chunks = splitIntoChunks(dates, 20);
  const maxHr = clamp(params.profile.maxHr, 130, 225, 189);

  const bearer = await exchangeGarminApiKeyForBearer(baseUrl, cleanKey);

  const byDate = new Map<string, GarminDayAccumulator>();
  for (const d of dates) {
    byDate.set(d, {
      hrvMs: null,
      rhrBpm: null,
      respRate: null,
      spo2Pct: null,
      skinTempDeltaC: 0,
      activeKcal: 0,
      steps: 0,
      stressAvg: 24,
      stressSeries: [],
      batterySeries: [],
      batteryCharged: null,
      batteryDrained: null,
      batteryPeak: null,
      batteryLatest: null,
      sleep: null,
      workouts: [],
    });
  }

  let endpointsSucceeded = 0;
  let endpointsFailed = 0;

  for (const chunk of chunks) {
    const calls = [
      fetchGarminJson(
        `${baseUrl}/usersummary-service/v2/dailysummaries?startDate=${chunk.from}&endDate=${chunk.to}`,
        bearer
      ),
      fetchGarminJson(`${baseUrl}/hrv-service/hrv/daily/${chunk.from}/${chunk.to}`, bearer),
      fetchGarminJson(
        `${baseUrl}/sleep-service/sleep/dailySleepSummariesByDate?startDate=${chunk.from}&endDate=${chunk.to}`,
        bearer
      ),
      fetchGarminJson(
        `${baseUrl}/usersummary-service/stats/stress/daily/${chunk.from}/${chunk.to}`,
        bearer
      ),
      fetchGarminJson(
        `${baseUrl}/wellness-service/wellness/bodyBattery/reports/daily?startDate=${chunk.from}&endDate=${chunk.to}`,
        bearer
      ),
    ];

    const [sumRes, hrvRes, sleepRes, stressRes, bbRes] = await Promise.allSettled(calls);

    for (const r of [sumRes, hrvRes, sleepRes, stressRes, bbRes]) {
      if (r.status === 'fulfilled') endpointsSucceeded++;
      else endpointsFailed++;
    }

    if (sumRes.status === 'fulfilled' && Array.isArray(sumRes.value)) {
      for (const row of sumRes.value) {
        const d = String(row?.calendarDate || '').slice(0, 10);
        const slot = byDate.get(d);
        if (!slot) continue;
        if (Number.isFinite(Number(row?.restingHeartRate))) {
          slot.rhrBpm = Math.round(clamp(row.restingHeartRate, 30, 140, 54));
        }
        if (Number.isFinite(Number(row?.activeKilocalories))) {
          slot.activeKcal = Math.round(clamp(row.activeKilocalories, 0, 12000, 0));
        }
        if (Number.isFinite(Number(row?.totalSteps))) {
          slot.steps = Math.round(clamp(row.totalSteps, 0, 120000, 0));
        }
        if (Number.isFinite(Number(row?.averageStressLevel)) && row.averageStressLevel > 0) {
          slot.stressAvg = Math.round(clamp(row.averageStressLevel, 1, 99, 25));
        }
        if (Number.isFinite(Number(row?.averageSpo2)) && row.averageSpo2 > 50) {
          slot.spo2Pct = Math.round(clamp(row.averageSpo2, 70, 100, 98) * 10) / 10;
        }
        if (
          Number.isFinite(Number(row?.avgWakingRespirationValue)) &&
          row.avgWakingRespirationValue > 5
        ) {
          slot.respRate = Math.round(clamp(row.avgWakingRespirationValue, 5, 45, 14.5) * 10) / 10;
        }
      }
    }

    if (hrvRes.status === 'fulfilled') {
      const hrvRows = Array.isArray(hrvRes.value)
        ? hrvRes.value
        : Array.isArray(hrvRes.value?.hrvSummaries)
          ? hrvRes.value.hrvSummaries
          : [];
      for (const row of hrvRows) {
        const d = String(row?.calendarDate || '').slice(0, 10);
        const slot = byDate.get(d);
        if (!slot) continue;
        const val = row?.lastNightAvg ?? row?.weeklyAvg;
        if (Number.isFinite(Number(val)) && Number(val) > 0) {
          slot.hrvMs = Math.round(clamp(val, 5, 250, 55));
        }
      }
    }

    if (sleepRes.status === 'fulfilled' && Array.isArray(sleepRes.value)) {
      for (const row of sleepRes.value) {
        const dto = row?.dailySleepDTO || row;
        const d = String(dto?.calendarDate || '').slice(0, 10);
        const slot = byDate.get(d);
        if (!slot) continue;
        const sleepSec = Number(dto?.sleepTimeSeconds || 0);
        if (sleepSec <= 1800) continue;
        const deepMin = Math.round(clamp(Number(dto?.deepSleepSeconds || 0) / 60, 0, 400, 75));
        const remMin = Math.round(clamp(Number(dto?.remSleepSeconds || 0) / 60, 0, 400, 95));
        const lightMin = Math.round(clamp(Number(dto?.lightSleepSeconds || 0) / 60, 0, 700, 240));
        const awakeMin = Math.round(clamp(Number(dto?.awakeSleepSeconds || 0) / 60, 0, 240, 20));
        const totalSleepMin = Math.max(
          60,
          deepMin + remMin + lightMin || Math.round(sleepSec / 60)
        );
        const timeInBedMin = totalSleepMin + awakeMin;
        const efficiencyPct = Math.round(
          clamp((totalSleepMin / Math.max(1, timeInBedMin)) * 100, 60, 99, 91)
        );
        if (
          Number.isFinite(Number(dto?.averageRespirationValue)) &&
          dto.averageRespirationValue > 5
        ) {
          slot.respRate = Math.round(clamp(dto.averageRespirationValue, 5, 45, 14.5) * 10) / 10;
        }
        if (Number.isFinite(Number(dto?.averageSpO2Value)) && dto.averageSpO2Value > 50) {
          slot.spo2Pct = Math.round(clamp(dto.averageSpO2Value, 70, 100, 98) * 10) / 10;
        }
        slot.sleep = {
          bedTime: fmtHHmm(Number(dto?.sleepStartTimestampLocal), '23:15'),
          wakeTime: fmtHHmm(Number(dto?.sleepEndTimestampLocal), '07:05'),
          timeInBedMin,
          totalSleepMin,
          awakeMin,
          remMin,
          coreMin: lightMin,
          deepMin,
          efficiencyPct,
          disturbances: clamp(dto?.awakeCount ?? 2, 0, 20, 2),
          segments: buildSleepSegments(
            totalSleepMin,
            awakeMin,
            remMin,
            lightMin,
            deepMin,
            d.length + totalSleepMin
          ),
        };
      }
    }

    if (stressRes.status === 'fulfilled' && Array.isArray(stressRes.value)) {
      for (const row of stressRes.value) {
        const d = String(row?.calendarDate || '').slice(0, 10);
        const slot = byDate.get(d);
        if (!slot) continue;
        if (Number.isFinite(Number(row?.overallStressLevel)) && row.overallStressLevel > 0) {
          slot.stressAvg = Math.round(clamp(row.overallStressLevel, 1, 99, 25));
        }
        if (Array.isArray(row?.stressValuesArray)) {
          slot.stressSeries = row.stressValuesArray;
        }
      }
    }

    if (bbRes.status === 'fulfilled' && Array.isArray(bbRes.value)) {
      for (const row of bbRes.value) {
        const d = String(row?.date || row?.calendarDate || '').slice(0, 10);
        const slot = byDate.get(d);
        if (!slot) continue;
        if (Number.isFinite(Number(row?.charged))) {
          slot.batteryCharged = Math.round(clamp(row.charged, 0, 100, 45));
        }
        if (Number.isFinite(Number(row?.drained))) {
          slot.batteryDrained = Math.round(clamp(row.drained, 0, 100, 35));
        }
        if (Array.isArray(row?.bodyBatteryValuesArray)) {
          slot.batterySeries = row.bodyBatteryValuesArray;
          const vals = row.bodyBatteryValuesArray
            .map((p: unknown) => (Array.isArray(p) ? Number(p[1]) : NaN))
            .filter((n: number) => Number.isFinite(n) && n >= 0);
          if (vals.length > 0) {
            slot.batteryPeak = Math.round(Math.max(...vals));
            slot.batteryLatest = Math.round(vals[vals.length - 1]);
          }
        }
      }
    }
  }

  try {
    const acts = await fetchGarminJson(
      `${baseUrl}/activitylist-service/activities/search/activities?start=0&limit=100&startDate=${dates[0]}&endDate=${dates[dates.length - 1]}`,
      bearer
    );
    endpointsSucceeded++;
    if (Array.isArray(acts)) {
      for (const act of acts) {
        const startLocal = String(act?.startTimeLocal || '');
        const d = startLocal.slice(0, 10);
        const slot = byDate.get(d);
        if (!slot) continue;
        const durationMin = Math.round(clamp(Number(act?.duration || 1800) / 60, 5, 600, 30));
        const avgHr = Math.round(clamp(act?.averageHR, 60, 220, 142));
        const maxHrAct = Math.round(clamp(act?.maxHR, avgHr, 230, avgHr + 18));
        const calories = Math.round(clamp(act?.calories, 10, 6000, durationMin * 8));
        const typeKey = act?.activityType?.typeKey || 'other';

        slot.workouts.push({
          id: `garmin-${act?.activityId || slot.workouts.length}`,
          externalId: `garmin-${act?.activityId || ''}`,
          title: String(act?.activityName || typeKey).slice(0, 80),
          type: mapGarminActivityCategory(typeKey),
          startTime: startLocal.slice(11, 16) || '18:00',
          durationMin,
          avgHr,
          maxHr: maxHrAct,
          calories,
          strainContribution: estimateWorkoutStrain(
            durationMin,
            avgHr,
            maxHr,
            slot.rhrBpm || 54
          ),
          source: 'garmin',
        });
      }
    }
  } catch {
    endpointsFailed++;
  }

  if (endpointsSucceeded === 0) {
    throw new Error(
      'Garmin Personal API no devolvió datos en ninguno de los endpoints. Comprueba tu Personal API Key o región.'
    );
  }

  const daysOut: DailyMetrics[] = [];
  for (const date of dates) {
    const s = byDate.get(date)!;
    const hasRealData =
      s.hrvMs !== null ||
      s.rhrBpm !== null ||
      s.sleep !== null ||
      s.workouts.length > 0 ||
      s.steps > 0 ||
      s.activeKcal > 0;

    if (!hasRealData) continue;

    const rhrBpm = s.rhrBpm ?? 54;
    const hrvMs = s.hrvMs ?? 56;
    const respRate = s.respRate ?? 14.4;
    const spo2Pct = s.spo2Pct ?? 98.0;
    const sleep = s.sleep ?? {
      bedTime: '23:15',
      wakeTime: '07:00',
      timeInBedMin: 460,
      totalSleepMin: 420,
      awakeMin: 40,
      remMin: 92,
      coreMin: 248,
      deepMin: 80,
      efficiencyPct: 91,
      disturbances: 2,
      segments: buildSleepSegments(420, 40, 92, 248, 80, date.length + 42),
    };

    const intraday = buildIntradayWithSeries(
      rhrBpm,
      s.workouts,
      s.stressSeries,
      s.batterySeries,
      s.stressAvg,
      date.length + rhrBpm
    );
    const stressCurrent = intraday[intraday.length - 1]?.stress ?? s.stressAvg;
    const energyCurrent = s.batteryLatest ?? intraday[intraday.length - 1]?.energy ?? 60;
    const energyPeak = s.batteryPeak ?? Math.max(...intraday.map((p) => p.energy));
    const energyRecharged = s.batteryCharged ?? 45;
    const energyDrained = s.batteryDrained ?? 35;

    daysOut.push({
      date,
      vitals: {
        hrvMs,
        rhrBpm,
        respRate,
        spo2Pct,
        skinTempDeltaC: s.skinTempDeltaC,
      },
      sleep,
      workouts: s.workouts,
      naps: [],
      activeKcal: s.activeKcal,
      steps: s.steps,
      intraday,
      recoveryScore: 70,
      sleepScore: 75,
      strainScore: 30,
      targetStrainMin: 45,
      targetStrainMax: 70,
      stressAvg: s.stressAvg,
      stressCurrent,
      energyCurrent,
      energyPeak,
      energyRecharged,
      energyDrained,
      sources: ['garmin'],
    });
  }

  const scoredDays = recomputeAllDays(daysOut, params.profile);
  return {
    days: scoredDays,
    syncedDays: scoredDays.length,
    endpointsSucceeded,
    endpointsFailed,
  };
}
