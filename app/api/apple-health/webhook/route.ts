import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { parseAppleHealthWebhookPayload } from '@/lib/bevel/apple-health-webhook-parser';
import { DEFAULT_BEVEL_PROFILE } from '@/lib/bevel/helpers';
import { validateDays, validateProfile } from '@/lib/bevel/validation';
import type { BevelSourcesMeta } from '@/lib/bevel/types';
import { checkRateLimit, getClientIp } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

const MAX_WEBHOOK_BYTES = 5 * 1024 * 1024; // 5 MB

function hashToken(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

function extractWebhookToken(req: Request): string {
  const auth = req.headers.get('authorization') || '';
  if (auth.toLowerCase().startsWith('bearer ')) {
    const t = auth.slice(7).trim();
    if (t) return t;
  }
  const headerToken = (req.headers.get('x-ironsync-token') || '').trim();
  if (headerToken) return headerToken;
  try {
    const url = new URL(req.url);
    return (url.searchParams.get('token') || '').trim();
  } catch {
    return '';
  }
}

export async function GET() {
  return NextResponse.json({
    ok: true,
    service: 'IronSync Apple Health Automatic Webhook',
    formats: ['health-auto-export-json', 'ios-shortcuts-json'],
  });
}

export async function POST(req: Request) {
  const rate = checkRateLimit(`apple-webhook:${getClientIp(req)}`, 60, 10 * 60 * 1000);
  if (!rate.success) {
    return NextResponse.json(
      { ok: false, error: `Límite de peticiones excedido. Espera ${rate.resetSeconds}s.` },
      { status: 429, headers: { 'Retry-After': String(rate.resetSeconds) } },
    );
  }

  const rawToken = extractWebhookToken(req);
  if (!rawToken || !rawToken.startsWith('is_ah_') || rawToken.length < 24) {
    return NextResponse.json(
      {
        ok: false,
        error: 'Token inválido o ausente. Genera tu token en Resumen → Fuentes y Datos.',
      },
      { status: 401 },
    );
  }

  const supabaseUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim();
  const supabaseKey = (
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    ''
  ).trim();

  if (!supabaseUrl || !supabaseKey || supabaseUrl.includes('placeholder')) {
    return NextResponse.json(
      { ok: false, error: 'Supabase no está configurado en el servidor.' },
      { status: 503 },
    );
  }

  const contentLength = Number(req.headers.get('content-length') || '0');
  if (Number.isFinite(contentLength) && contentLength > MAX_WEBHOOK_BYTES) {
    return NextResponse.json(
      { ok: false, error: 'El payload supera el límite de 5 MB.' },
      { status: 413 },
    );
  }

  let rawText = '';
  try {
    rawText = await req.text();
  } catch {
    return NextResponse.json({ ok: false, error: 'No se pudo leer el cuerpo HTTP.' }, { status: 400 });
  }

  if (!rawText || rawText.length > MAX_WEBHOOK_BYTES) {
    return NextResponse.json(
      { ok: false, error: rawText ? 'Payload demasiado grande (máx 5 MB).' : 'Cuerpo JSON vacío.' },
      { status: rawText ? 413 : 400 },
    );
  }

  let parsedBody: unknown;
  try {
    parsedBody = JSON.parse(rawText);
  } catch {
    return NextResponse.json({ ok: false, error: 'JSON inválido en la petición.' }, { status: 400 });
  }

  const supabase = createClient(supabaseUrl, supabaseKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const tokenHash = hashToken(rawToken);
  const { data: stateRows, error: lookupError } = await supabase.rpc(
    'get_bevel_state_by_apple_token',
    { p_token_hash: tokenHash },
  );

  if (lookupError) {
    const msg = String(lookupError.message || '').toLowerCase();
    if (msg.includes('could not find') || msg.includes('does not exist') || lookupError.code === '42883') {
      return NextResponse.json(
        {
          ok: false,
          error: 'Faltan las funciones SQL del webhook en Supabase. Ejecuta supabase_bevel_schema.sql en el SQL Editor.',
        },
        { status: 503 },
      );
    }
    return NextResponse.json({ ok: false, error: lookupError.message }, { status: 500 });
  }

  const row = Array.isArray(stateRows) ? stateRows[0] : stateRows;
  if (!row || !row.user_id) {
    return NextResponse.json(
      { ok: false, error: 'Token no reconocido o revocado.' },
      { status: 401 },
    );
  }

  const profile = validateProfile(row.profile, DEFAULT_BEVEL_PROFILE);
  const existingDays = validateDays(row.days) ?? [];
  const prevMeta = (row.sources_meta && typeof row.sources_meta === 'object'
    ? row.sources_meta
    : {}) as Partial<BevelSourcesMeta>;

  let importResult;
  try {
    importResult = parseAppleHealthWebhookPayload(parsedBody, existingDays, profile);
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Datos Apple Health inválidos.' },
      { status: 400 },
    );
  }

  const nextDays = importResult.days.slice(-180);
  const nextMeta: BevelSourcesMeta = {
    garminDaysCount: prevMeta.garminDaysCount ?? 0,
    ironsyncSessionsCount: prevMeta.ironsyncSessionsCount ?? 0,
    ...prevMeta,
    appleHealthLastImport: new Date().toISOString(),
    appleHealthDaysCount: importResult.daysImported,
  };

  const { data: savedOk, error: saveError } = await supabase.rpc(
    'save_bevel_state_by_apple_token',
    {
      p_token_hash: tokenHash,
      p_days: nextDays,
      p_sources_meta: nextMeta,
    },
  );

  if (saveError || savedOk !== true) {
    return NextResponse.json(
      { ok: false, error: saveError?.message || 'No se pudo guardar el estado actualizado.' },
      { status: 500 },
    );
  }

  const latest = nextDays[nextDays.length - 1];
  return NextResponse.json({
    ok: true,
    daysImported: importResult.daysImported,
    sleepNights: importResult.sleepNights,
    hrvRecords: importResult.hrvRecords,
    workoutsImported: importResult.workoutsImported,
    latestDate: latest?.date ?? null,
    recoveryScore: latest?.recoveryScore ?? null,
    sleepScore: latest?.sleepScore ?? null,
    strainScore: latest?.strainScore ?? null,
  });
}
