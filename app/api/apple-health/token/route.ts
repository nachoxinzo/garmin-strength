import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { checkRateLimit, getClientIp } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

function hashToken(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

function isSchemaMissingError(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  const code = String(err.code || '');
  const msg = String(err.message || '').toLowerCase();
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    code === '42703' ||
    code === 'PGRST204' ||
    msg.includes('does not exist') ||
    msg.includes('could not find')
  );
}

async function getAuthenticatedSupabase(req: Request): Promise<{
  client: SupabaseClient;
  userId: string;
} | null> {
  const authHeader = req.headers.get('authorization') || '';
  const jwt = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const url = (process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim();
  const anonKey = (process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '').trim();

  if (!jwt || !url || !anonKey || url.includes('placeholder')) {
    return null;
  }

  try {
    const client = createClient(url, anonKey, {
      global: { headers: { Authorization: `Bearer ${jwt}` } },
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
  const auth = await getAuthenticatedSupabase(req);
  if (!auth) {
    return NextResponse.json({
      configured: false,
      lastSyncAt: null,
      tableMissing: false,
      authenticated: false,
    });
  }

  try {
    const { data, error } = await auth.client
      .from('bevel_user_state')
      .select('apple_webhook_token_hash, apple_webhook_last_at')
      .eq('user_id', auth.userId)
      .maybeSingle();

    if (error) {
      if (isSchemaMissingError(error)) {
        return NextResponse.json({
          configured: false,
          lastSyncAt: null,
          tableMissing: true,
          authenticated: true,
        });
      }
      return NextResponse.json(
        { configured: false, lastSyncAt: null, tableMissing: false, error: error.message },
        { status: 500 },
      );
    }

    return NextResponse.json({
      configured: Boolean(data?.apple_webhook_token_hash),
      lastSyncAt: data?.apple_webhook_last_at || null,
      tableMissing: false,
      authenticated: true,
    });
  } catch {
    return NextResponse.json({
      configured: false,
      lastSyncAt: null,
      tableMissing: false,
      authenticated: true,
    });
  }
}

export async function POST(req: Request) {
  const rate = checkRateLimit(`apple-token:${getClientIp(req)}`, 20, 10 * 60 * 1000);
  if (!rate.success) {
    return NextResponse.json(
      { ok: false, error: `Demasiadas solicitudes. Espera ${rate.resetSeconds}s.` },
      { status: 429, headers: { 'Retry-After': String(rate.resetSeconds) } },
    );
  }

  const auth = await getAuthenticatedSupabase(req);
  if (!auth) {
    return NextResponse.json(
      { ok: false, error: 'Inicia sesión con tu cuenta antes de generar el enlace automático.' },
      { status: 401 },
    );
  }

  const body = await req.json().catch(() => ({}));
  const action = body?.action === 'revoke' ? 'revoke' : 'generate';

  if (action === 'revoke') {
    const { error } = await auth.client
      .from('bevel_user_state')
      .update({
        apple_webhook_token_hash: null,
        updated_at: new Date().toISOString(),
      })
      .eq('user_id', auth.userId);

    if (error && isSchemaMissingError(error)) {
      return NextResponse.json({
        ok: false,
        tableMissing: true,
        configured: false,
        error: 'Ejecuta primero supabase_bevel_schema.sql en el SQL Editor de Supabase para activar el webhook automático.',
      });
    }
    if (error) {
      return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
    }
    return NextResponse.json({ ok: true, configured: false });
  }

  const rawToken = `is_ah_${crypto.randomBytes(24).toString('hex')}`;
  const tokenHash = hashToken(rawToken);

  const { error } = await auth.client.from('bevel_user_state').upsert(
    {
      user_id: auth.userId,
      apple_webhook_token_hash: tokenHash,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'user_id' },
  );

  if (error) {
    if (isSchemaMissingError(error)) {
      return NextResponse.json({
        ok: false,
        tableMissing: true,
        configured: false,
        error: 'Ejecuta primero supabase_bevel_schema.sql en el SQL Editor de Supabase para activar el webhook automático.',
      });
    }
    return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  }

  return NextResponse.json({
    ok: true,
    configured: true,
    token: rawToken,
    tableMissing: false,
  });
}
