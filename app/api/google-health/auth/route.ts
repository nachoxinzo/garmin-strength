import crypto from 'crypto';
import { NextResponse } from 'next/server';
import {
  attachEncryptedCookie,
  GOOGLE_HEALTH_OAUTH_STATE_COOKIE,
} from '@/lib/crypto-session';
import {
  buildGoogleHealthAuthUrl,
  isGoogleHealthConfigured,
  resolveGoogleHealthRedirectUri,
} from '@/lib/google-health-client';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const redirectUri = resolveGoogleHealthRedirectUri(req);
  let origin = 'http://localhost:3000';
  try {
    origin = new URL(redirectUri).origin;
  } catch {
    // keep fallback
  }

  if (!isGoogleHealthConfigured()) {
    return NextResponse.redirect(
      `${origin}/?tab=summary&section=sources&google_health=not_configured`,
    );
  }

  const state = crypto.randomBytes(24).toString('hex');
  const authUrl = buildGoogleHealthAuthUrl(redirectUri, state);
  const res = NextResponse.redirect(authUrl);
  return attachEncryptedCookie(res, GOOGLE_HEALTH_OAUTH_STATE_COOKIE, { state }, req, 600);
}
