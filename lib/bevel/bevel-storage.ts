import { isSupabaseConfigured, supabase } from '@/lib/supabase';
import { DEFAULT_BEVEL_PROFILE } from './helpers';
import type { BevelPersistedState, BevelSourcesMeta } from './types';
import { safeJsonParse, validateDays, validateProfile } from './validation';

const LOCAL_PREFIX = 'ironsync_bevel_state_v1_';

export const DEFAULT_SOURCES_META: BevelSourcesMeta = {
  garminDaysCount: 0,
  appleHealthDaysCount: 0,
  ironsyncSessionsCount: 0,
  garminRegion: 'global',
};

export function createEmptyBevelState(): BevelPersistedState {
  return {
    profile: { ...DEFAULT_BEVEL_PROFILE },
    days: [],
    coachMessages: [],
    sourcesMeta: { ...DEFAULT_SOURCES_META },
  };
}

function getStorageKey(userId?: string | null): string {
  return `${LOCAL_PREFIX}${userId || 'guest'}`;
}

function isMissingTableError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  const code = String(error.code || '');
  const msg = String(error.message || '').toLowerCase();
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    msg.includes('could not find the table') ||
    msg.includes('does not exist')
  );
}

export function loadLocalBevelState(userId?: string | null): BevelPersistedState {
  if (typeof window === 'undefined') return createEmptyBevelState();
  try {
    const raw = localStorage.getItem(getStorageKey(userId));
    if (!raw) return createEmptyBevelState();
    const parsed = safeJsonParse<Partial<BevelPersistedState>>(raw);
    return {
      profile: validateProfile(parsed.profile, DEFAULT_BEVEL_PROFILE),
      days: validateDays(parsed.days) ?? [],
      coachMessages: Array.isArray(parsed.coachMessages) ? parsed.coachMessages.slice(-40) : [],
      sourcesMeta: {
        ...DEFAULT_SOURCES_META,
        ...(parsed.sourcesMeta || {}),
      },
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : undefined,
    };
  } catch {
    return createEmptyBevelState();
  }
}

export function saveLocalBevelState(
  state: BevelPersistedState,
  userId?: string | null
): void {
  if (typeof window === 'undefined') return;
  try {
    const payload: BevelPersistedState = {
      ...state,
      days: state.days.slice(-180),
      coachMessages: state.coachMessages.slice(-40),
      updatedAt: new Date().toISOString(),
    };
    localStorage.setItem(getStorageKey(userId), JSON.stringify(payload));
  } catch {
    // ignore storage quota errors
  }
}

export interface BevelLoadResult {
  state: BevelPersistedState;
  cloudSynced: boolean;
  tableMissing: boolean;
}

export async function loadBevelStateMultiUser(
  userId?: string | null
): Promise<BevelLoadResult> {
  const local = loadLocalBevelState(userId);
  if (!userId || !isSupabaseConfigured() || !supabase) {
    return { state: local, cloudSynced: false, tableMissing: false };
  }

  try {
    const { data, error } = await supabase
      .from('bevel_user_state')
      .select('profile, days, coach_messages, sources_meta, updated_at')
      .eq('user_id', userId)
      .maybeSingle();

    if (error) {
      if (isMissingTableError(error)) {
        return { state: local, cloudSynced: false, tableMissing: true };
      }
      return { state: local, cloudSynced: false, tableMissing: false };
    }

    if (!data) {
      return { state: local, cloudSynced: true, tableMissing: false };
    }

    const remoteDays = validateDays(data.days) ?? [];
    const remoteUpdatedAt = typeof data.updated_at === 'string' ? data.updated_at : '';
    const localUpdatedAt = local.updatedAt || '';

    // Si los datos locales son más recientes y tienen días, preferir los locales y subir en segundo plano
    if (local.days.length > remoteDays.length && localUpdatedAt > remoteUpdatedAt) {
      return { state: local, cloudSynced: true, tableMissing: false };
    }

    const merged: BevelPersistedState = {
      profile: validateProfile(data.profile, local.profile),
      days: remoteDays.length > 0 ? remoteDays : local.days,
      coachMessages:
        Array.isArray(data.coach_messages) && data.coach_messages.length > 0
          ? data.coach_messages.slice(-40)
          : local.coachMessages,
      sourcesMeta: {
        ...DEFAULT_SOURCES_META,
        ...(local.sourcesMeta || {}),
        ...((data.sources_meta as Partial<BevelSourcesMeta>) || {}),
      },
      updatedAt: remoteUpdatedAt || local.updatedAt,
    };

    saveLocalBevelState(merged, userId);
    return { state: merged, cloudSynced: true, tableMissing: false };
  } catch {
    return { state: local, cloudSynced: false, tableMissing: false };
  }
}

export async function saveBevelStateMultiUser(
  state: BevelPersistedState,
  userId?: string | null
): Promise<{ cloudSaved: boolean; tableMissing: boolean }> {
  saveLocalBevelState(state, userId);

  if (!userId || !isSupabaseConfigured() || !supabase) {
    return { cloudSaved: false, tableMissing: false };
  }

  try {
    const { error } = await supabase.from('bevel_user_state').upsert(
      {
        user_id: userId,
        profile: state.profile,
        days: state.days.slice(-180),
        coach_messages: state.coachMessages.slice(-40),
        sources_meta: state.sourcesMeta,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id' }
    );

    if (error) {
      if (isMissingTableError(error)) {
        return { cloudSaved: false, tableMissing: true };
      }
      return { cloudSaved: false, tableMissing: false };
    }
    return { cloudSaved: true, tableMissing: false };
  } catch {
    return { cloudSaved: false, tableMissing: false };
  }
}
