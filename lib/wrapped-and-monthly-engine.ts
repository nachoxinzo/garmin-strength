import { calculateEstimated1RM } from './progress-analyzer';
import { DaySessionsBundle, PersonalRecordItem } from './summary-types';

const MONTH_NAMES_ES = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
];

const SHORT_MONTHS_ES = [
  'Ene',
  'Feb',
  'Mar',
  'Abr',
  'May',
  'Jun',
  'Jul',
  'Ago',
  'Sep',
  'Oct',
  'Nov',
  'Dic',
];

const WEEKDAYS_MON_FIRST = [
  'Lunes',
  'Martes',
  'Miércoles',
  'Jueves',
  'Viernes',
  'Sábado',
  'Domingo',
];

export type EquivalencyIconKey =
  | 'bike'
  | 'car'
  | 'truck'
  | 'mountain'
  | 'flame'
  | 'shield'
  | 'plane'
  | 'waves'
  | 'landmark'
  | 'rocket';

export interface ComparisonMetric {
  current: number;
  previous: number;
  deltaAbs: number;
  deltaPct: number | null;
}

export interface ExerciseMonthlyDelta {
  exerciseTitle: string;
  muscleGroup: string;
  currentBest1RMKg: number;
  previousBest1RMKg: number;
  delta1RMKg: number;
  delta1RMPct: number;
  currentMaxWeightKg: number;
  previousMaxWeightKg: number;
  currentVolumeKg: number;
  previousVolumeKg: number;
}

export interface MuscleMonthlyDelta {
  muscleGroup: string;
  currentVolumeKg: number;
  previousVolumeKg: number;
  currentSets: number;
  previousSets: number;
  deltaPct: number | null;
  deltaSets: number;
}

export interface MonthlyComparisonVerdict {
  status: 'improved' | 'steady' | 'declined' | 'no_previous';
  score: number; // 0..100
  headline: string;
  highlights: string[];
  watchouts: string[];
}

export interface MonthlyComparisonReport {
  year: number;
  monthIndex: number;
  monthLabel: string;
  previousYear: number;
  previousMonthIndex: number;
  previousMonthLabel: string;
  previousScopeLabel: string;
  isCurrentMonthInProgress: boolean;
  cutoffDay: number;
  comparisonMode: 'same_pace' | 'full';
  hasCurrentData: boolean;
  hasPreviousData: boolean;
  metrics: {
    activeDays: ComparisonMetric;
    totalSessions: ComparisonMetric;
    strengthSessions: ComparisonMetric;
    totalVolumeKg: ComparisonMetric;
    totalSets: ComparisonMetric;
    totalReps: ComparisonMetric;
    avgVolumePerSessionKg: ComparisonMetric;
    garminMinutes: ComparisonMetric;
    garminDistanceKm: ComparisonMetric;
    prsCount: ComparisonMetric;
  };
  topImprovedExercises: ExerciseMonthlyDelta[];
  watchExercises: ExerciseMonthlyDelta[];
  muscleDeltas: MuscleMonthlyDelta[];
  verdict: MonthlyComparisonVerdict;
}

export interface WeightEquivalency {
  tierLabel: string;
  tierWeightKg: number;
  count: number;
  headline: string;
  secondaryText: string;
  iconKey: EquivalencyIconKey;
}

export interface AthleteArchetype {
  title: string;
  subtitle: string;
  badgeLabel: string;
  iconKey: 'dumbbell' | 'flame' | 'activity' | 'trophy' | 'target';
}

export interface WrappedExerciseStat {
  name: string;
  muscleGroup: string;
  sessions: number;
  sets: number;
  reps: number;
  volumeKg: number;
  maxWeightKg: number;
  best1RMKg: number;
}

export interface WrappedMuscleStat {
  muscleGroup: string;
  volumeKg: number;
  sets: number;
  pct: number;
}

export interface WrappedStrengthJump {
  exerciseTitle: string;
  muscleGroup: string;
  start1RMKg: number;
  peak1RMKg: number;
  deltaKg: number;
  deltaPct: number;
}

export interface WrappedData {
  mode: 'annual' | 'monthly';
  year: number;
  monthIndex?: number;
  periodTitle: string;
  periodSubtitle: string;
  hasData: boolean;
  totalSessions: number;
  strengthSessions: number;
  garminSessions: number;
  activeDays: number;
  totalVolumeKg: number;
  totalTonnes: number;
  totalSets: number;
  totalReps: number;
  estimatedTotalHours: number;
  garminHours: number;
  garminDistanceKm: number;
  totalCaloriesKcal: number;
  avgVolumePerSessionKg: number;
  weightEquivalency: WeightEquivalency;
  archetype: AthleteArchetype;
  topMuscle: WrappedMuscleStat | null;
  muscleDistribution: WrappedMuscleStat[];
  topExercises: WrappedExerciseStat[];
  heaviestLift: {
    exerciseTitle: string;
    weightKg: number;
    reps: number;
    date: string;
  } | null;
  topPRs: PersonalRecordItem[];
  biggestStrengthJump: WrappedStrengthJump | null;
  longestStreakDays: number;
  favoriteWeekday: {
    label: string;
    sessions: number;
  } | null;
  bestPeriodUnit: {
    label: string;
    sessions: number;
    volumeKg: number;
  } | null;
  monthlyRhythm: {
    label: string;
    sessions: number;
    volumeKg: number;
  }[];
  vsPrevious: {
    hasPreviousData: boolean;
    previousLabel: string;
    volumeDeltaPct: number | null;
    sessionsDeltaPct: number | null;
    avgVolumeDeltaPct: number | null;
    previousVolumeKg: number;
    previousSessions: number;
    currentAvgVolumeKg: number;
    previousAvgVolumeKg: number;
  };
}

function getTodayIsoLocal(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseIsoDay(iso: string): Date {
  const [y, m, d] = iso.split('-').map((v) => parseInt(v, 10));
  return new Date(y, (m || 1) - 1, d || 1, 12, 0, 0, 0);
}

function buildComparisonMetric(current: number, previous: number): ComparisonMetric {
  const cur = Math.round(current * 10) / 10;
  const prev = Math.round(previous * 10) / 10;
  const deltaAbs = Math.round((cur - prev) * 10) / 10;
  const deltaPct = prev > 0 ? Math.round(((cur - prev) / prev) * 1000) / 10 : null;
  return { current: cur, previous: prev, deltaAbs, deltaPct };
}

interface RangeAggregate {
  activeDays: number;
  totalSessions: number;
  strengthSessions: number;
  garminSessions: number;
  totalVolumeKg: number;
  totalSets: number;
  totalReps: number;
  garminMinutes: number;
  garminDistanceKm: number;
  caloriesKcal: number;
  prsCount: number;
  exerciseStats: Map<
    string,
    {
      name: string;
      muscleGroup: string;
      sessions: number;
      sets: number;
      reps: number;
      volumeKg: number;
      maxWeightKg: number;
      best1RMKg: number;
    }
  >;
  muscleStats: Map<string, { volumeKg: number; sets: number }>;
}

function aggregateRange(
  daySessionsMap: Record<string, DaySessionsBundle>,
  startIso: string,
  endIso: string,
): RangeAggregate {
  let activeDays = 0;
  let strengthSessions = 0;
  let garminSessions = 0;
  let totalVolumeKg = 0;
  let totalSets = 0;
  let totalReps = 0;
  let garminMinutes = 0;
  let garminDistanceKm = 0;
  let caloriesKcal = 0;

  const exerciseStats = new Map<
    string,
    {
      name: string;
      muscleGroup: string;
      sessions: number;
      sets: number;
      reps: number;
      volumeKg: number;
      maxWeightKg: number;
      best1RMKg: number;
    }
  >();
  const muscleStats = new Map<string, { volumeKg: number; sets: number }>();

  const bestBeforeRange = new Map<string, number>();
  const bestInRange = new Map<string, number>();

  const sortedDates = Object.keys(daySessionsMap).sort();
  for (const date of sortedDates) {
    const bundle = daySessionsMap[date];
    if (!bundle) continue;

    if (date < startIso) {
      for (const s of bundle.strengthSessions) {
        for (const ex of s.exercises) {
          const key = ex.name.trim().toLowerCase();
          for (const set of ex.sets) {
            if (set.weightKg <= 0 || set.reps <= 0) continue;
            const e1rm = calculateEstimated1RM(set.weightKg, set.reps);
            const prev = bestBeforeRange.get(key) || 0;
            if (e1rm > prev) bestBeforeRange.set(key, e1rm);
          }
        }
      }
      continue;
    }

    if (date > endIso) continue;

    const dayHasSessions =
      bundle.strengthSessions.length > 0 || bundle.garminActivities.length > 0;
    if (dayHasSessions) activeDays += 1;

    for (const s of bundle.strengthSessions) {
      strengthSessions += 1;
      totalVolumeKg += s.totalVolumeKg;

      if (s.linkedGarminActivity) {
        garminMinutes += s.linkedGarminActivity.durationMinutes || 0;
        garminDistanceKm += s.linkedGarminActivity.distanceKm || 0;
        caloriesKcal += s.linkedGarminActivity.calories || 0;
      }

      const seenExInSession = new Set<string>();
      for (const ex of s.exercises) {
        const key = ex.name.trim().toLowerCase();
        const currentEx = exerciseStats.get(key) || {
          name: ex.name,
          muscleGroup: ex.muscleGroup || 'General',
          sessions: 0,
          sets: 0,
          reps: 0,
          volumeKg: 0,
          maxWeightKg: 0,
          best1RMKg: 0,
        };
        if (!seenExInSession.has(key)) {
          currentEx.sessions += 1;
          seenExInSession.add(key);
        }

        const mStat = muscleStats.get(ex.muscleGroup || 'General') || {
          volumeKg: 0,
          sets: 0,
        };

        for (const set of ex.sets) {
          totalSets += 1;
          totalReps += Math.max(0, set.reps || 0);
          currentEx.sets += 1;
          currentEx.reps += Math.max(0, set.reps || 0);

          const setVol = (set.weightKg || 0) * (set.reps || 0);
          currentEx.volumeKg += setVol;
          mStat.sets += 1;
          mStat.volumeKg += setVol;

          if (set.weightKg > currentEx.maxWeightKg) {
            currentEx.maxWeightKg = set.weightKg;
          }
          if (set.weightKg > 0 && set.reps > 0) {
            const e1rm = calculateEstimated1RM(set.weightKg, set.reps);
            if (e1rm > currentEx.best1RMKg) {
              currentEx.best1RMKg = e1rm;
            }
            const prevBestInRange = bestInRange.get(key) || 0;
            if (e1rm > prevBestInRange) {
              bestInRange.set(key, e1rm);
            }
          }
        }

        exerciseStats.set(key, currentEx);
        muscleStats.set(ex.muscleGroup || 'General', mStat);
      }
    }

    for (const act of bundle.garminActivities) {
      garminSessions += 1;
      garminMinutes += act.durationMinutes || 0;
      garminDistanceKm += act.distanceKm || 0;
      caloriesKcal += act.calories || 0;
    }
  }

  let prsCount = 0;
  bestInRange.forEach((peak, key) => {
    const prev = bestBeforeRange.get(key);
    if (prev !== undefined && peak > prev) {
      prsCount += 1;
    }
  });

  return {
    activeDays,
    totalSessions: strengthSessions + garminSessions,
    strengthSessions,
    garminSessions,
    totalVolumeKg: Math.round(totalVolumeKg),
    totalSets,
    totalReps,
    garminMinutes: Math.round(garminMinutes),
    garminDistanceKm: Math.round(garminDistanceKm * 10) / 10,
    caloriesKcal: Math.round(caloriesKcal),
    prsCount,
    exerciseStats,
    muscleStats,
  };
}

export function buildMonthlyComparison(
  daySessionsMap: Record<string, DaySessionsBundle>,
  year: number,
  monthIndex: number,
  mode: 'auto' | 'full' | 'same_pace' = 'auto',
  todayIsoInput?: string,
): MonthlyComparisonReport {
  const todayIso = todayIsoInput || getTodayIsoLocal();
  const todayDate = parseIsoDay(todayIso);
  const todayYear = todayDate.getFullYear();
  const todayMonth = todayDate.getMonth();
  const todayDay = todayDate.getDate();

  const prevMonthDate = new Date(year, monthIndex - 1, 1, 12, 0, 0, 0);
  const previousYear = prevMonthDate.getFullYear();
  const previousMonthIndex = prevMonthDate.getMonth();

  const daysInCurrMonth = new Date(year, monthIndex + 1, 0).getDate();
  const daysInPrevMonth = new Date(previousYear, previousMonthIndex + 1, 0).getDate();

  const isCurrentMonthInProgress =
    year === todayYear && monthIndex === todayMonth && todayDay < daysInPrevMonth;

  const comparisonMode: 'same_pace' | 'full' =
    mode === 'auto'
      ? isCurrentMonthInProgress
        ? 'same_pace'
        : 'full'
      : mode;

  const cutoffDay = isCurrentMonthInProgress
    ? Math.min(todayDay, daysInPrevMonth)
    : daysInCurrMonth;

  const currMonthPadded = String(monthIndex + 1).padStart(2, '0');
  const prevMonthPadded = String(previousMonthIndex + 1).padStart(2, '0');

  const currStartIso = `${year}-${currMonthPadded}-01`;
  const currEndDay = isCurrentMonthInProgress ? todayDay : daysInCurrMonth;
  const currEndIso = `${year}-${currMonthPadded}-${String(currEndDay).padStart(2, '0')}`;

  const prevStartIso = `${previousYear}-${prevMonthPadded}-01`;
  const prevEndDay =
    comparisonMode === 'same_pace' && isCurrentMonthInProgress
      ? Math.min(todayDay, daysInPrevMonth)
      : daysInPrevMonth;
  const prevEndIso = `${previousYear}-${prevMonthPadded}-${String(prevEndDay).padStart(2, '0')}`;

  const currAgg = aggregateRange(daySessionsMap, currStartIso, currEndIso);
  const prevAgg = aggregateRange(daySessionsMap, prevStartIso, prevEndIso);

  const currAvgPerSession =
    currAgg.strengthSessions > 0
      ? Math.round(currAgg.totalVolumeKg / currAgg.strengthSessions)
      : 0;
  const prevAvgPerSession =
    prevAgg.strengthSessions > 0
      ? Math.round(prevAgg.totalVolumeKg / prevAgg.strengthSessions)
      : 0;

  const metrics = {
    activeDays: buildComparisonMetric(currAgg.activeDays, prevAgg.activeDays),
    totalSessions: buildComparisonMetric(currAgg.totalSessions, prevAgg.totalSessions),
    strengthSessions: buildComparisonMetric(currAgg.strengthSessions, prevAgg.strengthSessions),
    totalVolumeKg: buildComparisonMetric(currAgg.totalVolumeKg, prevAgg.totalVolumeKg),
    totalSets: buildComparisonMetric(currAgg.totalSets, prevAgg.totalSets),
    totalReps: buildComparisonMetric(currAgg.totalReps, prevAgg.totalReps),
    avgVolumePerSessionKg: buildComparisonMetric(currAvgPerSession, prevAvgPerSession),
    garminMinutes: buildComparisonMetric(currAgg.garminMinutes, prevAgg.garminMinutes),
    garminDistanceKm: buildComparisonMetric(currAgg.garminDistanceKm, prevAgg.garminDistanceKm),
    prsCount: buildComparisonMetric(currAgg.prsCount, prevAgg.prsCount),
  };

  // Progresión por ejercicio (1RM estimado) frente al mes anterior
  const improvedList: ExerciseMonthlyDelta[] = [];
  const watchList: ExerciseMonthlyDelta[] = [];

  currAgg.exerciseStats.forEach((currEx, key) => {
    const prevEx = prevAgg.exerciseStats.get(key);
    if (!prevEx || currEx.best1RMKg <= 0 || prevEx.best1RMKg <= 0) return;

    const delta1RMKg = Math.round((currEx.best1RMKg - prevEx.best1RMKg) * 10) / 10;
    const delta1RMPct =
      Math.round(((currEx.best1RMKg - prevEx.best1RMKg) / prevEx.best1RMKg) * 1000) / 10;

    const entry: ExerciseMonthlyDelta = {
      exerciseTitle: currEx.name,
      muscleGroup: currEx.muscleGroup,
      currentBest1RMKg: currEx.best1RMKg,
      previousBest1RMKg: prevEx.best1RMKg,
      delta1RMKg,
      delta1RMPct,
      currentMaxWeightKg: currEx.maxWeightKg,
      previousMaxWeightKg: prevEx.maxWeightKg,
      currentVolumeKg: Math.round(currEx.volumeKg),
      previousVolumeKg: Math.round(prevEx.volumeKg),
    };

    if (delta1RMKg > 0) {
      improvedList.push(entry);
    } else {
      watchList.push(entry);
    }
  });

  improvedList.sort((a, b) => b.delta1RMKg - a.delta1RMKg || b.delta1RMPct - a.delta1RMPct);
  watchList.sort((a, b) => a.delta1RMKg - b.delta1RMKg);

  // Deltas por grupo muscular
  const allMuscles = new Set<string>([
    ...Array.from(currAgg.muscleStats.keys()),
    ...Array.from(prevAgg.muscleStats.keys()),
  ]);
  const muscleDeltas: MuscleMonthlyDelta[] = Array.from(allMuscles)
    .map((muscleGroup) => {
      const c = currAgg.muscleStats.get(muscleGroup) || { volumeKg: 0, sets: 0 };
      const p = prevAgg.muscleStats.get(muscleGroup) || { volumeKg: 0, sets: 0 };
      const currVol = Math.round(c.volumeKg);
      const prevVol = Math.round(p.volumeKg);
      const deltaPct =
        prevVol > 0 ? Math.round(((currVol - prevVol) / prevVol) * 1000) / 10 : null;
      return {
        muscleGroup,
        currentVolumeKg: currVol,
        previousVolumeKg: prevVol,
        currentSets: c.sets,
        previousSets: p.sets,
        deltaPct,
        deltaSets: c.sets - p.sets,
      };
    })
    .filter((m) => m.currentVolumeKg > 0 || m.previousVolumeKg > 0)
    .sort((a, b) => b.currentVolumeKg - a.currentVolumeKg || b.previousVolumeKg - a.previousVolumeKg);

  const hasCurrentData = currAgg.totalSessions > 0 || currAgg.totalVolumeKg > 0;
  const hasPreviousData = prevAgg.totalSessions > 0 || prevAgg.totalVolumeKg > 0;

  // Veredicto automático del mes
  let verdict: MonthlyComparisonVerdict;
  if (!hasPreviousData) {
    verdict = {
      status: 'no_previous',
      score: hasCurrentData ? 70 : 0,
      headline: hasCurrentData
        ? `${MONTH_NAMES_ES[monthIndex]} sienta tu línea base`
        : 'Sin entrenamientos registrados para comparar todavía',
      highlights: hasCurrentData
        ? [
            `Has completado ${currAgg.totalSessions} sesiones (${currAgg.activeDays} días activos) y ${currAgg.totalVolumeKg.toLocaleString('es-ES')} kg acumulados.`,
          ]
        : [],
      watchouts: [
        `No hay registros en ${MONTH_NAMES_ES[previousMonthIndex]} ${previousYear}; el próximo mes verás aquí todas las variaciones porcentuales.`,
      ],
    };
  } else {
    const highlights: string[] = [];
    const watchouts: string[] = [];
    let score = 50;

    const volPct = metrics.totalVolumeKg.deltaPct;
    const avgPct = metrics.avgVolumePerSessionKg.deltaPct;
    const sesDelta = metrics.totalSessions.deltaAbs;

    if (volPct !== null) {
      if (volPct >= 5) {
        score += 18;
        highlights.push(`Volumen total un +${volPct}% superior al periodo previo.`);
      } else if (volPct <= -10) {
        score -= 15;
        watchouts.push(`El volumen total bajó un ${volPct}% respecto al mes anterior.`);
      }
    }

    if (avgPct !== null) {
      if (avgPct >= 3) {
        score += 14;
        highlights.push(
          `Mayor densidad por sesión (+${avgPct}%, ${currAvgPerSession.toLocaleString('es-ES')} kg/sesión).`,
        );
      } else if (avgPct <= -8) {
        score -= 10;
        watchouts.push(`La media por sesión descendió un ${avgPct}%.`);
      }
    }

    if (improvedList.length > 0) {
      score += Math.min(18, improvedList.length * 5);
      const top = improvedList[0];
      highlights.push(
        `Subiste tu 1RM estimado en ${improvedList.length} ${
          improvedList.length === 1 ? 'ejercicio' : 'ejercicios'
        } (destaca ${top.exerciseTitle}: +${top.delta1RMKg} kg).`,
      );
    }

    if (sesDelta >= 1) {
      score += 8;
      highlights.push(`+${sesDelta} ${sesDelta === 1 ? 'sesión' : 'sesiones'} más frente al mismo tramo anterior.`);
    } else if (sesDelta <= -2) {
      score -= 10;
      watchouts.push(`${Math.abs(sesDelta)} sesiones menos frente al mes anterior.`);
    }

    if (currAgg.prsCount > 0) {
      score += Math.min(10, currAgg.prsCount * 4);
      highlights.push(`Batiste ${currAgg.prsCount} ${currAgg.prsCount === 1 ? 'récord personal' : 'récords personales'} de 1RM.`);
    }

    if (watchList.length > 0 && watchList[0].delta1RMKg < 0) {
      watchouts.push(
        `${watchList[0].exerciseTitle} bajó ${Math.abs(watchList[0].delta1RMKg)} kg de 1RM estimado; revisa descanso o técnica.`,
      );
    }

    const clampedScore = Math.max(15, Math.min(100, Math.round(score)));
    const status: MonthlyComparisonVerdict['status'] =
      clampedScore >= 60 ? 'improved' : clampedScore >= 44 ? 'steady' : 'declined';

    const headline =
      status === 'improved'
        ? `Mejora clara respecto a ${MONTH_NAMES_ES[previousMonthIndex]}`
        : status === 'steady'
          ? `Rendimiento consolidado frente a ${MONTH_NAMES_ES[previousMonthIndex]}`
          : `Mes de menor carga respecto a ${MONTH_NAMES_ES[previousMonthIndex]}`;

    if (highlights.length === 0) {
      highlights.push(
        `Mantuviste ${currAgg.totalSessions} sesiones activas y ${currAgg.totalSets} series completadas.`,
      );
    }

    verdict = {
      status,
      score: clampedScore,
      headline,
      highlights,
      watchouts,
    };
  }

  const monthLabel = `${MONTH_NAMES_ES[monthIndex]} ${year}`;
  const previousMonthLabel = `${MONTH_NAMES_ES[previousMonthIndex]} ${previousYear}`;
  const previousScopeLabel =
    comparisonMode === 'same_pace' && isCurrentMonthInProgress
      ? `1–${prevEndDay} ${SHORT_MONTHS_ES[previousMonthIndex]} ${previousYear}`
      : previousMonthLabel;

  return {
    year,
    monthIndex,
    monthLabel,
    previousYear,
    previousMonthIndex,
    previousMonthLabel,
    previousScopeLabel,
    isCurrentMonthInProgress,
    cutoffDay,
    comparisonMode,
    hasCurrentData,
    hasPreviousData,
    metrics,
    topImprovedExercises: improvedList.slice(0, 5),
    watchExercises: watchList.slice(0, 4),
    muscleDeltas,
    verdict,
  };
}

interface WeightTier {
  weightKg: number;
  label: string;
  pluralLabel: string;
  iconKey: EquivalencyIconKey;
}

const WEIGHT_EQUIVALENCY_TIERS: WeightTier[] = [
  { weightKg: 190, label: 'Motocicleta deportiva', pluralLabel: 'Motocicletas deportivas', iconKey: 'bike' },
  { weightKg: 1400, label: 'Coche compacto', pluralLabel: 'Coches compactos', iconKey: 'car' },
  { weightKg: 2500, label: 'Pickup 4x4', pluralLabel: 'Pickups 4x4', iconKey: 'truck' },
  { weightKg: 6000, label: 'Elefante Africano', pluralLabel: 'Elefantes Africanos', iconKey: 'mountain' },
  { weightKg: 8000, label: 'T-Rex adulto', pluralLabel: 'T-Rex adultos', iconKey: 'flame' },
  { weightKg: 18000, label: 'Camión de bomberos', pluralLabel: 'Camiones de bomberos', iconKey: 'truck' },
  { weightKg: 45000, label: 'Tanque de combate', pluralLabel: 'Tanques de combate', iconKey: 'shield' },
  { weightKg: 80000, label: 'Avión Boeing 737', pluralLabel: 'Aviones Boeing 737', iconKey: 'plane' },
  { weightKg: 140000, label: 'Ballena Azul', pluralLabel: 'Ballenas Azules', iconKey: 'waves' },
  { weightKg: 225000, label: 'Estatua de la Libertad', pluralLabel: 'Estatuas de la Libertad', iconKey: 'landmark' },
  { weightKg: 420000, label: 'Estación Espacial Internacional', pluralLabel: 'Estaciones Espaciales', iconKey: 'rocket' },
];

export function resolveWeightEquivalency(totalVolumeKg: number): WeightEquivalency {
  const safeKg = Math.max(0, Math.round(totalVolumeKg));
  if (safeKg <= 0) {
    return {
      tierLabel: 'Motocicleta deportiva',
      tierWeightKg: 190,
      count: 0,
      headline: '0 Motocicletas deportivas',
      secondaryText: 'Registra tu primera sesión con peso para desbloquear tu equivalencia física.',
      iconKey: 'bike',
    };
  }

  let selectedIdx = 0;
  for (let i = 0; i < WEIGHT_EQUIVALENCY_TIERS.length; i++) {
    if (safeKg >= WEIGHT_EQUIVALENCY_TIERS[i].weightKg) {
      selectedIdx = i;
    } else {
      break;
    }
  }

  const tier = WEIGHT_EQUIVALENCY_TIERS[selectedIdx];
  const count = Math.max(0.1, Math.round((safeKg / tier.weightKg) * 10) / 10);
  const countFormatted = count.toLocaleString('es-ES', {
    minimumFractionDigits: count % 1 === 0 ? 0 : 1,
    maximumFractionDigits: 1,
  });

  const secondaryTier =
    selectedIdx >= 2
      ? WEIGHT_EQUIVALENCY_TIERS[selectedIdx - 2]
      : WEIGHT_EQUIVALENCY_TIERS[Math.min(WEIGHT_EQUIVALENCY_TIERS.length - 1, selectedIdx + 1)];
  const secondaryCount = Math.max(0.1, Math.round((safeKg / secondaryTier.weightKg) * 10) / 10);

  return {
    tierLabel: tier.label,
    tierWeightKg: tier.weightKg,
    count,
    headline: `${countFormatted} ${count === 1 ? tier.label : tier.pluralLabel}`,
    secondaryText: `Equivale también a ${secondaryCount.toLocaleString('es-ES', {
      maximumFractionDigits: 1,
    })} ${secondaryCount === 1 ? secondaryTier.label : secondaryTier.pluralLabel} (${tier.weightKg.toLocaleString('es-ES')} kg c/u).`,
    iconKey: tier.iconKey,
  };
}

function resolveAthleteArchetype(
  strengthSessions: number,
  garminSessions: number,
  activeDays: number,
  longestStreakDays: number,
  totalTonnes: number,
): AthleteArchetype {
  const total = strengthSessions + garminSessions;
  if (total === 0) {
    return {
      title: 'En Preparación',
      subtitle: 'Sincroniza o completa tus sesiones para perfilar tu estilo de entrenamiento.',
      badgeLabel: 'Sin sesiones',
      iconKey: 'target',
    };
  }

  if (strengthSessions > 0 && garminSessions > 0 && garminSessions >= Math.max(2, Math.floor(total * 0.3))) {
    return {
      title: 'Atleta Híbrido',
      subtitle: 'Combinas hierro de gimnasio con resistencia y control cardiovascular en Garmin.',
      badgeLabel: 'Fuerza + Cardio',
      iconKey: 'activity',
    };
  }

  if (longestStreakDays >= 7 || activeDays >= 16) {
    return {
      title: 'Consistencia Imparable',
      subtitle: 'Tu regularidad semana tras semana marca la diferencia a largo plazo.',
      badgeLabel: 'Alta Disciplina',
      iconKey: 'flame',
    };
  }

  if (totalTonnes >= 120) {
    return {
      title: 'Arquitecto del Tonelaje',
      subtitle: 'Mueves cargas pesadas acumulando un volumen sobresaliente bloque a bloque.',
      badgeLabel: 'Volumen Alto',
      iconKey: 'trophy',
    };
  }

  return {
    title: 'Fuerza Pura',
    subtitle: 'Enfoque directo en sobrecarga progresiva, técnica y trabajo efectivo bajo barra.',
    badgeLabel: 'Especialista Fuerza',
    iconKey: 'dumbbell',
  };
}

export function buildWrappedData(
  daySessionsMap: Record<string, DaySessionsBundle>,
  options: {
    mode: 'annual' | 'monthly';
    year: number;
    monthIndex?: number;
    todayIso?: string;
  },
): WrappedData {
  const todayIso = options.todayIso || getTodayIsoLocal();
  const mode = options.mode;
  const year = options.year;
  const monthIndex = options.monthIndex ?? new Date().getMonth();

  let startIso = `${year}-01-01`;
  let endIso = `${year}-12-31`;
  let prevStartIso = `${year - 1}-01-01`;
  let prevEndIso = `${year - 1}-12-31`;
  let periodTitle = `Resumen ${year}`;
  let periodSubtitle = `Tu año completo en IronSync (${year})`;
  let previousLabel = `${year - 1}`;

  if (mode === 'monthly') {
    const mm = String(monthIndex + 1).padStart(2, '0');
    const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
    startIso = `${year}-${mm}-01`;
    endIso = `${year}-${mm}-${String(daysInMonth).padStart(2, '0')}`;

    const prevDate = new Date(year, monthIndex - 1, 1, 12, 0, 0, 0);
    const py = prevDate.getFullYear();
    const pm = prevDate.getMonth();
    const pmm = String(pm + 1).padStart(2, '0');
    const prevDays = new Date(py, pm + 1, 0).getDate();
    prevStartIso = `${py}-${pmm}-01`;
    prevEndIso = `${py}-${pmm}-${String(prevDays).padStart(2, '0')}`;

    periodTitle = `${MONTH_NAMES_ES[monthIndex]} ${year}`;
    periodSubtitle = `Resumen mensual de ${MONTH_NAMES_ES[monthIndex]} ${year}`;
    previousLabel = `${MONTH_NAMES_ES[pm]} ${py}`;
  }

  if (endIso > todayIso) {
    endIso = todayIso >= startIso ? todayIso : endIso;
  }

  const agg = aggregateRange(daySessionsMap, startIso, endIso);
  const prevAgg = aggregateRange(daySessionsMap, prevStartIso, prevEndIso);

  // Duración total estimada (Garmin/vinculado + ~2.4 min por serie de fuerza no vinculada)
  let explicitMinutes = 0;
  let unlinkedStrengthSets = 0;
  let heaviestLift: WrappedData['heaviestLift'] = null;
  const weekdayCounts = new Map<number, number>();
  const activeDates: string[] = [];

  const first1RMInPeriod = new Map<string, { title: string; muscle: string; val: number }>();
  const peak1RMInPeriod = new Map<string, { title: string; muscle: string; val: number }>();
  const prePeriodBest1RM = new Map<string, number>();

  const rhythmBuckets =
    mode === 'annual'
      ? SHORT_MONTHS_ES.map((label) => ({ label, sessions: 0, volumeKg: 0 }))
      : [1, 2, 3, 4, 5].map((w) => ({ label: `Sem ${w}`, sessions: 0, volumeKg: 0 }));

  const prCandidates = new Map<
    string,
    {
      exerciseTitle: string;
      muscleGroup: string;
      maxWeightKg: number;
      repsAtMax: number;
      estimated1RMKg: number;
      achievedAt: string;
    }
  >();

  const sortedDates = Object.keys(daySessionsMap).sort();
  for (const date of sortedDates) {
    const bundle = daySessionsMap[date];
    if (!bundle) continue;

    if (date < startIso) {
      for (const s of bundle.strengthSessions) {
        for (const ex of s.exercises) {
          const key = ex.name.trim().toLowerCase();
          for (const set of ex.sets) {
            if (set.weightKg <= 0 || set.reps <= 0) continue;
            const e1rm = calculateEstimated1RM(set.weightKg, set.reps);
            const prev = prePeriodBest1RM.get(key) || 0;
            if (e1rm > prev) prePeriodBest1RM.set(key, e1rm);
          }
        }
      }
      continue;
    }

    if (date > endIso) continue;

    const sessionsOnDate = bundle.strengthSessions.length + bundle.garminActivities.length;
    if (sessionsOnDate > 0) {
      activeDates.push(date);
      const parsed = parseIsoDay(date);
      const monIdx = (parsed.getDay() + 6) % 7;
      weekdayCounts.set(monIdx, (weekdayCounts.get(monIdx) || 0) + sessionsOnDate);

      const bucketIdx =
        mode === 'annual'
          ? Math.max(0, Math.min(11, parsed.getMonth()))
          : Math.min(4, Math.floor((parsed.getDate() - 1) / 7));
      rhythmBuckets[bucketIdx].sessions += sessionsOnDate;
    }

    for (const s of bundle.strengthSessions) {
      const parsed = parseIsoDay(date);
      const bucketIdx =
        mode === 'annual'
          ? Math.max(0, Math.min(11, parsed.getMonth()))
          : Math.min(4, Math.floor((parsed.getDate() - 1) / 7));
      rhythmBuckets[bucketIdx].volumeKg += Math.round(s.totalVolumeKg);

      if (s.linkedGarminActivity?.durationMinutes) {
        explicitMinutes += s.linkedGarminActivity.durationMinutes;
      } else {
        unlinkedStrengthSets += s.totalSets;
      }

      for (const ex of s.exercises) {
        const key = ex.name.trim().toLowerCase();
        for (const set of ex.sets) {
          if (set.weightKg > 0 && set.reps > 0) {
            if (
              !heaviestLift ||
              set.weightKg > heaviestLift.weightKg ||
              (set.weightKg === heaviestLift.weightKg && set.reps > heaviestLift.reps)
            ) {
              heaviestLift = {
                exerciseTitle: ex.name,
                weightKg: set.weightKg,
                reps: set.reps,
                date,
              };
            }

            const e1rm = calculateEstimated1RM(set.weightKg, set.reps);
            if (!first1RMInPeriod.has(key)) {
              first1RMInPeriod.set(key, {
                title: ex.name,
                muscle: ex.muscleGroup || 'General',
                val: e1rm,
              });
            }
            const currPeak = peak1RMInPeriod.get(key);
            if (!currPeak || e1rm > currPeak.val) {
              peak1RMInPeriod.set(key, {
                title: ex.name,
                muscle: ex.muscleGroup || 'General',
                val: e1rm,
              });
            }

            const existingPr = prCandidates.get(key);
            if (
              !existingPr ||
              e1rm > existingPr.estimated1RMKg ||
              (e1rm === existingPr.estimated1RMKg && set.weightKg > existingPr.maxWeightKg)
            ) {
              prCandidates.set(key, {
                exerciseTitle: ex.name,
                muscleGroup: ex.muscleGroup || 'General',
                maxWeightKg: set.weightKg,
                repsAtMax: set.reps,
                estimated1RMKg: Math.round(e1rm * 10) / 10,
                achievedAt: date,
              });
            }
          }
        }
      }
    }

    for (const act of bundle.garminActivities) {
      explicitMinutes += act.durationMinutes || 0;
    }
  }

  // Mayor racha consecutiva de días activos
  activeDates.sort();
  let longestStreakDays = 0;
  let runningStreak = 0;
  let prevDay: Date | null = null;
  for (const iso of activeDates) {
    const d = parseIsoDay(iso);
    if (prevDay) {
      const diffDays = Math.round((d.getTime() - prevDay.getTime()) / (1000 * 60 * 60 * 24));
      runningStreak = diffDays === 1 ? runningStreak + 1 : 1;
    } else {
      runningStreak = 1;
    }
    if (runningStreak > longestStreakDays) longestStreakDays = runningStreak;
    prevDay = d;
  }

  // Día favorito de la semana
  let favoriteWeekday: WrappedData['favoriteWeekday'] = null;
  weekdayCounts.forEach((sessions, idx) => {
    if (!favoriteWeekday || sessions > favoriteWeekday.sessions) {
      favoriteWeekday = { label: WEEKDAYS_MON_FIRST[idx] || 'Lunes', sessions };
    }
  });

  // Mejor mes (anual) o mejor semana (mensual)
  let bestPeriodUnit: WrappedData['bestPeriodUnit'] = null;
  for (let i = 0; i < rhythmBuckets.length; i++) {
    const b = rhythmBuckets[i];
    if (b.sessions === 0 && b.volumeKg === 0) continue;
    const displayLabel = mode === 'annual' ? MONTH_NAMES_ES[i] : b.label;
    if (
      !bestPeriodUnit ||
      b.volumeKg > bestPeriodUnit.volumeKg ||
      (b.volumeKg === bestPeriodUnit.volumeKg && b.sessions > bestPeriodUnit.sessions)
    ) {
      bestPeriodUnit = {
        label: displayLabel,
        sessions: b.sessions,
        volumeKg: b.volumeKg,
      };
    }
  }

  // Mayor salto de fuerza (1RM estimado)
  let biggestStrengthJump: WrappedStrengthJump | null = null;
  peak1RMInPeriod.forEach((peakInfo, key) => {
    const baseline = prePeriodBest1RM.get(key) ?? first1RMInPeriod.get(key)?.val;
    if (!baseline || baseline <= 0 || peakInfo.val <= baseline) return;
    const deltaKg = Math.round((peakInfo.val - baseline) * 10) / 10;
    const deltaPct = Math.round(((peakInfo.val - baseline) / baseline) * 1000) / 10;
    if (!biggestStrengthJump || deltaKg > biggestStrengthJump.deltaKg) {
      biggestStrengthJump = {
        exerciseTitle: peakInfo.title,
        muscleGroup: peakInfo.muscle,
        start1RMKg: Math.round(baseline * 10) / 10,
        peak1RMKg: Math.round(peakInfo.val * 10) / 10,
        deltaKg,
        deltaPct,
      };
    }
  });

  // Reparto muscular Top 6
  const totalMuscleVol = Math.max(
    1,
    Array.from(agg.muscleStats.values()).reduce((sum, item) => sum + item.volumeKg, 0),
  );
  const muscleDistribution: WrappedMuscleStat[] = Array.from(agg.muscleStats.entries())
    .map(([muscleGroup, val]) => ({
      muscleGroup,
      volumeKg: Math.round(val.volumeKg),
      sets: val.sets,
      pct: Math.round((val.volumeKg / totalMuscleVol) * 100),
    }))
    .filter((m) => m.sets > 0 || m.volumeKg > 0)
    .sort((a, b) => b.volumeKg - a.volumeKg || b.sets - a.sets)
    .slice(0, 6);

  // Top 5 ejercicios
  const topExercises: WrappedExerciseStat[] = Array.from(agg.exerciseStats.values())
    .map((ex) => ({
      name: ex.name,
      muscleGroup: ex.muscleGroup,
      sessions: ex.sessions,
      sets: ex.sets,
      reps: ex.reps,
      volumeKg: Math.round(ex.volumeKg),
      maxWeightKg: ex.maxWeightKg,
      best1RMKg: Math.round(ex.best1RMKg * 10) / 10,
    }))
    .sort((a, b) => b.volumeKg - a.volumeKg || b.sets - a.sets)
    .slice(0, 5);

  // Top 4 PRs del periodo
  const topPRs: PersonalRecordItem[] = Array.from(prCandidates.entries())
    .map(([key, item]) => {
      const prevBest = prePeriodBest1RM.get(key) ?? null;
      const delta =
        prevBest !== null && item.estimated1RMKg > prevBest
          ? Math.round((item.estimated1RMKg - prevBest) * 10) / 10
          : null;
      return {
        id: `${key}-${item.achievedAt}`,
        exerciseTitle: item.exerciseTitle,
        muscleGroup: item.muscleGroup,
        maxWeightKg: item.maxWeightKg,
        repsAtMax: item.repsAtMax,
        estimated1RMKg: item.estimated1RMKg,
        previousBest1RMKg: prevBest,
        delta1RMKg: delta,
        achievedAt: item.achievedAt,
        relativeStrengthRatio: null,
      };
    })
    .sort((a, b) => (b.delta1RMKg || 0) - (a.delta1RMKg || 0) || b.estimated1RMKg - a.estimated1RMKg)
    .slice(0, 4);

  const totalTonnes = Math.round((agg.totalVolumeKg / 1000) * 10) / 10;
  const totalMinutes = explicitMinutes + unlinkedStrengthSets * 2.4;
  const estimatedTotalHours = Math.round((totalMinutes / 60) * 10) / 10;
  const garminHours = Math.round((agg.garminMinutes / 60) * 10) / 10;
  const avgVolumePerSessionKg =
    agg.strengthSessions > 0 ? Math.round(agg.totalVolumeKg / agg.strengthSessions) : 0;

  const prevAvgVol =
    prevAgg.strengthSessions > 0
      ? Math.round(prevAgg.totalVolumeKg / prevAgg.strengthSessions)
      : 0;
  const hasPreviousData = prevAgg.totalSessions > 0 || prevAgg.totalVolumeKg > 0;

  const pctDelta = (curr: number, prev: number): number | null =>
    prev > 0 ? Math.round(((curr - prev) / prev) * 1000) / 10 : null;

  return {
    mode,
    year,
    monthIndex: mode === 'monthly' ? monthIndex : undefined,
    periodTitle,
    periodSubtitle,
    hasData: agg.totalSessions > 0 || agg.totalVolumeKg > 0,
    totalSessions: agg.totalSessions,
    strengthSessions: agg.strengthSessions,
    garminSessions: agg.garminSessions,
    activeDays: agg.activeDays,
    totalVolumeKg: agg.totalVolumeKg,
    totalTonnes,
    totalSets: agg.totalSets,
    totalReps: agg.totalReps,
    estimatedTotalHours,
    garminHours,
    garminDistanceKm: agg.garminDistanceKm,
    totalCaloriesKcal: agg.caloriesKcal,
    avgVolumePerSessionKg,
    weightEquivalency: resolveWeightEquivalency(agg.totalVolumeKg),
    archetype: resolveAthleteArchetype(
      agg.strengthSessions,
      agg.garminSessions,
      agg.activeDays,
      longestStreakDays,
      totalTonnes,
    ),
    topMuscle: muscleDistribution[0] || null,
    muscleDistribution,
    topExercises,
    heaviestLift,
    topPRs,
    biggestStrengthJump,
    longestStreakDays,
    favoriteWeekday,
    bestPeriodUnit,
    monthlyRhythm:
      mode === 'monthly'
        ? rhythmBuckets.filter((b, idx) => idx < 4 || b.sessions > 0 || b.volumeKg > 0)
        : rhythmBuckets,
    vsPrevious: {
      hasPreviousData,
      previousLabel,
      volumeDeltaPct: pctDelta(agg.totalVolumeKg, prevAgg.totalVolumeKg),
      sessionsDeltaPct: pctDelta(agg.totalSessions, prevAgg.totalSessions),
      avgVolumeDeltaPct: pctDelta(avgVolumePerSessionKg, prevAvgVol),
      previousVolumeKg: prevAgg.totalVolumeKg,
      previousSessions: prevAgg.totalSessions,
      currentAvgVolumeKg: avgVolumePerSessionKg,
      previousAvgVolumeKg: prevAvgVol,
    },
  };
}
