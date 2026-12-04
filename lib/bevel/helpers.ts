import type {
  BevelUserProfile,
  IntradayPoint,
  SleepSegment,
  SleepStageKind,
  SleepStages,
  WorkoutLog,
} from './types';

export const DEFAULT_BEVEL_PROFILE: BevelUserProfile = {
  name: 'Atleta',
  age: 31,
  maxHr: 189,
  sleepGoalMin: 465, // 7h 45m
};

function deterministicNoise(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

export function formatDateISO(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function buildSleepSegments(
  totalSleepMin: number,
  awakeMin: number,
  remMin: number,
  coreMin: number,
  deepMin: number,
  seed = 42
): SleepSegment[] {
  const rand = deterministicNoise(seed);
  const segments: SleepSegment[] = [];
  let cursor = 0;
  let remLeft = remMin;
  let coreLeft = coreMin;
  let deepLeft = deepMin;
  let awakeLeft = awakeMin;

  const pushSeg = (stage: SleepStageKind, dur: number) => {
    const clean = Math.max(4, Math.round(dur));
    segments.push({ stage, startMin: cursor, durationMin: clean });
    cursor += clean;
  };

  for (let cycle = 0; cycle < 5; cycle++) {
    const coreChunk = Math.min(coreLeft, Math.round((coreMin / 5) * (0.85 + rand() * 0.3)));
    if (coreChunk > 0) {
      pushSeg('core', coreChunk);
      coreLeft -= coreChunk;
    }

    const deepWeight = cycle < 2 ? 0.34 : 0.11;
    const deepChunk = Math.min(deepLeft, Math.round(deepMin * deepWeight));
    if (deepChunk > 4) {
      pushSeg('deep', deepChunk);
      deepLeft -= deepChunk;
    }

    const remWeight = cycle >= 2 ? 0.28 : 0.08;
    const remChunk = Math.min(remLeft, Math.round(remMin * remWeight));
    if (remChunk > 4) {
      pushSeg('rem', remChunk);
      remLeft -= remChunk;
    }

    if (awakeLeft > 4 && cycle > 0 && cycle < 4) {
      const awakeChunk = Math.min(awakeLeft, Math.round(4 + rand() * 6));
      pushSeg('awake', awakeChunk);
      awakeLeft -= awakeChunk;
    }
  }

  if (coreLeft > 3) pushSeg('core', coreLeft);
  if (remLeft > 3) pushSeg('rem', remLeft);
  if (deepLeft > 3) pushSeg('deep', deepLeft);
  if (awakeLeft > 2) pushSeg('awake', awakeLeft);

  const targetTotal = totalSleepMin + awakeMin;
  if (segments.length > 0 && cursor !== targetTotal) {
    segments[segments.length - 1].durationMin = Math.max(
      5,
      segments[segments.length - 1].durationMin + (targetTotal - cursor)
    );
  }
  return segments;
}

export function buildDefaultSleep(
  totalSleepMin: number,
  efficiencyPct: number,
  seed = 42
): SleepStages {
  const rand = deterministicNoise(seed);
  const timeInBedMin = Math.round(totalSleepMin / (Math.max(50, efficiencyPct) / 100));
  const awakeMin = Math.max(6, timeInBedMin - totalSleepMin);
  const deepMin = Math.round(totalSleepMin * (0.18 + rand() * 0.04));
  const remMin = Math.round(totalSleepMin * (0.22 + rand() * 0.04));
  const coreMin = Math.max(40, totalSleepMin - deepMin - remMin);

  return {
    bedTime: '23:15',
    wakeTime: '07:00',
    timeInBedMin,
    totalSleepMin,
    awakeMin,
    remMin,
    coreMin,
    deepMin,
    efficiencyPct: Math.round(efficiencyPct),
    disturbances: efficiencyPct > 92 ? 1 : efficiencyPct > 86 ? 2 : 4,
    segments: buildSleepSegments(totalSleepMin, awakeMin, remMin, coreMin, deepMin, seed),
  };
}

export function buildIntradayCurve(
  rhr: number,
  workouts: WorkoutLog[],
  baseStress: number,
  seed: number
): IntradayPoint[] {
  const rand = deterministicNoise(seed);
  const points: IntradayPoint[] = [];

  for (let i = 0; i < 48; i++) {
    const hour = i * 0.5;
    const hh = String(Math.floor(hour)).padStart(2, '0');
    const mm = hour % 1 === 0 ? '00' : '30';
    const label = `${hh}:${mm}`;

    let stress = 14 + rand() * 6;
    let hr = rhr + 2 + rand() * 4;

    if (hour >= 7 && hour < 22.5) {
      const workWave =
        hour >= 9 && hour <= 13.5
          ? 18 + Math.sin(((hour - 9) / 4.5) * Math.PI) * 10
          : hour >= 15 && hour <= 19
            ? 14 + Math.sin(((hour - 15) / 4) * Math.PI) * 8
            : 10;
      stress = baseStress * 0.75 + workWave + (rand() - 0.5) * 10;
      hr = rhr + 12 + stress * 0.25 + rand() * 5;
    }

    const activeWorkout = workouts.find((w) => {
      const [wh, wm] = w.startTime.split(':').map(Number);
      const start = (wh || 17) + (wm || 0) / 60;
      const end = start + Math.max(0.5, w.durationMin / 60);
      return hour >= start && hour <= end;
    });

    if (activeWorkout) {
      stress = Math.min(92, Math.max(stress, 68 + rand() * 14));
      hr = activeWorkout.avgHr + (rand() - 0.5) * 6;
    }

    points.push({
      hour,
      label,
      stress: Math.round(Math.max(8, Math.min(95, stress))),
      energy: 70,
      hr: Math.round(hr),
    });
  }

  return points;
}
