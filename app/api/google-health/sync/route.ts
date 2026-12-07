import { NextResponse } from 'next/server';
import {
  attachEncryptedCookie,
  GOOGLE_HEALTH_SESSION_COOKIE,
  readEncryptedCookie,
} from '@/lib/crypto-session';
import {
  GOOGLE_HEALTH_COOKIE_MAX_AGE,
  GoogleHealthSessionPayload,
  GoogleHealthWorkoutInput,
  pushExerciseToGoogleHealth,
  refreshGoogleHealthAccessToken,
} from '@/lib/google-health-client';
import { checkRateLimit, getClientIp } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const rate = checkRateLimit(`ghealth-sync:${getClientIp(req)}`, 30, 5 * 60 * 1000);
  if (!rate.success) {
    return NextResponse.json(
      { ok: false, error: `Demasiadas solicitudes. Espera ${rate.resetSeconds}s.` },
      { status: 429, headers: { 'Retry-After': String(rate.resetSeconds) } },
    );
  }

  const body = await req.json().catch(() => ({}));
  const isAuto = Boolean(body?.auto);

  const session = readEncryptedCookie<GoogleHealthSessionPayload>(
    req,
    GOOGLE_HEALTH_SESSION_COOKIE,
  );

  if (!session?.accessToken) {
    if (isAuto) {
      return NextResponse.json({
        ok: false,
        skipped: true,
        connected: false,
        syncedCount: 0,
        failedCount: 0,
      });
    }
    return NextResponse.json(
      { ok: false, connected: false, error: 'Google Health no está conectado.' },
      { status: 401 },
    );
  }

  if (isAuto && session.autoSync === false) {
    return NextResponse.json({
      ok: false,
      skipped: true,
      connected: true,
      reason: 'auto_sync_disabled',
      syncedCount: 0,
      failedCount: 0,
    });
  }

  const workouts: GoogleHealthWorkoutInput[] = Array.isArray(body?.workouts)
    ? (body.workouts as GoogleHealthWorkoutInput[]).slice(0, 15)
    : body?.workout
      ? [body.workout as GoogleHealthWorkoutInput]
      : [];

  if (workouts.length === 0) {
    return NextResponse.json(
      { ok: false, error: 'Debes indicar al menos un entrenamiento para enviar a Google Health.' },
      { status: 400 },
    );
  }

  const refreshResult = await refreshGoogleHealthAccessToken(session);
  if (!refreshResult.ok) {
    return NextResponse.json(
      {
        ok: false,
        reconnectRequired: true,
        error:
          refreshResult.error ||
          'Tu sesión de Google Health expiró. Vuelve a conectarla.',
      },
      { status: 401 },
    );
  }

  const activeSession = { ...refreshResult.session };
  const results: Array<{
    fingerprint?: string;
    ok: boolean;
    dataPointName?: string;
    error?: string;
    reconnectRequired?: boolean;
  }> = [];

  let syncedCount = 0;
  let failedCount = 0;
  let reconnectRequired = false;
  let firstError: string | undefined;

  for (const workout of workouts) {
    const pushed = await pushExerciseToGoogleHealth(activeSession.accessToken, workout);
    if (pushed.ok) {
      syncedCount += 1;
    } else {
      failedCount += 1;
      if (pushed.reconnectRequired) reconnectRequired = true;
      if (!firstError && pushed.error) firstError = pushed.error;
    }
    results.push({
      fingerprint: workout.fingerprint,
      ok: pushed.ok,
      dataPointName: pushed.dataPointName,
      error: pushed.error,
      reconnectRequired: pushed.reconnectRequired,
    });
  }

  if (syncedCount > 0) {
    activeSession.lastSyncAt = new Date().toISOString();
    activeSession.syncedCount = (activeSession.syncedCount || 0) + syncedCount;
  }

  const statusCode =
    syncedCount === 0 && reconnectRequired
      ? 401
      : syncedCount === 0 && failedCount > 0
        ? 502
        : 200;

  const res = NextResponse.json(
    {
      ok: syncedCount > 0 && failedCount === 0,
      connected: true,
      syncedCount,
      failedCount,
      reconnectRequired,
      error: firstError,
      lastSyncAt: activeSession.lastSyncAt ?? null,
      totalSyncedCount: activeSession.syncedCount,
      results,
    },
    { status: statusCode },
  );

  if (refreshResult.refreshed || syncedCount > 0) {
    return attachEncryptedCookie(
      res,
      GOOGLE_HEALTH_SESSION_COOKIE,
      activeSession,
      req,
      GOOGLE_HEALTH_COOKIE_MAX_AGE,
    );
  }

  return res;
}
