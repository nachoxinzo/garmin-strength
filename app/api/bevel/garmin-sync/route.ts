import { NextResponse } from 'next/server';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import {
  attachEncryptedCookie,
  BEVEL_GARMIN_KEY_COOKIE,
  clearEncryptedCookie,
  decryptSessionPayload,
  encryptSessionPayload,
  readEncryptedCookie,
} from '@/lib/crypto-session';
import { fetchGarminPersonalApiDays } from '@/lib/bevel/garmin-personal-api';
import { DEFAULT_BEVEL_PROFILE } from '@/lib/bevel/helpers';
import { validateProfile } from '@/lib/bevel/validation';
import { checkRateLimit, getClientIp } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

interface CookieGarminKeyPayload {
  apiKey: string;
  region: 'global' | 'china';
  userId?: string;
}

async function getAuthenticatedSupabase(req: Request): Promise<{
  client: SupabaseClient;
  userId: string;
} | null> {
  const authHeader = req.headers.get('authorization') || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const url = (process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim();
  const anonKey = (process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '').trim();

  if (!token || !url || !anonKey || url.includes('placeholder')) {
    return null;
  }

  try {
    const client = createClient(url, anonKey, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await client.auth.getUser();
    if (error || !data?.user?.id) return null;
    return { client, userId: data.user.id };
  } catch {
    return null;
  }
}

export async function GET(req: Request) {
  const cookieCfg = readEncryptedCookie<CookieGarminKeyPayload>(req, BEVEL_GARMIN_KEY_COOKIE);
  const auth = await getAuthenticatedSupabase(req);

  if (cookieCfg?.apiKey && (!cookieCfg.userId || !auth || cookieCfg.userId === auth.userId)) {
    return NextResponse.json({
      configured: true,
      source: 'user_cookie',
      region: cookieCfg.region || 'global',
    });
  }

  if (auth) {
    try {
      const { data } = await auth.client
        .from('bevel_user_state')
        .select('garmin_api_key_enc, garmin_region')
        .eq('user_id', auth.userId)
        .maybeSingle();

      if (data?.garmin_api_key_enc) {
        const decrypted = decryptSessionPayload<{ apiKey: string }>(data.garmin_api_key_enc);
        if (decrypted?.apiKey) {
          return NextResponse.json({
            configured: true,
            source: 'user_cloud',
            region: data.garmin_region === 'china' ? 'china' : 'global',
          });
        }
      }
    } catch {
      // ignore missing table or read error
    }
  }

  if (process.env.GARMIN_PERSONAL_API_KEY?.trim()) {
    return NextResponse.json({
      configured: true,
      source: 'server_env',
      region: 'global',
    });
  }

  return NextResponse.json({
    configured: false,
    source: 'none',
    region: 'global',
  });
}

export async function POST(req: Request) {
  try {
    const rate = checkRateLimit(`bevel-garmin:${getClientIp(req)}`, 20, 10 * 60 * 1000);
    if (!rate.success) {
      return NextResponse.json(
        { error: `Límite de sincronizaciones alcanzado. Espera ${rate.resetSeconds}s.` },
        { status: 429, headers: { 'Retry-After': String(rate.resetSeconds) } }
      );
    }

    const body = await req.json().catch(() => ({}));
    const action = typeof body?.action === 'string' ? body.action : 'sync';
    const region: 'global' | 'china' = body?.region === 'china' ? 'china' : 'global';
    const auth = await getAuthenticatedSupabase(req);

    if (action === 'disconnect') {
      if (auth) {
        try {
          await auth.client
            .from('bevel_user_state')
            .update({ garmin_api_key_enc: null, updated_at: new Date().toISOString() })
            .eq('user_id', auth.userId);
        } catch {
          // ignore if table not created yet
        }
      }
      const res = NextResponse.json({ ok: true, configured: false });
      clearEncryptedCookie(res, BEVEL_GARMIN_KEY_COOKIE, req);
      return res;
    }

    if (action === 'save_key') {
      const rawKey = typeof body?.apiKey === 'string' ? body.apiKey.trim() : '';
      if (rawKey.length < 12) {
        return NextResponse.json(
          { error: 'Introduce una Garmin Personal API Key válida.' },
          { status: 400 }
        );
      }

      const encryptedForDb = encryptSessionPayload({ apiKey: rawKey });
      let savedToCloud = false;
      if (auth) {
        try {
          const { error } = await auth.client.from('bevel_user_state').upsert(
            {
              user_id: auth.userId,
              garmin_api_key_enc: encryptedForDb,
              garmin_region: region,
              updated_at: new Date().toISOString(),
            },
            { onConflict: 'user_id' }
          );
          if (!error) savedToCloud = true;
        } catch {
          // ignore if table missing
        }
      }

      const res = NextResponse.json({
        ok: true,
        configured: true,
        region,
        savedToCloud,
      });
      attachEncryptedCookie(
        res,
        BEVEL_GARMIN_KEY_COOKIE,
        { apiKey: rawKey, region, userId: auth?.userId },
        req
      );
      return res;
    }

    // action === 'sync'
    let resolvedKey = typeof body?.apiKey === 'string' ? body.apiKey.trim() : '';
    let resolvedRegion: 'global' | 'china' = region;

    if (!resolvedKey) {
      const cookieCfg = readEncryptedCookie<CookieGarminKeyPayload>(req, BEVEL_GARMIN_KEY_COOKIE);
      if (cookieCfg?.apiKey && (!cookieCfg.userId || !auth || cookieCfg.userId === auth.userId)) {
        resolvedKey = cookieCfg.apiKey;
        if (cookieCfg.region) resolvedRegion = cookieCfg.region;
      }
    }

    if (!resolvedKey && auth) {
      try {
        const { data } = await auth.client
          .from('bevel_user_state')
          .select('garmin_api_key_enc, garmin_region')
          .eq('user_id', auth.userId)
          .maybeSingle();

        if (data?.garmin_api_key_enc) {
          const decrypted = decryptSessionPayload<{ apiKey: string }>(data.garmin_api_key_enc);
          if (decrypted?.apiKey) {
            resolvedKey = decrypted.apiKey;
            resolvedRegion = data.garmin_region === 'china' ? 'china' : 'global';
          }
        }
      } catch {
        // ignore missing table
      }
    }

    if (!resolvedKey && process.env.GARMIN_PERSONAL_API_KEY?.trim()) {
      resolvedKey = process.env.GARMIN_PERSONAL_API_KEY.trim();
    }

    if (!resolvedKey) {
      return NextResponse.json(
        {
          error:
            'No tienes una Garmin Personal API Key guardada en tu cuenta. Añádela en Fuentes & Sync.',
        },
        { status: 400 }
      );
    }

    const safeProfile = validateProfile(body?.profile, DEFAULT_BEVEL_PROFILE);
    const daysCount = Number(body?.days) || 60;
    const result = await fetchGarminPersonalApiDays({
      apiKey: resolvedKey,
      region: resolvedRegion,
      daysCount,
      profile: safeProfile,
    });

    return NextResponse.json({
      ok: true,
      ...result,
      syncedAt: new Date().toISOString(),
    });
  } catch (err: any) {
    const msg = err instanceof Error ? err.message : 'Error sincronizando con Garmin Personal API.';
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
