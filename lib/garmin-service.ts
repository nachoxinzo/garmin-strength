import path from 'path';
import os from 'os';
import fs from 'fs';
import {
  GarminClient,
  Garmin,
  FileTokenStore,
  workoutFromSpec
} from 'garminconnect-js';
import { EXERCISES } from 'garminconnect-js/exercises';
import {
  StrengthRoutine,
  GarminAccountStatus,
  GarminWellnessSnapshot,
  GarminActivitySummary,
  GarminActivityDetail,
  GarminSleepSummary,
  GarminRecoverySummary,
  SportCategory,
} from './types';
import { EXERCISE_CATALOG, isTimedExercise } from './exercise-catalog';
import type { DailyMetrics, SleepStages, WorkoutCategory, WorkoutLog } from './bevel/types';
import {
  buildDefaultSleep,
  buildIntradayCurve,
  buildSleepSegments,
  DEFAULT_BEVEL_PROFILE,
} from './bevel/helpers';
import { estimateWorkoutStrain, recomputeAllDays } from './bevel/scoring';

export interface GarminTokensPayload {
  oauth1: any;
  oauth2: any;
}

// Almacén en memoria global del proceso para persistir entre invocaciones calientes en Serverless
let globalMemoryTokens: GarminTokensPayload | null = null;
let pendingMfaState: any = null;

function getLocalTokensPath() {
  return path.join(process.cwd(), 'tokens');
}

function getTmpTokensPath() {
  return path.join(os.tmpdir(), 'garmin-strength-tokens');
}

function isValidTokensPayload(t: any): t is GarminTokensPayload {
  return Boolean(
    t &&
      t.oauth1 &&
      typeof t.oauth1.oauth_token === 'string' &&
      typeof t.oauth1.oauth_token_secret === 'string' &&
      t.oauth2 &&
      typeof t.oauth2.access_token === 'string' &&
      typeof t.oauth2.refresh_token === 'string'
  );
}

/**
 * TokenStore híbrido compatible con entorno local y Vercel Serverless:
 * 1. Usa tokens pasados desde el cliente (Supabase user_metadata / localStorage)
 * 2. Usa caché en memoria del contenedor Serverless
 * 3. Usa /tmp/garmin-strength-tokens (escribible en Vercel)
 * 4. Usa ./tokens (entorno local)
 */
class HybridGarminTokenStore {
  private clientTokens: GarminTokensPayload | null;

  constructor(clientTokens?: GarminTokensPayload | null) {
    this.clientTokens = isValidTokensPayload(clientTokens) ? clientTokens : null;
  }

  async load(): Promise<GarminTokensPayload | null> {
    if (isValidTokensPayload(this.clientTokens)) {
      return this.clientTokens;
    }

    // En producción (Serverless multi-usuario), exigir tokens explícitos por petición
    // para evitar contaminación cruzada entre usuarios en instancias calientes.
    if (process.env.NODE_ENV === 'production') {
      return null;
    }

    if (isValidTokensPayload(globalMemoryTokens)) {
      return globalMemoryTokens;
    }

    // Intentar cargar desde ./tokens (Solo desarrollo local)
    try {
      const localStore = new FileTokenStore(getLocalTokensPath());
      const localTokens = await localStore.load();
      if (isValidTokensPayload(localTokens)) {
        globalMemoryTokens = localTokens;
        return localTokens;
      }
    } catch {
      // ignore
    }

    // Intentar cargar desde variables de entorno opcionales
    try {
      if (process.env.GARMIN_OAUTH1_JSON && process.env.GARMIN_OAUTH2_JSON) {
        const envTokens = {
          oauth1: JSON.parse(process.env.GARMIN_OAUTH1_JSON),
          oauth2: JSON.parse(process.env.GARMIN_OAUTH2_JSON)
        };
        if (isValidTokensPayload(envTokens)) {
          globalMemoryTokens = envTokens;
          return envTokens;
        }
      }
    } catch {
      // ignore
    }

    return null;
  }

  async save(tokens: GarminTokensPayload): Promise<void> {
    this.clientTokens = tokens;

    // En producción (Serverless multi-usuario), NO persistir tokens en /tmp ni en memoria global
    // para evitar fugas entre invocaciones calientes o disco efímero; la sesión viaja en cookie HttpOnly cifrada.
    if (process.env.NODE_ENV === 'production') {
      return;
    }

    globalMemoryTokens = tokens;

    try {
      const localDir = getLocalTokensPath();
      const localStore = new FileTokenStore(localDir);
      await localStore.save(tokens as any);
    } catch {
      // ignore local disk error
    }
  }

  async clear(): Promise<void> {
    this.clientTokens = null;
    if (process.env.NODE_ENV === 'production') {
      return;
    }
    globalMemoryTokens = null;
    try {
      const tmpStore = new FileTokenStore(getTmpTokensPath());
      await tmpStore.clear();
    } catch {
      // ignore
    }
  }
}

export async function getGarminClient(clientTokens?: GarminTokensPayload | null): Promise<{
  garmin: Garmin;
  client: GarminClient;
} | null> {
  const tokenStore = new HybridGarminTokenStore(clientTokens);
  const client = new GarminClient({ tokenStore: tokenStore as any });
  const hasTokens = await client.loadTokens();
  if (!hasTokens) {
    return null;
  }
  return { garmin: new Garmin(client), client };
}

export async function loginToGarminAccount(email: string, password: string) {
  const tokenStore = new HybridGarminTokenStore();
  const client = new GarminClient({ tokenStore: tokenStore as any });
  const result: any = await client.login(email.trim(), password);

  if (result?.state === 'mfa' || result?.state === 'needs_mfa' || result?.mfaState) {
    pendingMfaState = result.mfaState || result;
    return {
      requiresMfa: true,
      mfaState: pendingMfaState
    };
  }

  const tokens = client.getTokens();
  if (tokens) {
    await tokenStore.save(tokens as any);
  }

  const garmin = new Garmin(client);
  let displayName = email.split('@')[0];
  let username = email;
  try {
    const profile = await garmin.getUserProfile();
    displayName = (profile.fullName as string) || (profile.displayName as string) || displayName;
    username = (profile.userName as string) || displayName;
  } catch {
    // ignore profile error if login succeeded
  }

  return {
    requiresMfa: false,
    authenticated: true,
    tokens,
    displayName,
    username
  };
}

export async function resumeGarminMfaLogin(code: string, mfaStateFromClient?: any) {
  const stateToUse =
    mfaStateFromClient || (process.env.NODE_ENV !== 'production' ? pendingMfaState : null);
  if (!stateToUse) {
    throw new Error('La sesión de verificación MFA ha expirado. Vuelve a introducir tu email y contraseña.');
  }

  const tokenStore = new HybridGarminTokenStore();
  const client = new GarminClient({ tokenStore: tokenStore as any });
  await client.resumeLogin(stateToUse, code.trim());
  pendingMfaState = null;

  const tokens = client.getTokens();
  if (tokens) {
    await tokenStore.save(tokens as any);
  }

  const garmin = new Garmin(client);
  let displayName = 'Garmin Connect';
  let username = 'Usuario Garmin';
  try {
    const profile = await garmin.getUserProfile();
    displayName = (profile.fullName as string) || (profile.displayName as string) || displayName;
    username = (profile.userName as string) || displayName;
  } catch {
    // ignore
  }

  return {
    authenticated: true,
    tokens,
    displayName,
    username
  };
}

export async function getGarminStatus(
  clientTokens?: GarminTokensPayload | null
): Promise<GarminAccountStatus & { tokens?: GarminTokensPayload | null }> {
  try {
    const session = await getGarminClient(clientTokens);
    if (!session) {
      return { authenticated: false };
    }
    const { garmin, client } = session;
    const profile = await garmin.getUserProfile();
    const currentTokens = client.getTokens() as GarminTokensPayload | undefined;

    return {
      authenticated: true,
      username: (profile.userName as string) || (profile.displayName as string) || 'Usuario Garmin',
      displayName: (profile.fullName as string) || (profile.displayName as string) || 'Garmin Connect',
      profileImageUrl: (profile.profileImageUrlLarge as string) || (profile.profileImageUrlMedium as string) || undefined,
      tokens: currentTokens || null
    };
  } catch (error: any) {
    console.error('Error fetching Garmin status:', error);
    return { authenticated: false };
  }
}

/**
 * Garantiza que category y name existan en el diccionario oficial EXERCISES de garminconnect-js
 */
export function resolveValidGarminExercise(
  exerciseId: string,
  category: string,
  garminName: string
): { category: string; name: string } {
  const dict = EXERCISES as Record<string, readonly string[]>;

  // 1. Buscar en el catálogo actualizado por ID
  const catalogMatch = EXERCISE_CATALOG.find((e) => e.id === exerciseId);
  if (catalogMatch && dict[catalogMatch.category]?.includes(catalogMatch.garminName)) {
    return {
      category: catalogMatch.category,
      name: catalogMatch.garminName
    };
  }

  // 2. Comprobar si category y garminName ya son válidos directamente
  if (dict[category]?.includes(garminName)) {
    return { category, name: garminName };
  }

  // 3. Buscar garminName en cualquier categoría de EXERCISES
  for (const [catKey, names] of Object.entries(dict)) {
    if (Array.isArray(names) && names.includes(garminName)) {
      return { category: catKey, name: garminName };
    }
  }

  // 4. Si la categoría existe pero el nombre no, usar el primer ejercicio válido de esa categoría
  if (dict[category] && Array.isArray(dict[category]) && dict[category].length > 0) {
    return { category, name: dict[category][0] };
  }

  // 5. Fallback seguro garantizado
  return { category: 'BENCH_PRESS', name: 'BARBELL_BENCH_PRESS' };
}

export async function syncRoutineToGarmin(
  routine: StrengthRoutine,
  clientTokens?: GarminTokensPayload | null
) {
  const session = await getGarminClient(clientTokens);
  if (!session) {
    throw new Error('No hay sesión activa de Garmin. Por favor conecta tu cuenta primero.');
  }
  const { garmin, client } = session;

  // 1. Convertir la rutina al formato del Workout Spec de Garmin
  const steps: any[] = [];

  // Calentamiento
  if (routine.warmupSeconds > 0) {
    steps.push({
      type: 'warmup',
      time: routine.warmupSeconds
    });
  }

  // Bloques de ejercicios
  routine.blocks.forEach((block) => {
    const validEx = resolveValidGarminExercise(
      block.exercise.id,
      block.exercise.category,
      block.exercise.garminName
    );

    const activeStep = isTimedExercise(block.exercise)
      ? {
          type: 'interval',
          time: block.reps,
          weightKg: block.weightKg,
          exercise: validEx
        }
      : {
          type: 'interval',
          reps: block.reps,
          weightKg: block.weightKg,
          exercise: validEx
        };

    steps.push({
      type: 'repeat',
      times: block.sets,
      steps: [
        activeStep,
        {
          type: 'rest',
          restSeconds: block.restSeconds
        }
      ]
    });
  });

  // Enfriamiento
  if (routine.cooldownSeconds > 0) {
    steps.push({
      type: 'cooldown',
      time: routine.cooldownSeconds
    });
  }

  const spec = {
    name: routine.name.slice(0, 16),
    sport: 'strength_training',
    steps
  };

  const workoutPayload = workoutFromSpec(spec, EXERCISES);

  // 2. Subir a Garmin Connect
  const createdWorkout = await garmin.uploadStrengthWorkout(workoutPayload);
  const workoutId = createdWorkout.workoutId;

  // 3. Enviar orden directa al reloj (Fénix 8)
  let pushSuccess = false;
  try {
    await garmin.pushWorkoutToDevice(workoutId);
    pushSuccess = true;
  } catch (err: any) {
    console.warn('Push directo al dispositivo con advertencia:', err?.message || err);
  }

  const updatedTokens = client.getTokens() as GarminTokensPayload | undefined;

  return {
    success: true,
    workoutId,
    pushSuccess,
    workoutName: workoutPayload.workoutName,
    tokens: updatedTokens || null
  };
}

function classifySportCategory(typeKeyRaw: string): SportCategory {
  const key = (typeKeyRaw || '').toLowerCase();
  if (key.includes('strength') || key.includes('weight')) return 'Fuerza';
  if (key.includes('run') || key.includes('trail') || key.includes('track')) return 'Running';
  if (key.includes('cycl') || key.includes('biking') || key.includes('ride') || key.includes('mtb')) return 'Ciclismo';
  if (key.includes('swim')) return 'Natación';
  return 'Cardio / Otros';
}

/**
 * Descarga actividades multideporte (últimos 14 días), sueño de anoche y métricas de recuperación
 * (Training Readiness, HRV, Body Battery, FC reposo y estrés) desde Garmin Connect.
 */
function mapGarminSportToCategory(sport: SportCategory, typeKey?: string): WorkoutCategory {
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

export async function fetchGarminWellnessSnapshot(
  clientTokens?: GarminTokensPayload | null
): Promise<{
  success: boolean;
  snapshot: GarminWellnessSnapshot;
  biometricDays: DailyMetrics[];
  tokens?: GarminTokensPayload | null;
}> {
  const session = await getGarminClient(clientTokens);
  if (!session) {
    throw new Error('No hay sesión activa de Garmin. Por favor conecta tu cuenta primero.');
  }
  const { garmin, client } = session;

  const now = new Date();
  const todayStr = now.toISOString().slice(0, 10);
  const startDateObj = new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000);
  const startStr = startDateObj.toISOString().slice(0, 10);

  const [
    activitiesRes,
    sleepRes,
    readinessRes,
    hrvRes,
    batteryRes,
    rhrRes,
    stressRes,
    sleepDailyRes,
    hrvRangeRes,
    stepsRangeRes,
    respRes,
    spo2Res,
  ] = await Promise.allSettled([
    garmin.getActivities(0, 100),
    garmin.getSleepData(todayStr),
    garmin.getMorningTrainingReadiness(todayStr),
    garmin.getHrvData(todayStr),
    garmin.getBodyBattery(startStr, todayStr),
    garmin.getRhrDaily(startStr, todayStr),
    garmin.getStressData(todayStr),
    garmin.getSleepDaily(startStr, todayStr),
    garmin.getHrvDataRange(startStr, todayStr),
    garmin.getDailySteps(startStr, todayStr),
    garmin.getRespirationData(todayStr),
    garmin.getSpo2Data(todayStr),
  ]);

  // 1. Actividades recientes (últimos 84 días para alimentar el mapa de consistencia de 12 semanas)
  const cutoffMs = Date.now() - 84 * 24 * 60 * 60 * 1000;
  const weekCutoffMs = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const twoDaysCutoffMs = Date.now() - 48 * 60 * 60 * 1000;

  const weeklySportMinutes: Record<SportCategory, number> = {
    Fuerza: 0,
    Running: 0,
    Ciclismo: 0,
    Natación: 0,
    'Cardio / Otros': 0,
  };

  let recentLowerLoad = 0;
  let recentUpperLoad = 0;
  const recentActivities: GarminActivitySummary[] = [];

  if (activitiesRes.status === 'fulfilled' && Array.isArray(activitiesRes.value)) {
    for (const act of activitiesRes.value as any[]) {
      const startStr = String(act?.startTimeLocal || act?.startTimeGMT || '');
      const startMs = startStr ? new Date(startStr.replace(' ', 'T')).getTime() : 0;
      if (startMs && startMs < cutoffMs) continue;

      const typeKey = String(act?.activityType?.typeKey || 'other');
      const sportCategory = classifySportCategory(typeKey);
      const durationMinutes = Math.round(((Number(act?.duration) || 0) / 60) * 10) / 10;
      const distanceKm = Math.round(((Number(act?.distance) || 0) / 1000) * 100) / 100;

      const summary: GarminActivitySummary = {
        activityId: Number(act?.activityId || 0),
        name: String(act?.activityName || sportCategory),
        sportCategory,
        typeKey,
        startTimeLocal: startStr,
        durationMinutes,
        distanceKm,
        calories: Math.round(Number(act?.calories) || 0),
        avgHr: act?.averageHR ? Math.round(Number(act.averageHR)) : undefined,
        aerobicEffect: act?.aerobicTrainingEffect ? Number(act.aerobicTrainingEffect) : undefined,
        anaerobicEffect: act?.anaerobicTrainingEffect ? Number(act.anaerobicTrainingEffect) : undefined,
      };
      recentActivities.push(summary);

      if (!startMs || startMs >= weekCutoffMs) {
        weeklySportMinutes[sportCategory] = Math.round(
          (weeklySportMinutes[sportCategory] + durationMinutes) * 10
        ) / 10;
      }

      if (!startMs || startMs >= twoDaysCutoffMs) {
        const te = Number(act?.aerobicTrainingEffect || 2.5);
        if (sportCategory === 'Running' || sportCategory === 'Ciclismo') {
          recentLowerLoad += durationMinutes * (te / 2.5);
        } else if (sportCategory === 'Natación') {
          recentUpperLoad += durationMinutes * (te / 2.5);
        } else if (sportCategory === 'Cardio / Otros') {
          recentLowerLoad += durationMinutes * 0.5;
        }
      }
    }
  }

  // 2. Sueño
  let sleep: GarminSleepSummary | null = null;
  if (sleepRes.status === 'fulfilled' && sleepRes.value) {
    const dto = (sleepRes.value as any).dailySleepDTO || (sleepRes.value as any);
    const totalSec = Number(dto?.sleepTimeSeconds || 0);
    if (totalSec > 0) {
      sleep = {
        date: String(dto?.calendarDate || todayStr),
        durationHours: Math.round((totalSec / 3600) * 10) / 10,
        deepHours: Math.round((Number(dto?.deepSleepSeconds || 0) / 3600) * 10) / 10,
        remHours: Math.round((Number(dto?.remSleepSeconds || 0) / 3600) * 10) / 10,
        lightHours: Math.round((Number(dto?.lightSleepSeconds || 0) / 3600) * 10) / 10,
        sleepScore: dto?.sleepScores?.overall?.value
          ? Number(dto.sleepScores.overall.value)
          : undefined,
      };
    }
  }

  // 3. Recuperación (Training Readiness, HRV, Body Battery, FC reposo, Estrés)
  const recovery: GarminRecoverySummary = {};

  if (readinessRes.status === 'fulfilled' && readinessRes.value) {
    const r = Array.isArray(readinessRes.value) ? readinessRes.value[0] : readinessRes.value;
    if (r && typeof (r as any).score === 'number') {
      recovery.trainingReadinessScore = (r as any).score;
      recovery.trainingReadinessLevel = String((r as any).level || '');
    }
  }

  if (hrvRes.status === 'fulfilled' && hrvRes.value) {
    const hrvSum = (hrvRes.value as any).hrvSummary || hrvRes.value;
    if (hrvSum?.lastNightAvg) recovery.hrvLastNight = Math.round(Number(hrvSum.lastNightAvg));
    if (hrvSum?.weeklyAvg) recovery.hrvWeeklyAvg = Math.round(Number(hrvSum.weeklyAvg));
    if (hrvSum?.status) recovery.hrvStatus = String(hrvSum.status);
  }

  if (batteryRes.status === 'fulfilled' && Array.isArray(batteryRes.value) && batteryRes.value.length > 0) {
    const bb = batteryRes.value[batteryRes.value.length - 1] as any;
    const values = Array.isArray(bb?.bodyBatteryValuesArray) ? bb.bodyBatteryValuesArray : [];
    const lastValid = [...values].reverse().find((v) => Array.isArray(v) && typeof v[1] === 'number');
    if (lastValid) recovery.bodyBatteryCurrent = Number(lastValid[1]);
    if (typeof bb?.charged === 'number') recovery.bodyBatteryCharged = bb.charged;
    if (typeof bb?.drained === 'number') recovery.bodyBatteryDrained = bb.drained;
  }

  if (rhrRes.status === 'fulfilled' && Array.isArray(rhrRes.value) && rhrRes.value.length > 0) {
    const rhrList = rhrRes.value as any[];
    const todayEntry =
      rhrList.find((e) => String(e?.calendarDate || '').slice(0, 10) === todayStr) ??
      rhrList[rhrList.length - 1];
    const val = todayEntry?.value ?? todayEntry?.restingHeartRate;
    if (typeof val === 'number') recovery.restingHr = Math.round(val);
  }

  if (stressRes.status === 'fulfilled' && stressRes.value) {
    const avgS = (stressRes.value as any).avgStressLevel;
    if (typeof avgS === 'number' && avgS > 0) recovery.avgStress = Math.round(avgS);
  }

  let todayRespRate = 14.5;
  if (respRes.status === 'fulfilled' && respRes.value) {
    const rObj = respRes.value as any;
    const avgResp = Number(rObj?.avgWakingRespirationValue ?? rObj?.avgSleepRespirationValue ?? 0);
    if (Number.isFinite(avgResp) && avgResp >= 8 && avgResp <= 35) {
      todayRespRate = Math.round(avgResp * 10) / 10;
    }
  }

  let todaySpo2 = 98;
  if (spo2Res.status === 'fulfilled' && spo2Res.value) {
    const sObj = spo2Res.value as any;
    const avgSpo2 = Number(sObj?.averageSpO2 ?? sObj?.lastSevenDaysAvgSpO2 ?? 0);
    if (Number.isFinite(avgSpo2) && avgSpo2 >= 80 && avgSpo2 <= 100) {
      todaySpo2 = Math.round(avgSpo2);
    }
  }

  // 4. Índice unificado de Readiness (0-100) + Fatiga por zona + Insights
  let readinessIndex = 70;
  if (typeof recovery.trainingReadinessScore === 'number') {
    readinessIndex = recovery.trainingReadinessScore;
  } else {
    let score = 68;
    if (sleep) {
      if (sleep.durationHours >= 7.5) score += 14;
      else if (sleep.durationHours >= 6.5) score += 5;
      else if (sleep.durationHours < 6) score -= 18;
    }
    if (typeof recovery.bodyBatteryCurrent === 'number') {
      if (recovery.bodyBatteryCurrent >= 70) score += 10;
      else if (recovery.bodyBatteryCurrent < 35) score -= 15;
    }
    if (recovery.hrvLastNight && recovery.hrvWeeklyAvg) {
      const ratio = recovery.hrvLastNight / recovery.hrvWeeklyAvg;
      if (ratio >= 1.0) score += 6;
      else if (ratio < 0.85) score -= 12;
    }
    readinessIndex = Math.max(15, Math.min(100, Math.round(score)));
  }

  const lowerBodyFatigue: 'low' | 'moderate' | 'high' =
    recentLowerLoad >= 75 ? 'high' : recentLowerLoad >= 35 ? 'moderate' : 'low';
  const upperBodyFatigue: 'low' | 'moderate' | 'high' =
    recentUpperLoad >= 55 ? 'high' : recentUpperLoad >= 25 ? 'moderate' : 'low';

  const coachInsights: string[] = [];
  if (sleep) {
    if (sleep.durationHours < 6) {
      coachInsights.push(`Sueño corto (${sleep.durationHours}h): conviene moderar series pesadas y dejar 2-3 reps en recámara.`);
    } else if (sleep.durationHours >= 7.5) {
      coachInsights.push(`Buen descanso (${sleep.durationHours}h): entorno óptimo para buscar progresión de cargas.`);
    }
  }
  if (lowerBodyFatigue === 'high') {
    coachInsights.push('Alta carga reciente de carrera/ciclismo (48h): prioriza tren superior o reduce volumen de piernas hoy.');
  } else if (lowerBodyFatigue === 'moderate') {
    coachInsights.push('Carga moderada de cardio en piernas: ajusta las series de sentadilla/bisagra según sensaciones.');
  }
  if (upperBodyFatigue !== 'low') {
    coachInsights.push('Carga reciente de natación en tren superior: cuida el volumen de hombro y dorsal.');
  }
  if (coachInsights.length === 0) {
    coachInsights.push('Recuperación equilibrada según tus métricas de Garmin Connect.');
  }

  const bioMap = new Map<
    string,
    {
      hrv?: number;
      rhr?: number;
      sleep?: SleepStages;
      steps: number;
      stressAvg: number;
      workouts: WorkoutLog[];
      activeKcal: number;
      respRate?: number;
      spo2Pct?: number;
    }
  >();

  const ensureBio = (date: string) => {
    let entry = bioMap.get(date);
    if (!entry) {
      entry = { steps: 0, stressAvg: 24, workouts: [], activeKcal: 0 };
      bioMap.set(date, entry);
    }
    return entry;
  };

  // Sueño diario (14 días)
  if (sleepDailyRes.status === 'fulfilled' && Array.isArray(sleepDailyRes.value)) {
    for (const row of sleepDailyRes.value as any[]) {
      const dto = row?.dailySleepDTO || row;
      const date = String(dto?.calendarDate || row?.calendarDate || '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
      const totalSec = Number(dto?.sleepTimeSeconds || 0);
      if (totalSec <= 0) continue;
      const totalMin = Math.round(totalSec / 60);
      const deepMin = Math.round(Number(dto?.deepSleepSeconds || totalSec * 0.2) / 60);
      const remMin = Math.round(Number(dto?.remSleepSeconds || totalSec * 0.22) / 60);
      const awakeMin = Math.max(6, Math.round(Number(dto?.awakeSleepSeconds || totalSec * 0.06) / 60));
      const coreMin = Math.max(20, totalMin - deepMin - remMin);
      const timeInBedMin = totalMin + awakeMin;
      const entry = ensureBio(date);
      entry.sleep = {
        bedTime: '23:15',
        wakeTime: '07:00',
        timeInBedMin,
        totalSleepMin: totalMin,
        awakeMin,
        remMin,
        coreMin,
        deepMin,
        efficiencyPct: Math.round((totalMin / Math.max(1, timeInBedMin)) * 100),
        disturbances: totalMin < 360 ? 3 : 1,
        segments: buildSleepSegments(totalMin, awakeMin, remMin, coreMin, deepMin, date.length + 7),
      };
    }
  }

  if (sleep && /^\d{4}-\d{2}-\d{2}$/.test(sleep.date)) {
    const entry = ensureBio(sleep.date);
    if (!entry.sleep) {
      const totalMin = Math.round(sleep.durationHours * 60);
      const deepMin = Math.round(sleep.deepHours * 60);
      const remMin = Math.round(sleep.remHours * 60);
      const coreMin = Math.max(20, totalMin - deepMin - remMin);
      const awakeMin = Math.max(6, Math.round(totalMin * 0.06));
      const timeInBedMin = totalMin + awakeMin;
      entry.sleep = {
        bedTime: '23:15',
        wakeTime: '07:00',
        timeInBedMin,
        totalSleepMin: totalMin,
        awakeMin,
        remMin,
        coreMin,
        deepMin,
        efficiencyPct: Math.round((totalMin / Math.max(1, timeInBedMin)) * 100),
        disturbances: totalMin < 360 ? 3 : 1,
        segments: buildSleepSegments(totalMin, awakeMin, remMin, coreMin, deepMin, 42),
      };
    }
  }

  // HRV rango (14 días)
  if (hrvRangeRes.status === 'fulfilled' && hrvRangeRes.value) {
    const rawHrv = hrvRangeRes.value as any;
    const hrvList = Array.isArray(rawHrv?.hrvSummaries)
      ? rawHrv.hrvSummaries
      : Array.isArray(rawHrv)
        ? rawHrv
        : [];
    for (const h of hrvList) {
      const date = String(h?.calendarDate || '').slice(0, 10);
      const val = Number(h?.lastNightAvg ?? h?.weeklyAvg ?? 0);
      if (/^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(val) && val > 5) {
        ensureBio(date).hrv = Math.round(val);
      }
    }
  }

  // FC Reposo diaria (14 días)
  if (rhrRes.status === 'fulfilled' && Array.isArray(rhrRes.value)) {
    for (const r of rhrRes.value as any[]) {
      const date = String(r?.calendarDate || '').slice(0, 10);
      const val = Number(r?.value ?? r?.restingHeartRate ?? 0);
      if (/^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(val) && val >= 30) {
        ensureBio(date).rhr = Math.round(val);
      }
    }
  }

  // Pasos diarios (14 días)
  if (stepsRangeRes.status === 'fulfilled' && Array.isArray(stepsRangeRes.value)) {
    for (const s of stepsRangeRes.value as any[]) {
      const date = String(s?.calendarDate || '').slice(0, 10);
      const steps = Number(s?.totalSteps ?? 0);
      if (/^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(steps) && steps >= 0) {
        ensureBio(date).steps = Math.round(steps);
      }
    }
  }

  // Hoy en bioMap
  const todayBio = ensureBio(todayStr);
  if (recovery.hrvLastNight && !todayBio.hrv) todayBio.hrv = recovery.hrvLastNight;
  if (recovery.restingHr && !todayBio.rhr) todayBio.rhr = recovery.restingHr;
  if (recovery.avgStress) todayBio.stressAvg = recovery.avgStress;
  todayBio.respRate = todayRespRate;
  todayBio.spo2Pct = todaySpo2;

  // Actividades recientes dentro de la ventana de 14 días
  for (const act of recentActivities) {
    const isoMatch = String(act.startTimeLocal || '').match(/(\d{4}-\d{2}-\d{2})/);
    if (!isoMatch) continue;
    const date = isoMatch[1];
    if (date < startStr) continue;
    const timeMatch = String(act.startTimeLocal || '').match(/\d{4}-\d{2}-\d{2}[T\s](\d{2}:\d{2})/);
    const startTime = timeMatch ? timeMatch[1] : '18:00';
    const entry = ensureBio(date);
    const cat = mapGarminSportToCategory(act.sportCategory, act.typeKey);
    const avgHr = act.avgHr || (cat === 'strength' ? 124 : 144);
    const rhr = entry.rhr || recovery.restingHr || 54;
    entry.workouts.push({
      id: `garmin-act-${act.activityId}`,
      title: act.name,
      type: cat,
      startTime,
      durationMin: Math.max(5, Math.round(act.durationMinutes || 30)),
      avgHr,
      maxHr: Math.min(DEFAULT_BEVEL_PROFILE.maxHr, avgHr + 24),
      calories: Math.max(10, act.calories),
      strainContribution: estimateWorkoutStrain(
        Math.max(5, Math.round(act.durationMinutes || 30)),
        avgHr,
        DEFAULT_BEVEL_PROFILE.maxHr,
        rhr,
      ),
      source: 'garmin',
      externalId: `garmin-act-${act.activityId}`,
    });
    entry.activeKcal += act.calories;
  }

  const rawBiometricDays: DailyMetrics[] = Array.from(bioMap.entries()).map(([date, info]) => {
    const rhrBpm = info.rhr ?? recovery.restingHr ?? 54;
    const hrvMs = info.hrv ?? recovery.hrvLastNight ?? 58;
    const daySleep = info.sleep ?? buildDefaultSleep(DEFAULT_BEVEL_PROFILE.sleepGoalMin, 89, date.length + 5);
    const intraday = buildIntradayCurve(rhrBpm, info.workouts, info.stressAvg, date.length + 13);
    return {
      date,
      vitals: {
        hrvMs,
        rhrBpm,
        respRate: info.respRate ?? todayRespRate,
        spo2Pct: info.spo2Pct ?? todaySpo2,
        skinTempDeltaC: 0,
      },
      sleep: daySleep,
      workouts: info.workouts,
      naps: [],
      activeKcal: info.activeKcal,
      steps: info.steps,
      intraday,
      recoveryScore: 70,
      sleepScore: 78,
      strainScore: 0,
      targetStrainMin: 40,
      targetStrainMax: 68,
      stressAvg: info.stressAvg,
      stressCurrent: info.stressAvg,
      energyCurrent: 72,
      energyPeak: 82,
      energyRecharged: 42,
      energyDrained: 20,
      sources: ['garmin'],
    };
  });

  const biometricDays = recomputeAllDays(rawBiometricDays, DEFAULT_BEVEL_PROFILE);

  const updatedTokens = client.getTokens() as GarminTokensPayload | undefined;

  return {
    success: true,
    snapshot: {
      syncedAt: new Date().toISOString(),
      sleep,
      recovery,
      recentActivities,
      weeklySportMinutes,
      readinessIndex,
      lowerBodyFatigue,
      upperBodyFatigue,
      coachInsights,
    },
    biometricDays,
    tokens: updatedTokens || null,
  };
}

/**
 * Importa las series de fuerza registradas en el reloj desde Garmin Connect (últimos 84 días)
 * para construir/completar la base de datos de ejercicios y tonelaje sin duplicados.
 */
export async function fetchGarminStrengthLogs(
  clientTokens?: GarminTokensPayload | null,
  maxActivities = 20
): Promise<{
  success: boolean;
  activitiesCount: number;
  logs: {
    workout_title: string;
    performed_at: string;
    exercise_title: string;
    set_index: number;
    weight_kg: number;
    reps: number;
  }[];
  tokens?: GarminTokensPayload | null;
}> {
  const session = await getGarminClient(clientTokens);
  if (!session) {
    throw new Error('No hay sesión activa de Garmin. Por favor conecta tu cuenta primero.');
  }
  const { garmin, client } = session;

  const cutoffMs = Date.now() - 84 * 24 * 60 * 60 * 1000;
  const activities = await garmin.getActivities(0, 100);
  const strengthActivities = (Array.isArray(activities) ? activities : [])
    .filter((act: any) => {
      const typeKey = String(act?.activityType?.typeKey || '');
      if (classifySportCategory(typeKey) !== 'Fuerza') return false;
      const startStr = String(act?.startTimeLocal || act?.startTimeGMT || '');
      const startMs = startStr ? new Date(startStr.replace(' ', 'T')).getTime() : 0;
      return !startMs || startMs >= cutoffMs;
    })
    .slice(0, maxActivities);

  const setsResults = await Promise.allSettled(
    strengthActivities.map((act: any) => garmin.getActivityExerciseSets(Number(act.activityId)))
  );

  const logs: {
    workout_title: string;
    performed_at: string;
    exercise_title: string;
    set_index: number;
    weight_kg: number;
    reps: number;
  }[] = [];

  const seenKeys = new Set<string>();

  strengthActivities.forEach((act: any, idx: number) => {
    const res = setsResults[idx];
    if (res.status !== 'fulfilled' || !res.value) return;
    const rawSets = Array.isArray((res.value as any).exerciseSets)
      ? (res.value as any).exerciseSets
      : [];

    const startStr = String(act?.startTimeLocal || act?.startTimeGMT || new Date().toISOString());
    const performedAt = new Date(startStr.replace(' ', 'T')).toISOString();
    const dateKey = performedAt.slice(0, 10);
    const workoutTitle = String(act?.activityName || 'Fuerza Garmin');

    const perExerciseCounter = new Map<string, number>();

    for (const s of rawSets) {
      if (String(s?.setType || '').toUpperCase() === 'REST') continue;
      const reps = Math.max(0, Math.round(Number(s?.repetitionCount) || 0));
      if (reps === 0) continue;

      const rawWeight = Number(s?.weight) || 0;
      // Garmin Connect devuelve el peso en gramos (ej. 60000 = 60 kg)
      const weightKg = rawWeight > 500 ? Math.round((rawWeight / 1000) * 10) / 10 : Math.round(rawWeight * 10) / 10;

      const firstEx = Array.isArray(s?.exercises) && s.exercises.length > 0 ? s.exercises[0] : null;
      const garminCat = String(firstEx?.category || '');
      const garminName = String(firstEx?.name || firstEx?.subCategory || '');

      const catalogMatch = EXERCISE_CATALOG.find(
        (e) =>
          (garminName && e.garminName === garminName) ||
          (garminCat && e.category === garminCat)
      );

      const exerciseTitle = catalogMatch
        ? catalogMatch.name
        : garminName
        ? garminName
            .toLowerCase()
            .replace(/_/g, ' ')
            .replace(/\b\w/g, (c) => c.toUpperCase())
        : garminCat
        ? garminCat
            .toLowerCase()
            .replace(/_/g, ' ')
            .replace(/\b\w/g, (c) => c.toUpperCase())
        : 'Ejercicio de Fuerza';

      const setIdx = perExerciseCounter.get(exerciseTitle) || 0;
      perExerciseCounter.set(exerciseTitle, setIdx + 1);

      const dedupKey = `${dateKey}|${exerciseTitle.toLowerCase()}|${setIdx}`;
      if (seenKeys.has(dedupKey)) continue;
      seenKeys.add(dedupKey);

      logs.push({
        workout_title: workoutTitle,
        performed_at: performedAt,
        exercise_title: exerciseTitle,
        set_index: setIdx,
        weight_kg: weightKg,
        reps,
      });
    }
  });

  const updatedTokens = client.getTokens() as GarminTokensPayload | undefined;
  return {
    success: true,
    activitiesCount: strengthActivities.length,
    logs,
    tokens: updatedTokens || null,
  };
}

function formatPaceMinKm(speedMps: number): string | undefined {
  if (!speedMps || speedMps <= 0.1) return undefined;
  const secPerKm = 1000 / speedMps;
  const mins = Math.floor(secPerKm / 60);
  const secs = Math.round(secPerKm % 60);
  return `${mins}:${String(secs === 60 ? 59 : secs).padStart(2, '0')} /km`;
}

/**
 * Obtiene el detalle completo bajo demanda de una actividad concreta de Garmin
 * (resumen fisiológico, zonas de FC, splits o series de fuerza).
 */
export async function fetchGarminActivityDetail(
  activityId: number,
  sportCategory: SportCategory,
  clientTokens?: GarminTokensPayload | null
): Promise<{
  success: boolean;
  detail: GarminActivityDetail;
  tokens?: GarminTokensPayload | null;
}> {
  const session = await getGarminClient(clientTokens);
  if (!session) {
    throw new Error('No hay sesión activa de Garmin. Por favor conecta tu cuenta primero.');
  }
  const { garmin, client } = session;

  const [activityRes, zonesRes, specificRes] = await Promise.allSettled([
    garmin.getActivity(activityId),
    garmin.getActivityHrInTimezones(activityId),
    sportCategory === 'Fuerza'
      ? garmin.getActivityExerciseSets(activityId)
      : garmin.getActivitySplits(activityId),
  ]);

  const act: any = activityRes.status === 'fulfilled' ? activityRes.value : null;
  const summary: any = act?.summaryDTO || act || {};

  const avgSpeedMps = Number(summary?.averageSpeed || 0);
  const avgSpeedKmh = avgSpeedMps > 0 ? Math.round(avgSpeedMps * 3.6 * 10) / 10 : undefined;

  // Zonas de FC (Z1-Z5)
  const rawZones: any[] =
    zonesRes.status === 'fulfilled' && Array.isArray(zonesRes.value)
      ? (zonesRes.value as any[])
      : [];
  const totalZoneSec = rawZones.reduce(
    (acc, z) => acc + (Number(z?.secsInZone) || 0),
    0
  );
  const hrZones = rawZones
    .map((z) => {
      const secs = Math.round(Number(z?.secsInZone) || 0);
      return {
        zone: Number(z?.zoneNumber || 0),
        seconds: secs,
        pct: totalZoneSec > 0 ? Math.round((secs / totalZoneSec) * 100) : 0,
      };
    })
    .filter((z) => z.zone >= 1 && z.zone <= 5);

  // Series de Fuerza vs Splits de Cardio
  const strengthExercises: GarminActivityDetail['strengthExercises'] = [];
  const splits: GarminActivityDetail['splits'] = [];

  if (sportCategory === 'Fuerza' && specificRes.status === 'fulfilled' && specificRes.value) {
    const rawSets = Array.isArray((specificRes.value as any).exerciseSets)
      ? (specificRes.value as any).exerciseSets
      : [];
    const grouped = new Map<string, { setIndex: number; weightKg: number; reps: number }[]>();

    for (const s of rawSets) {
      if (String(s?.setType || '').toUpperCase() === 'REST') continue;
      const reps = Math.max(0, Math.round(Number(s?.repetitionCount) || 0));
      if (reps === 0) continue;

      const rawWeight = Number(s?.weight) || 0;
      const weightKg =
        rawWeight > 500
          ? Math.round((rawWeight / 1000) * 10) / 10
          : Math.round(rawWeight * 10) / 10;

      const firstEx =
        Array.isArray(s?.exercises) && s.exercises.length > 0 ? s.exercises[0] : null;
      const garminCat = String(firstEx?.category || '');
      const garminName = String(firstEx?.name || firstEx?.subCategory || '');
      const catalogMatch = EXERCISE_CATALOG.find(
        (e) =>
          (garminName && e.garminName === garminName) ||
          (garminCat && e.category === garminCat)
      );
      const exName = catalogMatch
        ? catalogMatch.name
        : (garminName || garminCat || 'Ejercicio')
            .toLowerCase()
            .replace(/_/g, ' ')
            .replace(/\b\w/g, (c) => c.toUpperCase());

      const list = grouped.get(exName) || [];
      list.push({ setIndex: list.length + 1, weightKg, reps });
      grouped.set(exName, list);
    }

    grouped.forEach((sets, name) => {
      strengthExercises.push({ name, sets });
    });
  } else if (specificRes.status === 'fulfilled' && specificRes.value) {
    const lapDTOs: any[] = Array.isArray((specificRes.value as any).lapDTOs)
      ? (specificRes.value as any).lapDTOs
      : [];
    lapDTOs.slice(0, 20).forEach((lap, idx) => {
      const distKm = Math.round(((Number(lap?.distance) || 0) / 1000) * 100) / 100;
      const durMin = Math.round(((Number(lap?.duration) || 0) / 60) * 10) / 10;
      const lapSpeed = Number(lap?.averageSpeed || 0);
      splits.push({
        lap: idx + 1,
        distanceKm: distKm,
        durationMin: durMin,
        paceMinKm: sportCategory === 'Running' ? formatPaceMinKm(lapSpeed) : undefined,
        avgHr: lap?.averageHR ? Math.round(Number(lap.averageHR)) : undefined,
      });
    });
  }

  const updatedTokens = client.getTokens() as GarminTokensPayload | undefined;

  return {
    success: true,
    detail: {
      activityId,
      avgHr: summary?.averageHR ? Math.round(Number(summary.averageHR)) : undefined,
      maxHr: summary?.maxHR ? Math.round(Number(summary.maxHR)) : undefined,
      calories: summary?.calories ? Math.round(Number(summary.calories)) : undefined,
      elevationGainM: summary?.elevationGain ? Math.round(Number(summary.elevationGain)) : undefined,
      avgSpeedKmh,
      avgPaceMinKm: sportCategory === 'Running' ? formatPaceMinKm(avgSpeedMps) : undefined,
      aerobicEffect:
        summary?.trainingEffect !== undefined && summary?.trainingEffect !== null
          ? Math.round(Number(summary.trainingEffect) * 10) / 10
          : undefined,
      anaerobicEffect:
        summary?.anaerobicTrainingEffect !== undefined && summary?.anaerobicTrainingEffect !== null
          ? Math.round(Number(summary.anaerobicTrainingEffect) * 10) / 10
          : undefined,
      hrZones,
      splits,
      strengthExercises,
    },
    tokens: updatedTokens || null,
  };
}
