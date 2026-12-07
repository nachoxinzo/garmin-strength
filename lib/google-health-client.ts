export const GOOGLE_HEALTH_WRITE_SCOPE =
  'https://www.googleapis.com/auth/googlehealth.activity_and_fitness.writeonly';
export const GOOGLE_HEALTH_COOKIE_MAX_AGE = 60 * 60 * 24 * 90; // 90 días

const GOOGLE_OAUTH_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_OAUTH_REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const GOOGLE_HEALTH_EXERCISE_ENDPOINT =
  'https://health.googleapis.com/v4/users/me/dataTypes/exercise/dataPoints';

export interface GoogleHealthSessionPayload {
  accessToken: string;
  refreshToken?: string;
  expiresAt: number; // ms epoch
  scope: string;
  connectedAt: string;
  autoSync: boolean;
  lastSyncAt?: string;
  syncedCount: number;
}

export interface GoogleHealthWorkoutInput {
  title: string;
  startTimeIso: string;
  endTimeIso: string;
  utcOffsetSeconds?: number;
  durationSeconds?: number;
  volumeKg?: number;
  caloriesKcal?: number;
  avgHr?: number;
  workoutType?: string;
  fingerprint?: string;
}

export interface GoogleHealthPushResult {
  ok: boolean;
  status: number;
  dataPointName?: string;
  error?: string;
  reconnectRequired?: boolean;
}

function getGoogleHealthClientCredentials(): { clientId: string; clientSecret: string } {
  return {
    clientId: (process.env.GOOGLE_HEALTH_CLIENT_ID || '').trim(),
    clientSecret: (process.env.GOOGLE_HEALTH_CLIENT_SECRET || '').trim(),
  };
}

export function isGoogleHealthConfigured(): boolean {
  const { clientId, clientSecret } = getGoogleHealthClientCredentials();
  return Boolean(clientId && clientSecret);
}

export function resolveGoogleHealthRedirectUri(req: Request): string {
  const explicit = (process.env.GOOGLE_HEALTH_REDIRECT_URI || '').trim();
  if (explicit) return explicit;

  const forwardedHost = req.headers.get('x-forwarded-host')?.split(',')[0]?.trim();
  const forwardedProto = req.headers.get('x-forwarded-proto')?.split(',')[0]?.trim();
  const hostHeader = forwardedHost || req.headers.get('host')?.split(',')[0]?.trim();

  if (hostHeader) {
    const isLocal =
      hostHeader.startsWith('localhost') || hostHeader.startsWith('127.0.0.1');
    const proto = forwardedProto || (isLocal ? 'http' : 'https');
    return `${proto}://${hostHeader}/api/google-health/callback`;
  }

  try {
    const origin = new URL(req.url).origin;
    return `${origin}/api/google-health/callback`;
  } catch {
    return 'http://localhost:3000/api/google-health/callback';
  }
}

export function buildGoogleHealthAuthUrl(redirectUri: string, state: string): string {
  const { clientId } = getGoogleHealthClientCredentials();
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: GOOGLE_HEALTH_WRITE_SCOPE,
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    state,
  });
  return `${GOOGLE_OAUTH_AUTH_URL}?${params.toString()}`;
}

export async function exchangeCodeForGoogleHealthTokens(
  code: string,
  redirectUri: string,
): Promise<{
  ok: boolean;
  accessToken?: string;
  refreshToken?: string;
  expiresIn?: number;
  scope?: string;
  error?: string;
}> {
  const { clientId, clientSecret } = getGoogleHealthClientCredentials();
  if (!clientId || !clientSecret) {
    return { ok: false, error: 'Google Health OAuth no está configurado en el servidor.' };
  }

  try {
    const body = new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    });

    const res = await fetch(GOOGLE_OAUTH_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });

    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.access_token) {
      return {
        ok: false,
        error: json.error_description || json.error || `Error HTTP ${res.status} al canjear código OAuth.`,
      };
    }

    return {
      ok: true,
      accessToken: String(json.access_token),
      refreshToken: json.refresh_token ? String(json.refresh_token) : undefined,
      expiresIn: typeof json.expires_in === 'number' ? json.expires_in : 3600,
      scope: typeof json.scope === 'string' ? json.scope : GOOGLE_HEALTH_WRITE_SCOPE,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Error de red en intercambio OAuth.',
    };
  }
}

export async function refreshGoogleHealthAccessToken(
  session: GoogleHealthSessionPayload,
): Promise<{
  ok: boolean;
  session: GoogleHealthSessionPayload;
  refreshed: boolean;
  error?: string;
}> {
  if (Date.now() < session.expiresAt - 60_000) {
    return { ok: true, session, refreshed: false };
  }

  if (!session.refreshToken) {
    return {
      ok: false,
      session,
      refreshed: false,
      error: 'El token de Google Health caducó y no hay refresh_token disponible.',
    };
  }

  const { clientId, clientSecret } = getGoogleHealthClientCredentials();
  if (!clientId || !clientSecret) {
    return {
      ok: false,
      session,
      refreshed: false,
      error: 'Faltan credenciales GOOGLE_HEALTH_CLIENT_ID / SECRET.',
    };
  }

  try {
    const body = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: session.refreshToken,
      grant_type: 'refresh_token',
    });

    const res = await fetch(GOOGLE_OAUTH_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });

    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.access_token) {
      return {
        ok: false,
        session,
        refreshed: false,
        error: json.error_description || json.error || `Error al refrescar token (${res.status}).`,
      };
    }

    const expiresInSec = typeof json.expires_in === 'number' ? json.expires_in : 3600;
    const nextSession: GoogleHealthSessionPayload = {
      ...session,
      accessToken: String(json.access_token),
      refreshToken: json.refresh_token ? String(json.refresh_token) : session.refreshToken,
      expiresAt: Date.now() + expiresInSec * 1000,
      scope: typeof json.scope === 'string' ? json.scope : session.scope,
    };

    return { ok: true, session: nextSession, refreshed: true };
  } catch (err) {
    return {
      ok: false,
      session,
      refreshed: false,
      error: err instanceof Error ? err.message : 'Error de red al refrescar token.',
    };
  }
}

export async function revokeGoogleHealthToken(token: string): Promise<void> {
  if (!token) return;
  try {
    const body = new URLSearchParams({ token });
    await fetch(GOOGLE_OAUTH_REVOKE_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
  } catch {
    // Best-effort revocation; ignore network errors
  }
}

export function formatUtcOffsetDuration(offsetSeconds?: number): string {
  const safe = Number.isFinite(offsetSeconds) ? Math.round(Number(offsetSeconds)) : 0;
  return `${safe}s`;
}

export function estimateStrengthCaloriesKcal(durationSeconds: number, volumeKg?: number): number {
  const durationMin = Math.max(1, durationSeconds / 60);
  const baseKcal = durationMin * 5.2;
  const volumeBonus =
    typeof volumeKg === 'number' && Number.isFinite(volumeKg) && volumeKg > 0
      ? Math.min(250, volumeKg * 0.012)
      : 0;
  return Math.round(Math.max(10, baseKcal + volumeBonus));
}

export function mapWorkoutTypeToGoogleExerciseType(type?: string): string {
  const normalized = (type || '').trim().toLowerCase();
  if (normalized === 'cardio' || normalized === 'running') return 'RUNNING';
  if (normalized === 'cycling') return 'BIKING';
  if (normalized === 'walk' || normalized === 'walking') return 'WALKING';
  if (normalized === 'hiit') return 'HIIT';
  if (normalized === 'yoga') return 'YOGA';
  return 'WEIGHTLIFTING';
}

function buildExerciseDataPointPayload(
  input: GoogleHealthWorkoutInput,
  mode: 'full' | 'no-platform' | 'minimal',
): { ok: true; body: Record<string, unknown>; error?: undefined } | { ok: false; body?: undefined; error: string } {
  const rawStartMs = Date.parse(input.startTimeIso);
  const rawEndMs = Date.parse(input.endTimeIso);

  if (!Number.isFinite(rawStartMs) || !Number.isFinite(rawEndMs)) {
    return { ok: false, error: 'Fechas de inicio o fin de entrenamiento inválidas.' };
  }

  const startMs = rawStartMs;
  const minEndMs = startMs + 60_000;
  const endMs = rawEndMs >= minEndMs ? rawEndMs : minEndMs;
  const durationSeconds = Math.max(
    60,
    Math.round(input.durationSeconds && input.durationSeconds > 0 ? input.durationSeconds : (endMs - startMs) / 1000),
  );

  const offsetStr = formatUtcOffsetDuration(input.utcOffsetSeconds);
  const caloriesKcal =
    typeof input.caloriesKcal === 'number' && Number.isFinite(input.caloriesKcal) && input.caloriesKcal > 0
      ? Math.round(input.caloriesKcal)
      : estimateStrengthCaloriesKcal(durationSeconds, input.volumeKg);

  const metricsSummary: Record<string, number> = {
    caloriesKcal,
  };

  if (
    typeof input.avgHr === 'number' &&
    Number.isFinite(input.avgHr) &&
    input.avgHr >= 40 &&
    input.avgHr <= 220
  ) {
    metricsSummary.averageHeartRateBeatsPerMinute = Math.round(input.avgHr);
  }

  const exercise: Record<string, unknown> = {
    interval: {
      startTime: new Date(startMs).toISOString(),
      startUtcOffset: offsetStr,
      endTime: new Date(endMs).toISOString(),
      endUtcOffset: offsetStr,
    },
    exerciseType: mapWorkoutTypeToGoogleExerciseType(input.workoutType),
    metricsSummary,
  };

  if (mode === 'minimal') {
    return { ok: true, body: { exercise } };
  }

  const dataSource: Record<string, unknown> = {
    recordingMethod: 'ACTIVELY_MEASURED',
  };
  if (mode === 'full') {
    dataSource.platform = 'GOOGLE_WEB_API';
  }

  return {
    ok: true,
    body: {
      dataSource,
      exercise,
    },
  };
}

async function sendGoogleHealthExerciseRequest(
  accessToken: string,
  payload: Record<string, unknown>,
): Promise<{ res: Response; json: Record<string, unknown>; errorText: string }> {
  const res = await fetch(GOOGLE_HEALTH_EXERCISE_ENDPOINT, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  const text = await res.text().catch(() => '');
  let json: Record<string, unknown> = {};
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    json = {};
  }

  const errObj = json.error as { message?: string } | undefined;
  const errorText = errObj?.message || (typeof json.message === 'string' ? json.message : '') || text;
  return { res, json, errorText };
}

export async function pushExerciseToGoogleHealth(
  accessToken: string,
  input: GoogleHealthWorkoutInput,
): Promise<GoogleHealthPushResult> {
  const fullBuilt = buildExerciseDataPointPayload(input, 'full');
  if (!fullBuilt.ok || !fullBuilt.body) {
    return { ok: false, status: 400, error: fullBuilt.error || 'Payload inválido.' };
  }

  try {
    let { res, json, errorText } = await sendGoogleHealthExerciseRequest(
      accessToken,
      fullBuilt.body,
    );

    if (res.status === 400 && /platform|datasource/i.test(errorText)) {
      const noPlatformBuilt = buildExerciseDataPointPayload(input, 'no-platform');
      if (noPlatformBuilt.ok && noPlatformBuilt.body) {
        ({ res, json, errorText } = await sendGoogleHealthExerciseRequest(
          accessToken,
          noPlatformBuilt.body,
        ));
      }
      if (res.status === 400 && /datasource/i.test(errorText)) {
        const minimalBuilt = buildExerciseDataPointPayload(input, 'minimal');
        if (minimalBuilt.ok && minimalBuilt.body) {
          ({ res, json, errorText } = await sendGoogleHealthExerciseRequest(
            accessToken,
            minimalBuilt.body,
          ));
        }
      }
    }

    if (res.status === 401 || res.status === 403) {
      return {
        ok: false,
        status: res.status,
        reconnectRequired: true,
        error:
          errorText ||
          'Google Health rechazó el permiso o la sesión expiró. Vuelve a conectar tu cuenta.',
      };
    }

    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: errorText || `Error HTTP ${res.status} al enviar entreno a Google Health.`,
      };
    }

    return {
      ok: true,
      status: res.status,
      dataPointName: typeof json.name === 'string' ? json.name : undefined,
    };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      error: err instanceof Error ? err.message : 'Error de red conectando con Google Health.',
    };
  }
}
