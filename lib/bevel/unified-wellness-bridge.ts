import {
  loadGarminWellnessSnapshot,
  saveGarminWellnessSnapshot,
} from '@/lib/garmin-wellness-client';

const GARMIN_RAW_BACKUP_KEY = 'ironsync_garmin_raw_wellness_backup_v1';

export function savePureGarminBackup(snapshot: GarminWellnessSnapshot): void {
  if (typeof window === 'undefined') return;
  try {
    const clean: GarminWellnessSnapshot = {
      ...snapshot,
      recentActivities: (snapshot.recentActivities || []).filter((a) => a.activityId >= 0),
    };
    localStorage.setItem(GARMIN_RAW_BACKUP_KEY, JSON.stringify(clean));
  } catch {
    // ignore storage errors
  }
}

export function loadPureGarminBackup(): GarminWellnessSnapshot | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(GARMIN_RAW_BACKUP_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as GarminWellnessSnapshot;
    return parsed && typeof parsed.readinessIndex === 'number' ? parsed : null;
  } catch {
    return null;
  }
}

export function restorePureGarminWellnessSnapshot(): void {
  if (typeof window === 'undefined') return;
  try {
    const backup = loadPureGarminBackup();
    if (backup) {
      saveGarminWellnessSnapshot(backup);
      return;
    }
    const current = loadGarminWellnessSnapshot();
    if (!current) return;
    const cleanedActivities = (current.recentActivities || []).filter((a) => a.activityId >= 0);
    const removedAppleDates = new Set(
      (current.recentActivities || [])
        .filter((a) => a.activityId < 0)
        .map((a) => a.startTimeLocal.slice(0, 10)),
    );
    const cleaned = {
      ...current,
      syncedAt:
        removedAppleDates.size > 0 && cleanedActivities[0]?.startTimeLocal
          ? cleanedActivities[0].startTimeLocal.replace(' ', 'T')
          : current.syncedAt,
      recovery:
        removedAppleDates.size > 0
          ? {}
          : current.recovery,
      recentActivities: cleanedActivities,
      sleep:
        current.sleep &&
        removedAppleDates.has(current.sleep.date) &&
        !cleanedActivities.some((a) => a.startTimeLocal.slice(0, 10) === current.sleep?.date)
          ? null
          : current.sleep,
    };
    saveGarminWellnessSnapshot(cleaned);
  } catch {
    // ignore storage errors
  }
}
import type {
  GarminActivitySummary,
  GarminRecoverySummary,
  GarminSleepSummary,
  GarminWellnessSnapshot,
  SportCategory,
} from '@/lib/types';
import {
  buildDefaultSleep,
  buildIntradayCurve,
  buildSleepSegments,
  DEFAULT_BEVEL_PROFILE,
} from './helpers';
import { estimateWorkoutStrain, recomputeAllDays } from './scoring';
import type {
  BevelUserProfile,
  DailyMetrics,
  WorkoutCategory,
  WorkoutLog,
} from './types';

function mapSportToWorkoutCategory(sport: SportCategory, typeKey?: string): WorkoutCategory {
  const k = (typeKey || '').toLowerCase();
  if (sport === 'Fuerza' || k.includes('strength')) return 'strength';
  if (sport === 'Ciclismo' || k.includes('cycl')) return 'cycling';
  if (sport === 'Running' || sport === 'Natación' || k.includes('run') || k.includes('swim')) {
    return 'cardio';
  }
  if (k.includes('walk') || k.includes('hik')) return 'walk';
  if (k.includes('hiit')) return 'hiit';
  if (k.includes('yoga') || k.includes('pilates')) return 'yoga';
  return 'other';
}

function mapWorkoutCategoryToSport(cat: WorkoutCategory, title: string): SportCategory {
  const t = title.toLowerCase();
  if (cat === 'strength') return 'Fuerza';
  if (cat === 'cycling') return 'Ciclismo';
  if (t.includes('swim') || t.includes('nata')) return 'Natación';
  if (cat === 'cardio' || t.includes('run') || t.includes('corr')) return 'Running';
  return 'Cardio / Otros';
}

function hhmmToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

function makeBaselineDay(date: string, profile: BevelUserProfile): DailyMetrics {
  const sleep = buildDefaultSleep(profile.sleepGoalMin, 90, date.length + 17);
  const intraday = buildIntradayCurve(54, [], 22, date.length + 17);
  return {
    date,
    vitals: {
      hrvMs: 58,
      rhrBpm: 54,
      respRate: 14.5,
      spo2Pct: 98,
      skinTempDeltaC: 0,
    },
    sleep,
    workouts: [],
    naps: [],
    activeKcal: 0,
    steps: 0,
    intraday,
    recoveryScore: 70,
    sleepScore: 78,
    strainScore: 0,
    targetStrainMin: 40,
    targetStrainMax: 68,
    stressAvg: 24,
    stressCurrent: 22,
    energyCurrent: 72,
    energyPeak: 82,
    energyRecharged: 42,
    energyDrained: 20,
    sources: ['garmin'],
  };
}

/**
 * Fusiona los datos ya sincronizados de Garmin Connect (`GarminWellnessSnapshot` y/o
 * `biometricDays` multi-día devueltos por `/api/garmin/wellness-summary`) en los días
 * biométricos del panel unificado sin requerir una segunda sincronización ni API Key.
 */
export function mergeGarminConnectIntoBevelDays(
  existingDays: DailyMetrics[],
  snapshot: GarminWellnessSnapshot | null,
  garminDays: DailyMetrics[] = [],
  profile: BevelUserProfile = DEFAULT_BEVEL_PROFILE,
): DailyMetrics[] {
  if (!snapshot && garminDays.length === 0) {
    return existingDays;
  }

  const byDate = new Map<string, DailyMetrics>();
  for (const d of existingDays) {
    byDate.set(d.date, {
      ...d,
      vitals: { ...d.vitals },
      sleep: { ...d.sleep },
      workouts: [...d.workouts],
      naps: [...d.naps],
      sources: [...d.sources],
    });
  }

  // 1. Fusionar historial multi-día devuelto por `/api/garmin/wellness-summary`
  for (const gd of garminDays) {
    const prev = byDate.get(gd.date);
    if (!prev) {
      byDate.set(gd.date, gd);
      continue;
    }

    const nonGarminWorkouts = prev.workouts.filter((w) => w.source !== 'garmin');
    const mergedWorkouts = [...nonGarminWorkouts];
    for (const gw of gd.workouts) {
      const dup = mergedWorkouts.some(
        (w) =>
          (gw.externalId && w.externalId === gw.externalId) ||
          (w.title === gw.title && Math.abs(w.durationMin - gw.durationMin) <= 5),
      );
      if (!dup) mergedWorkouts.push(gw);
    }

    // Preferir datos de Apple Health si existen en esa noche cuando Garmin no trajo sueño real
    const hasAppleSource = prev.sources.includes('apple_health');
    const garminHasSleep = gd.sleep.totalSleepMin >= 60;
    const sleep = garminHasSleep || !hasAppleSource ? gd.sleep : prev.sleep;

    const rhr = gd.vitals.rhrBpm > 0 ? gd.vitals.rhrBpm : prev.vitals.rhrBpm;
    const hrv = gd.vitals.hrvMs > 0 ? gd.vitals.hrvMs : prev.vitals.hrvMs;

    byDate.set(gd.date, {
      ...prev,
      vitals: {
        hrvMs: hrv,
        rhrBpm: rhr,
        respRate: gd.vitals.respRate || prev.vitals.respRate,
        spo2Pct: gd.vitals.spo2Pct || prev.vitals.spo2Pct,
        skinTempDeltaC: gd.vitals.skinTempDeltaC || prev.vitals.skinTempDeltaC,
      },
      sleep,
      workouts: mergedWorkouts,
      steps: Math.max(prev.steps, gd.steps),
      activeKcal: Math.max(prev.activeKcal, gd.activeKcal),
      stressAvg: gd.stressAvg > 0 ? gd.stressAvg : prev.stressAvg,
      intraday:
        gd.intraday.length > 0
          ? gd.intraday
          : buildIntradayCurve(rhr, mergedWorkouts, gd.stressAvg || prev.stressAvg, gd.date.length + 11),
      sources: Array.from(new Set([...prev.sources, ...gd.sources, 'garmin' as const])),
    });
  }

  // 2. Asegurar que la instantánea actual (`GarminWellnessSnapshot`) hidrata el día más reciente
  if (snapshot) {
    const snapDate =
      (snapshot.sleep?.date && /^\d{4}-\d{2}-\d{2}$/.test(snapshot.sleep.date)
        ? snapshot.sleep.date
        : snapshot.syncedAt?.slice(0, 10)) || new Date().toISOString().slice(0, 10);

    const target = byDate.get(snapDate) ?? makeBaselineDay(snapDate, profile);

    if (snapshot.sleep && snapshot.sleep.durationHours > 0) {
      const totalSleepMin = Math.round(snapshot.sleep.durationHours * 60);
      const deepMin = Math.round((snapshot.sleep.deepHours || snapshot.sleep.durationHours * 0.2) * 60);
      const remMin = Math.round((snapshot.sleep.remHours || snapshot.sleep.durationHours * 0.22) * 60);
      const coreMin = Math.max(20, totalSleepMin - deepMin - remMin);
      const awakeMin = Math.max(6, Math.round(totalSleepMin * 0.06));
      const timeInBedMin = totalSleepMin + awakeMin;
      target.sleep = {
        bedTime: target.sleep.bedTime || '23:15',
        wakeTime: target.sleep.wakeTime || '07:00',
        timeInBedMin,
        totalSleepMin,
        awakeMin,
        remMin,
        coreMin,
        deepMin,
        efficiencyPct: Math.round((totalSleepMin / Math.max(1, timeInBedMin)) * 100),
        disturbances: totalSleepMin < 360 ? 3 : 1,
        segments: buildSleepSegments(totalSleepMin, awakeMin, remMin, coreMin, deepMin, 42),
      };
    }

    if (typeof snapshot.recovery.hrvLastNight === 'number' && snapshot.recovery.hrvLastNight > 0) {
      target.vitals.hrvMs = snapshot.recovery.hrvLastNight;
    }
    if (typeof snapshot.recovery.restingHr === 'number' && snapshot.recovery.restingHr > 0) {
      target.vitals.rhrBpm = snapshot.recovery.restingHr;
    }
    if (typeof snapshot.recovery.avgStress === 'number' && snapshot.recovery.avgStress > 0) {
      target.stressAvg = snapshot.recovery.avgStress;
    }
    if (!target.sources.includes('garmin')) {
      target.sources.push('garmin');
    }
    byDate.set(snapDate, target);

    // 3. Inyectar actividades recientes reales de Garmin en sus días correspondientes
    //    (omitir IDs negativos sintetizados por Apple Health para no duplicar ni etiquetar como Garmin)
    for (const act of snapshot.recentActivities || []) {
      if (act.activityId < 0) continue;
      const isoMatch = String(act.startTimeLocal || '').match(/(\d{4}-\d{2}-\d{2})/);
      if (!isoMatch) continue;
      const date = isoMatch[1];
      const timeMatch = String(act.startTimeLocal || '').match(/\d{4}-\d{2}-\d{2}[T\s](\d{2}:\d{2})/);
      const startTime = timeMatch ? timeMatch[1] : '18:00';
      const durationMin = Math.max(5, Math.round(act.durationMinutes || 30));
      const day = byDate.get(date) ?? makeBaselineDay(date, profile);
      const externalId = `garmin-act-${act.activityId}`;
      const category = mapSportToWorkoutCategory(act.sportCategory, act.typeKey);

      const alreadyExists = day.workouts.some((w) => {
        if (w.externalId === externalId) return true;
        // Evitar doble conteo con sesión IronSync de fuerza dentro de +-60 min
        if (w.source === 'ironsync' && category === 'strength') {
          return Math.abs(hhmmToMinutes(w.startTime) - hhmmToMinutes(startTime)) <= 60;
        }
        return (
          w.source === 'garmin' &&
          w.title === act.name &&
          Math.abs(w.durationMin - durationMin) <= 3
        );
      });

      if (!alreadyExists) {
        const avgHr = Math.round(act.avgHr || (category === 'strength' ? 124 : 144));
        const maxHr = Math.min(profile.maxHr, avgHr + 24);
        const wLog: WorkoutLog = {
          id: externalId,
          title: act.name || act.sportCategory,
          type: category,
          startTime,
          durationMin,
          avgHr,
          maxHr,
          calories: Math.max(10, Math.round(act.calories || durationMin * 6)),
          strainContribution: estimateWorkoutStrain(durationMin, avgHr, profile.maxHr, day.vitals.rhrBpm),
          source: 'garmin',
          externalId,
        };
        day.workouts.push(wLog);
        day.activeKcal = Math.max(day.activeKcal, day.workouts.reduce((s, w) => s + w.calories, 0));
        day.intraday = buildIntradayCurve(day.vitals.rhrBpm, day.workouts, day.stressAvg || 24, date.length + 19);
      }

      if (!day.sources.includes('garmin')) {
        day.sources.push('garmin');
      }
      byDate.set(date, day);
    }
  }

  return recomputeAllDays(Array.from(byDate.values()), profile);
}

/**
 * Propaga los datos de sueño, HRV, recuperación y actividades importados desde Apple Health
 * hacia `GarminWellnessSnapshot` para que toda la app (Resumen de Entrenamiento, Generador
 * Científico, Entrenador) utilice también Apple Health como fuente unificada.
 */
export function mergeAppleHealthIntoWellnessSnapshot(
  existingSnapshot: GarminWellnessSnapshot | null,
  bevelDays: DailyMetrics[],
): GarminWellnessSnapshot | null {
  if (bevelDays.length === 0) return existingSnapshot;

  const sorted = [...bevelDays].sort((a, b) => a.date.localeCompare(b.date));
  const appleDays = sorted.filter((d) => d.sources.includes('apple_health'));
  const latest = appleDays[appleDays.length - 1] ?? sorted[sorted.length - 1];
  if (!latest) return existingSnapshot;

  const last7 = sorted.slice(-7);
  const hrvWeeklyAvg = Math.round(
    last7.reduce((sum, d) => sum + d.vitals.hrvMs, 0) / Math.max(1, last7.length),
  );

  const sleepSummary: GarminSleepSummary = {
    date: latest.date,
    durationHours: Math.round((latest.sleep.totalSleepMin / 60) * 10) / 10,
    deepHours: Math.round((latest.sleep.deepMin / 60) * 10) / 10,
    remHours: Math.round((latest.sleep.remMin / 60) * 10) / 10,
    lightHours: Math.round((latest.sleep.coreMin / 60) * 10) / 10,
    sleepScore: Math.round(latest.sleepScore),
  };

  const recoverySummary: GarminRecoverySummary = {
    ...(existingSnapshot?.recovery ?? {}),
    hrvLastNight: Math.round(latest.vitals.hrvMs),
    hrvWeeklyAvg,
    restingHr: Math.round(latest.vitals.rhrBpm),
    bodyBatteryCurrent: Math.round(latest.energyCurrent),
    bodyBatteryCharged: Math.round(latest.energyRecharged),
    bodyBatteryDrained: Math.round(latest.energyDrained),
    avgStress: Math.round(latest.stressAvg),
  };

  const baseActivities = [...(existingSnapshot?.recentActivities ?? [])];
  const cutoffMs = Date.now() - 84 * 24 * 60 * 60 * 1000;
  let synthId = -1;

  for (const d of sorted) {
    const ms = Date.parse(`${d.date}T12:00:00`);
    if (Number.isFinite(ms) && ms < cutoffMs) continue;
    for (const w of d.workouts) {
      if (w.source !== 'apple_health') continue;
      const startTimeLocal = `${d.date} ${w.startTime}:00`;
      const dup = baseActivities.some(
        (a) =>
          a.startTimeLocal.slice(0, 10) === d.date &&
          a.name.toLowerCase() === w.title.toLowerCase(),
      );
      if (!dup) {
        baseActivities.push({
          activityId: synthId--,
          name: w.title,
          sportCategory: mapWorkoutCategoryToSport(w.type, w.title),
          typeKey: w.type,
          startTimeLocal,
          durationMinutes: w.durationMin,
          distanceKm: 0,
          calories: w.calories,
          avgHr: w.avgHr,
        });
      }
    }
  }

  const weekCutoffMs = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const weeklySportMinutes: Record<SportCategory, number> = {
    Fuerza: 0,
    Running: 0,
    Ciclismo: 0,
    Natación: 0,
    'Cardio / Otros': 0,
  };
  for (const act of baseActivities) {
    const ms = Date.parse(act.startTimeLocal.replace(' ', 'T'));
    if (!Number.isFinite(ms) || ms >= weekCutoffMs) {
      weeklySportMinutes[act.sportCategory] =
        Math.round((weeklySportMinutes[act.sportCategory] + act.durationMinutes) * 10) / 10;
    }
  }

  const coachInsights: string[] = [];
  if (sleepSummary.durationHours < 6) {
    coachInsights.push(
      `Sueño corto en Apple Health (${sleepSummary.durationHours}h): modera cargas máximas hoy.`,
    );
  } else if (sleepSummary.durationHours >= 7.5) {
    coachInsights.push(
      `Descanso sólido (${sleepSummary.durationHours}h): entorno óptimo para progresión.`,
    );
  }
  if (recoverySummary.hrvLastNight && hrvWeeklyAvg > 0) {
    const diff = recoverySummary.hrvLastNight - hrvWeeklyAvg;
    coachInsights.push(
      `HRV de anoche: ${recoverySummary.hrvLastNight} ms (${diff >= 0 ? '+' : ''}${diff} ms vs media 7d).`,
    );
  }
  if (coachInsights.length === 0) {
    coachInsights.push('Recuperación y sueño actualizados desde Apple Health.');
  }

  const unified: GarminWellnessSnapshot = {
    syncedAt: new Date().toISOString(),
    sleep: sleepSummary,
    recovery: recoverySummary,
    recentActivities: baseActivities.sort((a, b) =>
      b.startTimeLocal.localeCompare(a.startTimeLocal),
    ),
    weeklySportMinutes,
    readinessIndex: Math.round(latest.recoveryScore),
    lowerBodyFatigue: existingSnapshot?.lowerBodyFatigue ?? 'low',
    upperBodyFatigue: existingSnapshot?.upperBodyFatigue ?? 'low',
    coachInsights,
  };

  // Preservar backup de la instantánea real de Garmin antes de combinar datos de Apple Health
  if (existingSnapshot && !loadPureGarminBackup()) {
    savePureGarminBackup(existingSnapshot);
  }

  saveGarminWellnessSnapshot(unified);
  return unified;
}
