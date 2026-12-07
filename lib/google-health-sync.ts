import type { GoogleHealthWorkoutInput } from '@/lib/google-health-client';

const GOOGLE_HEALTH_SYNCED_STORAGE_KEY = 'ironsync_google_health_synced_v1';

export interface SyncedGoogleHealthRecord {
  syncedAt: string;
  dataPointName?: string;
}

export function buildGoogleHealthFingerprint(
  dateIso: string,
  title: string,
  durationMin: number,
): string {
  const safeDate = (dateIso || '').slice(0, 10);
  const safeTitle = (title || 'entreno').trim().toLowerCase().replace(/\s+/g, ' ');
  const safeDur = Math.max(1, Math.round(durationMin || 1));
  return `${safeDate}|${safeTitle}|${safeDur}`;
}

export function getSyncedGoogleHealthMap(): Record<string, SyncedGoogleHealthRecord> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(GOOGLE_HEALTH_SYNCED_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function isWorkoutSyncedToGoogleHealth(fingerprint: string): boolean {
  if (!fingerprint) return false;
  const map = getSyncedGoogleHealthMap();
  return Boolean(map[fingerprint]);
}

export function markWorkoutSyncedToGoogleHealth(
  fingerprint: string,
  dataPointName?: string,
): void {
  if (typeof window === 'undefined' || !fingerprint) return;
  try {
    const current = getSyncedGoogleHealthMap();
    current[fingerprint] = {
      syncedAt: new Date().toISOString(),
      ...(dataPointName ? { dataPointName } : {}),
    };
    // Mantener máximo las últimas 250 entradas en localStorage
    const entries = Object.entries(current);
    const trimmed =
      entries.length > 250 ? Object.fromEntries(entries.slice(entries.length - 250)) : current;
    localStorage.setItem(GOOGLE_HEALTH_SYNCED_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // ignore storage quota errors
  }
}

export interface ClientGoogleHealthSyncResponse {
  ok: boolean;
  skipped?: boolean;
  syncedCount: number;
  failedCount: number;
  error?: string;
  reconnectRequired?: boolean;
}

export async function syncWorkoutsToGoogleHealthClient(
  workouts: (GoogleHealthWorkoutInput & { fingerprint?: string })[],
  options: { auto?: boolean } = {},
): Promise<ClientGoogleHealthSyncResponse> {
  if (!Array.isArray(workouts) || workouts.length === 0) {
    return { ok: true, skipped: true, syncedCount: 0, failedCount: 0 };
  }

  try {
    const res = await fetch('/api/google-health/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        auto: Boolean(options.auto),
        workouts,
      }),
    });

    const json = await res.json().catch(() => ({}));

    if (Array.isArray(json.results)) {
      for (const item of json.results as Array<{
        fingerprint?: string;
        ok?: boolean;
        dataPointName?: string;
      }>) {
        if (item?.ok && item.fingerprint) {
          markWorkoutSyncedToGoogleHealth(item.fingerprint, item.dataPointName);
        }
      }
    }

    return {
      ok: Boolean(json.ok),
      skipped: Boolean(json.skipped),
      syncedCount: Number(json.syncedCount || 0),
      failedCount: Number(json.failedCount || 0),
      error: typeof json.error === 'string' ? json.error : undefined,
      reconnectRequired: Boolean(json.reconnectRequired),
    };
  } catch (err) {
    return {
      ok: false,
      syncedCount: 0,
      failedCount: workouts.length,
      error: err instanceof Error ? err.message : 'Error de red al sincronizar con Google Health.',
    };
  }
}
