import { EffortRating } from './progressive-overload-engine';
import { StrengthRoutine } from './types';

export const LIVE_SESSION_STORAGE_KEY = 'garmin_strength_active_live_session_v1';
export const LIVE_SESSION_CHANGED_EVENT = 'ironsync:live-session-changed';

export interface PersistedLiveSetRow {
  id: string;
  weightKg: number;
  reps: number;
  completed: boolean;
  prType?: '1rm' | 'volume' | 'both';
  isWarmup?: boolean;
}

export interface PersistedLiveExerciseState {
  blockId: string;
  exercise: StrengthRoutine['blocks'][number]['exercise'];
  restSeconds: number;
  supersetGroupId?: string;
  sets: PersistedLiveSetRow[];
  effort: EffortRating;
}

export interface PersistedLiveWorkoutSession {
  routineId: string;
  routineName: string;
  isSessionActive: boolean;
  isPaused: boolean;
  accumulatedElapsedMs: number;
  runningSinceMs: number | null;
  restEndsAtMs: number | null;
  restTotalSeconds: number;
  soundEnabled: boolean;
  liveExercises: PersistedLiveExerciseState[];
  updatedAtMs: number;
}

function dispatchLiveSessionChanged(): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new Event(LIVE_SESSION_CHANGED_EVENT));
  } catch {
    // ignore
  }
}

export function loadActiveLiveSession(): PersistedLiveWorkoutSession | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(LIVE_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PersistedLiveWorkoutSession;
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.liveExercises)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function saveActiveLiveSession(session: PersistedLiveWorkoutSession): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(LIVE_SESSION_STORAGE_KEY, JSON.stringify(session));
    dispatchLiveSessionChanged();
  } catch {
    // ignore quota errors
  }
}

export function clearActiveLiveSession(): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(LIVE_SESSION_STORAGE_KEY);
    dispatchLiveSessionChanged();
  } catch {
    // ignore
  }
}

export function computeLiveElapsedSeconds(
  session: Pick<PersistedLiveWorkoutSession, 'accumulatedElapsedMs' | 'runningSinceMs' | 'isPaused'>,
  nowMs: number = Date.now()
): number {
  const runningDelta =
    !session.isPaused && session.runningSinceMs !== null
      ? Math.max(0, nowMs - session.runningSinceMs)
      : 0;
  return Math.max(0, Math.floor((session.accumulatedElapsedMs + runningDelta) / 1000));
}

export function computeRestRemainingSeconds(
  session: Pick<PersistedLiveWorkoutSession, 'restEndsAtMs'>,
  nowMs: number = Date.now()
): number {
  if (session.restEndsAtMs === null) return 0;
  return Math.max(0, Math.ceil((session.restEndsAtMs - nowMs) / 1000));
}

export function formatLiveDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}
