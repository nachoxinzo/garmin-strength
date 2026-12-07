import crypto from 'crypto';
import { NextResponse } from 'next/server';
import {
  attachEncryptedCookie,
  clearEncryptedCookie,
  GOOGLE_HEALTH_OAUTH_STATE_COOKIE,
  GOOGLE_HEALTH_SESSION_COOKIE,
  readEncryptedCookie,
} from '@/lib/crypto-session';
import {
  exchangeCodeForGoogleHealthTokens,
  GOOGLE_HEALTH_COOKIE_MAX_AGE,
  GOOGLE_HEALTH_WRITE_SCOPE,
  GoogleHealthSessionPayload,
  resolveGoogleHealthRedirectUri,
} from '@/lib/google-health-client';

export const dynamic = 'force-dynamic';

function timingSafeStateEqual(expected: string, actual: string): boolean {
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(actual, 'utf8');
  if (a.length === 0 || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export async function GET(req: Request) {
  const redirectUri = resolveGoogleHealthRedirectUri(req);
  let origin = 'http://localhost:3000';
  try {
    origin = new URL(redirectUri).origin;
  } catch {
    // keep fallback
  }

  const redirectWithStatus = (status: string) => {
    const res = NextResponse.redirect(
      `${origin}/?tab=summary&section=sources&google_health=${encodeURIComponent(status)}`,
    );
    return clearEncryptedCookie(res, GOOGLE_HEALTH_OAUTH_STATE_COOKIE, req);
  };

  const url = new URL(req.url);
  const error = url.searchParams.get('error');
  const code = url.searchParams.get('code') || '';
  const state = url.searchParams.get('state') || '';

  if (error) {
    return redirectWithStatus('denied');
  }

  const storedState = readEncryptedCookie<{ state?: string }>(
    req,
    GOOGLE_HEALTH_OAUTH_STATE_COOKIE,
  );
  if (
    !storedState?.state ||
    !state ||
    !code ||
    !timingSafeStateEqual(storedState.state, state)
  ) {
    return redirectWithStatus('invalid_state');
  }

  const exchanged = await exchangeCodeForGoogleHealthTokens(code, redirectUri);
  if (!exchanged.ok || !exchanged.accessToken) {
    return redirectWithStatus('error');
  }

  const sessionPayload: GoogleHealthSessionPayload = {
    accessToken: exchanged.accessToken,
    refreshToken: exchanged.refreshToken,
    expiresAt: Date.now() + (exchanged.expiresIn || 3600) * 1000,
    scope: exchanged.scope || GOOGLE_HEALTH_WRITE_SCOPE,
    connectedAt: new Date().toISOString(),
    autoSync: true,
    syncedCount: 0,
  };

  const res = NextResponse.redirect(
    `${origin}/?tab=summary&section=sources&google_health=connected`,
  );
  clearEncryptedCookie(res, GOOGLE_HEALTH_OAUTH_STATE_COOKIE, req);
  return attachEncryptedCookie(
    res,
    GOOGLE_HEALTH_SESSION_COOKIE,
    sessionPayload,
    req,
    GOOGLE_HEALTH_COOKIE_MAX_AGE,
  );
}
