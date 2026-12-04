export type DataSourceKind = 'garmin' | 'apple_health' | 'ironsync' | 'manual';

export type SleepStageKind = 'awake' | 'rem' | 'core' | 'deep';

export interface SleepSegment {
  stage: SleepStageKind;
  startMin: number;
  durationMin: number;
}

export interface SleepStages {
  bedTime: string; // HH:mm
  wakeTime: string; // HH:mm
  timeInBedMin: number;
  totalSleepMin: number;
  awakeMin: number;
  remMin: number;
  coreMin: number;
  deepMin: number;
  efficiencyPct: number;
  disturbances: number;
  segments: SleepSegment[];
}

export interface IntradayPoint {
  hour: number; // 0..23.5 in 0.5h increments
  label: string; // "00:00", "00:30", etc.
  stress: number; // 0..100
  energy: number; // 0..100
  hr: number; // bpm
}

export type WorkoutCategory =
  | 'cardio'
  | 'strength'
  | 'hiit'
  | 'walk'
  | 'cycling'
  | 'yoga'
  | 'other';

export interface WorkoutLog {
  id: string;
  title: string;
  type: WorkoutCategory;
  startTime: string; // HH:mm
  durationMin: number;
  avgHr: number;
  maxHr: number;
  calories: number;
  strainContribution: number;
  source: DataSourceKind;
  externalId?: string;
}

export interface NapLog {
  id: string;
  startTime: string; // HH:mm
  durationMin: number;
  quality: 'light' | 'restorative';
}

export interface VitalSnapshot {
  hrvMs: number;
  rhrBpm: number;
  respRate: number;
  spo2Pct: number;
  skinTempDeltaC: number;
}

export interface PersonalBaseline {
  hrvMean: number;
  hrvStd: number;
  rhrMean: number;
  rhrStd: number;
  respMean: number;
  respStd: number;
  spo2Mean: number;
  spo2Std: number;
  tempMean: number;
  tempStd: number;
  sleepMeanMin: number;
  recoveryMean: number;
  strainMean: number;
}

export interface BevelUserProfile {
  name: string;
  age: number;
  maxHr: number;
  sleepGoalMin: number;
}

export interface DailyMetrics {
  date: string; // YYYY-MM-DD
  vitals: VitalSnapshot;
  sleep: SleepStages;
  workouts: WorkoutLog[];
  naps: NapLog[];
  activeKcal: number;
  steps: number;
  intraday: IntradayPoint[];
  recoveryScore: number;
  sleepScore: number;
  strainScore: number;
  targetStrainMin: number;
  targetStrainMax: number;
  stressAvg: number;
  stressCurrent: number;
  energyCurrent: number;
  energyPeak: number;
  energyRecharged: number;
  energyDrained: number;
  sources: DataSourceKind[];
}

export interface CoachMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  engine?: 'local' | 'gemini' | 'openai';
}

export interface BevelSourcesMeta {
  garminLastSync?: string;
  garminDaysCount: number;
  appleHealthLastImport?: string;
  appleHealthDaysCount: number;
  ironsyncLastMerge?: string;
  ironsyncSessionsCount: number;
  garminRegion?: 'global' | 'china';
}

export interface BevelPersistedState {
  profile: BevelUserProfile;
  days: DailyMetrics[];
  coachMessages: CoachMessage[];
  sourcesMeta: BevelSourcesMeta;
  updatedAt?: string;
}

export type HealthVitalFlag = 'normal' | 'elevated' | 'low';

export interface HealthMonitorItem {
  key: 'hrv' | 'rhr' | 'resp' | 'spo2' | 'temp';
  label: string;
  valueFormatted: string;
  unit: string;
  baselineFormatted: string;
  deltaFormatted: string;
  status: HealthVitalFlag;
}
