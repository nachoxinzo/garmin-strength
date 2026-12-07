import { NextResponse } from 'next/server';
import {
  attachEncryptedCookie,
  clearEncryptedCookie,
  GOOGLE_HEALTH_SESSION_COOKIE,
  readEncryptedCookie,
} from '@/lib/crypto-session';
import {
  GOOGLE_HEALTH_COOKIE_MAX_AGE,
  GoogleHealthSessionPayload,
  isGoogleHealthConfigured,
  revokeGoogleHealthToken,
} from '@/lib/google-health-client';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const configured = isGoogleHealthConfigured();
  const session = readEncryptedCookie<GoogleHealthSessionPayload>(
    req,
    GOOGLE_HEALTH_SESSION_COOKIE,
  );

  return NextResponse.json({
    configured,
    connected: Boolean(session?.accessToken),
    autoSync: session?.autoSync ?? true,
    connectedAt: session?.connectedAt ?? null,
    lastSyncAt: session?.lastSyncAt ?? null,
    syncedCount: session?.syncedCount ?? 0,
    hasRefreshToken: Boolean(session?.refreshToken),
  });
}

export async function PATCH(req: Request) {
  const session = readEncryptedCookie<GoogleHealthSessionPayload>(
    req,
    GOOGLE_HEALTH_SESSION_COOKIE,
  );
  if (!session?.accessToken) {
    return NextResponse.json(
      { ok: false, error: 'Google Health no está conectado.' },
      { status: 401 },
    );
  }

  const body = await req.json().catch(() => ({}));
  const nextAutoSync = Boolean(body?.autoSync);
  const updated: GoogleHealthSessionPayload = {
    ...session,
    autoSync: nextAutoSync,
  };

  const res = NextResponse.json({
    ok: true,
    connected: true,
    autoSync: nextAutoSync,
  });
  return attachEncryptedCookie(
    res,
    GOOGLE_HEALTH_SESSION_COOKIE,
    updated,
    req,
    GOOGLE_HEALTH_COOKIE_MAX_AGE,
  );
}

export async function DELETE(req: Request) {
  const session = readEncryptedCookie<GoogleHealthSessionPayload>(
    req,
    GOOGLE_HEALTH_SESSION_COOKIE,
  );

  const tokenToRevoke = session?.refreshToken || session?.accessToken;
  if (tokenToRevoke) {
    await revokeGoogleHealthToken(tokenToRevoke);
  }

  const res = NextResponse.json({ ok: true, connected: false });
  return clearEncryptedCookie(res, GOOGLE_HEALTH_SESSION_COOKIE, req);
}
