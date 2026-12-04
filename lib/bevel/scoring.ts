import type {
  BevelUserProfile,
  DailyMetrics,
  HealthMonitorItem,
  HealthVitalFlag,
  IntradayPoint,
  NapLog,
  PersonalBaseline,
  SleepStages,
  VitalSnapshot,
  WorkoutLog,
} from './types';

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function mean(arr: number[]): number {
  if (arr.length === 0) return 0;
  return arr.reduce((sum, n) => sum + n, 0) / arr.length;
}

function stdDev(arr: number[], avg: number, floor: number): number {
  if (arr.length < 2) return floor;
  const variance = arr.reduce((sum, n) => sum + (n - avg) ** 2, 0) / arr.length;
  return Math.max(floor, Math.sqrt(variance));
}

export function computePersonalBaseline(days: DailyMetrics[]): PersonalBaseline {
  if (days.length === 0) {
    return {
      hrvMean: 58,
      hrvStd: 9,
      rhrMean: 53,
      rhrStd: 3,
      respMean: 14.5,
      respStd: 0.9,
      spo2Mean: 97.8,
      spo2Std: 0.8,
      tempMean: 0,
      tempStd: 0.25,
      sleepMeanMin: 450,
      recoveryMean: 72,
      strainMean: 54,
    };
  }

  const hrvs = days.map((d) => d.vitals.hrvMs);
  const rhrs = days.map((d) => d.vitals.rhrBpm);
  const resps = days.map((d) => d.vitals.respRate);
  const spo2s = days.map((d) => d.vitals.spo2Pct);
  const temps = days.map((d) => d.vitals.skinTempDeltaC);

  const hrvMean = mean(hrvs);
  const rhrMean = mean(rhrs);
  const respMean = mean(resps);
  const spo2Mean = mean(spo2s);
  const tempMean = mean(temps);

  return {
    hrvMean: Math.round(hrvMean * 10) / 10,
    hrvStd: stdDev(hrvs, hrvMean, 6),
    rhrMean: Math.round(rhrMean * 10) / 10,
    rhrStd: stdDev(rhrs, rhrMean, 2.2),
    respMean: Math.round(respMean * 10) / 10,
    respStd: stdDev(resps, respMean, 0.7),
    spo2Mean: Math.round(spo2Mean * 10) / 10,
    spo2Std: stdDev(spo2s, spo2Mean, 0.7),
    tempMean: Math.round(tempMean * 100) / 100,
    tempStd: stdDev(temps, tempMean, 0.22),
    sleepMeanMin: Math.round(mean(days.map((d) => d.sleep.totalSleepMin))),
    recoveryMean: Math.round(mean(days.map((d) => d.recoveryScore))),
    strainMean: Math.round(mean(days.map((d) => d.strainScore))),
  };
}

export function calculateSleepScore(sleep: SleepStages, sleepGoalMin: number): number {
  const goal = Math.max(300, sleepGoalMin);
  const durationRatio = clamp(sleep.totalSleepMin / goal, 0, 1.08);
  const durationPts = clamp(durationRatio * 45, 0, 45);

  const efficiencyNorm = clamp((sleep.efficiencyPct - 70) / 28, 0, 1);
  const efficiencyPts = efficiencyNorm * 20;

  const restorativePct =
    sleep.totalSleepMin > 0 ? (sleep.deepMin + sleep.remMin) / sleep.totalSleepMin : 0.35;
  const restorativeNorm = clamp(restorativePct / 0.44, 0, 1);
  const restorativePts = restorativeNorm * 25;

  const disturbancePenalty = clamp(sleep.disturbances * 1.4, 0, 10);
  const continuityPts = 10 - disturbancePenalty;

  return Math.round(clamp(durationPts + efficiencyPts + restorativePts + continuityPts, 12, 99));
}

export function getRecoveryStatus(score: number): 'optimal' | 'moderate' | 'low' {
  if (score >= 67) return 'optimal';
  if (score >= 34) return 'moderate';
  return 'low';
}

export function calculateRecoveryScore(
  vitals: VitalSnapshot,
  sleepScore: number,
  baseline: PersonalBaseline
): {
  score: number;
  status: 'optimal' | 'moderate' | 'low';
  hrvDeltaMs: number;
  rhrDeltaBpm: number;
  hrvContribution: number;
  rhrContribution: number;
  sleepContribution: number;
} {
  const hrvZ = clamp((vitals.hrvMs - baseline.hrvMean) / baseline.hrvStd, -2.5, 2.5);
  const rhrZ = clamp((baseline.rhrMean - vitals.rhrBpm) / baseline.rhrStd, -2.5, 2.5);
  const sleepNorm = clamp((sleepScore - 70) / 25, -1.8, 1.4);

  const compositeZ = hrvZ * 0.55 + rhrZ * 0.3 + sleepNorm * 0.28;
  const raw = 66 + compositeZ * 16.5;

  const tempPenalty = vitals.skinTempDeltaC > 0.6 ? (vitals.skinTempDeltaC - 0.6) * 12 : 0;
  const spo2Penalty = vitals.spo2Pct < 95 ? (95 - vitals.spo2Pct) * 4 : 0;

  const score = Math.round(clamp(raw - tempPenalty - spo2Penalty, 5, 99));

  return {
    score,
    status: getRecoveryStatus(score),
    hrvDeltaMs: Math.round((vitals.hrvMs - baseline.hrvMean) * 10) / 10,
    rhrDeltaBpm: Math.round((vitals.rhrBpm - baseline.rhrMean) * 10) / 10,
    hrvContribution: Math.round(clamp(50 + hrvZ * 20, 5, 99)),
    rhrContribution: Math.round(clamp(50 + rhrZ * 20, 5, 99)),
    sleepContribution: sleepScore,
  };
}

export function estimateWorkoutStrain(
  durationMin: number,
  avgHr: number,
  maxHr: number,
  rhr: number
): number {
  const hrReserve = Math.max(40, maxHr - rhr);
  const intensity = clamp((avgHr - rhr) / hrReserve, 0.18, 1.0);
  const trimp = durationMin * intensity * 0.64 * Math.exp(1.92 * intensity);
  return Math.round(clamp(trimp * 0.36, 2, 72));
}

export function calculateTargetStrain(recoveryScore: number): { min: number; max: number } {
  if (recoveryScore >= 75) return { min: 58, max: 82 };
  if (recoveryScore >= 60) return { min: 45, max: 68 };
  if (recoveryScore >= 40) return { min: 30, max: 50 };
  return { min: 15, max: 32 };
}

export function calculateStrainScore(
  workouts: WorkoutLog[],
  activeKcal: number,
  maxHr: number,
  rhr: number
): number {
  const workoutLoad = workouts.reduce((sum, w) => {
    const contrib =
      w.strainContribution > 0
        ? w.strainContribution
        : estimateWorkoutStrain(w.durationMin, w.avgHr, maxHr, rhr);
    return sum + contrib;
  }, 0);

  const neatLoad = clamp(activeKcal / 48, 0, 26);
  const totalRaw = workoutLoad + neatLoad;

  const score = 100 * (1 - Math.exp(-totalRaw / 52));
  return Math.round(clamp(score, 4, 99));
}

export function simulateEnergyBank(
  recoveryScore: number,
  sleepScore: number,
  intraday: IntradayPoint[],
  workouts: WorkoutLog[],
  naps: NapLog[],
  currentHour = 19.5
): {
  points: IntradayPoint[];
  energyCurrent: number;
  energyPeak: number;
  energyRecharged: number;
  energyDrained: number;
} {
  const morningPeak = Math.round(clamp(recoveryScore * 0.68 + sleepScore * 0.32, 35, 99));
  let energy = Math.max(24, morningPeak - 34);

  const workoutHours = workouts.map((w) => {
    const [hh, mm] = w.startTime.split(':').map(Number);
    const start = (hh || 17) + (mm || 0) / 60;
    const end = start + w.durationMin / 60;
    return { start, end, strain: w.strainContribution };
  });

  const napHours = naps.map((n) => {
    const [hh, mm] = n.startTime.split(':').map(Number);
    const start = (hh || 14) + (mm || 0) / 60;
    const end = start + n.durationMin / 60;
    return { start, end, boost: n.quality === 'restorative' ? 10 : 6 };
  });

  let recharged = 0;
  let drained = 0;

  const updated = intraday.map((pt) => {
    let delta = 0;
    if (pt.hour < 7.0) {
      const targetStep = (morningPeak - energy) / Math.max(1, (7.0 - pt.hour) * 2);
      delta = Math.max(0.8, targetStep);
      recharged += delta;
    } else {
      const inWorkout = workoutHours.find((w) => pt.hour >= w.start && pt.hour <= w.end);
      const inNap = napHours.find((n) => pt.hour >= n.start && pt.hour <= n.end);

      if (inNap) {
        delta = inNap.boost / Math.max(1, (inNap.end - inNap.start) * 2);
        recharged += delta;
      } else if (inWorkout) {
        const drainRate = clamp(inWorkout.strain / 5.5, 2.5, 8.5);
        delta = -drainRate;
        drained += drainRate;
      } else if (pt.stress >= 60) {
        delta = -((pt.stress - 45) / 14);
        drained += Math.abs(delta);
      } else if (pt.stress >= 32) {
        delta = -((pt.stress - 22) / 22);
        drained += Math.abs(delta);
      } else {
        delta = 0.55;
        recharged += delta;
      }
    }

    energy = clamp(energy + delta, 8, 99);
    return {
      ...pt,
      energy: Math.round(energy),
    };
  });

  const currentIdx = Math.min(updated.length - 1, Math.max(0, Math.round(currentHour * 2)));
  const energyCurrent = updated[currentIdx]?.energy ?? Math.round(energy);

  return {
    points: updated,
    energyCurrent,
    energyPeak: morningPeak,
    energyRecharged: Math.round(recharged),
    energyDrained: Math.round(drained),
  };
}

export function evaluateHealthMonitor(
  vitals: VitalSnapshot,
  baseline: PersonalBaseline
): HealthMonitorItem[] {
  const flag = (val: number, avg: number, std: number, margin = 1.15): HealthVitalFlag => {
    if (val > avg + std * margin) return 'elevated';
    if (val < avg - std * margin) return 'low';
    return 'normal';
  };

  const fmtSigned = (n: number, suffix: string, decimals = 0) => {
    const rounded = decimals > 0 ? n.toFixed(decimals) : Math.round(n).toString();
    return `${n >= 0 ? '+' : ''}${rounded}${suffix}`;
  };

  return [
    {
      key: 'hrv',
      label: 'HRV',
      valueFormatted: `${Math.round(vitals.hrvMs)}`,
      unit: 'ms',
      baselineFormatted: `${Math.round(baseline.hrvMean)} ms`,
      deltaFormatted: fmtSigned(vitals.hrvMs - baseline.hrvMean, ' ms'),
      status: flag(vitals.hrvMs, baseline.hrvMean, baseline.hrvStd, 1.2),
    },
    {
      key: 'rhr',
      label: 'FC Reposo',
      valueFormatted: `${Math.round(vitals.rhrBpm)}`,
      unit: 'lpm',
      baselineFormatted: `${Math.round(baseline.rhrMean)} lpm`,
      deltaFormatted: fmtSigned(vitals.rhrBpm - baseline.rhrMean, ' lpm'),
      status: flag(vitals.rhrBpm, baseline.rhrMean, baseline.rhrStd, 1.2),
    },
    {
      key: 'resp',
      label: 'Frec. Resp.',
      valueFormatted: vitals.respRate.toFixed(1),
      unit: 'rpm',
      baselineFormatted: `${baseline.respMean.toFixed(1)} rpm`,
      deltaFormatted: fmtSigned(vitals.respRate - baseline.respMean, ' rpm', 1),
      status: flag(vitals.respRate, baseline.respMean, baseline.respStd, 1.3),
    },
    {
      key: 'spo2',
      label: 'SpO2',
      valueFormatted: `${vitals.spo2Pct.toFixed(1)}`,
      unit: '%',
      baselineFormatted: `${baseline.spo2Mean.toFixed(1)}%`,
      deltaFormatted: fmtSigned(vitals.spo2Pct - baseline.spo2Mean, '%', 1),
      status: vitals.spo2Pct < 95 ? 'low' : 'normal',
    },
    {
      key: 'temp',
      label: 'Temp. Piel',
      valueFormatted: `${vitals.skinTempDeltaC >= 0 ? '+' : ''}${vitals.skinTempDeltaC.toFixed(2)}`,
      unit: '°C',
      baselineFormatted: `${baseline.tempMean >= 0 ? '+' : ''}${baseline.tempMean.toFixed(2)}°C`,
      deltaFormatted: `${vitals.skinTempDeltaC >= 0 ? '+' : ''}${(
        vitals.skinTempDeltaC - baseline.tempMean
      ).toFixed(2)}°C`,
      status:
        vitals.skinTempDeltaC > baseline.tempMean + 0.45
          ? 'elevated'
          : vitals.skinTempDeltaC < baseline.tempMean - 0.45
            ? 'low'
            : 'normal',
    },
  ];
}

export function recomputeDayScores(
  day: DailyMetrics,
  baseline: PersonalBaseline,
  profile: BevelUserProfile,
  currentHour = 19.5
): DailyMetrics {
  const sleepScore = calculateSleepScore(day.sleep, profile.sleepGoalMin);
  const rec = calculateRecoveryScore(day.vitals, sleepScore, baseline);
  const strainScore = calculateStrainScore(
    day.workouts,
    day.activeKcal,
    profile.maxHr,
    day.vitals.rhrBpm
  );
  const target = calculateTargetStrain(rec.score);
  const sim = simulateEnergyBank(
    rec.score,
    sleepScore,
    day.intraday,
    day.workouts,
    day.naps,
    currentHour
  );

  const daytimePoints = sim.points.filter((p) => p.hour >= 7 && p.hour <= currentHour);
  const stressAvg =
    daytimePoints.length > 0
      ? Math.round(mean(daytimePoints.map((p) => p.stress)))
      : day.stressAvg;
  const currentIdx = Math.min(sim.points.length - 1, Math.max(0, Math.round(currentHour * 2)));
  const stressCurrent = sim.points[currentIdx]?.stress ?? day.stressCurrent;

  return {
    ...day,
    intraday: sim.points,
    sleepScore,
    recoveryScore: rec.score,
    strainScore,
    targetStrainMin: target.min,
    targetStrainMax: target.max,
    stressAvg,
    stressCurrent,
    energyCurrent: sim.energyCurrent,
    energyPeak: sim.energyPeak,
    energyRecharged: sim.energyRecharged,
    energyDrained: sim.energyDrained,
  };
}

export function recomputeAllDays(
  days: DailyMetrics[],
  profile: BevelUserProfile
): DailyMetrics[] {
  const sorted = [...days].sort((a, b) => a.date.localeCompare(b.date));
  const preliminary = sorted.map((day) => {
    const sleepScore = calculateSleepScore(day.sleep, profile.sleepGoalMin);
    const strainScore = calculateStrainScore(
      day.workouts,
      day.activeKcal,
      profile.maxHr,
      day.vitals.rhrBpm
    );
    return { ...day, sleepScore, strainScore };
  });

  const baseline = computePersonalBaseline(preliminary);
  const now = new Date();
  const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}`;
  const currentHour = now.getHours() + now.getMinutes() / 60;

  return preliminary.map((day) =>
    recomputeDayScores(day, baseline, profile, day.date === todayStr ? currentHour : 22.5)
  );
}
