import { NextResponse } from 'next/server';
import { EXERCISE_CATALOG, EquipmentType, MuscleGroup } from '@/lib/exercise-catalog';
import type { RecentExerciseEntry } from '@/lib/recent-training-context';
import {
  DEFAULT_GYM_PROFILE,
  generateSmartLocalRoutine,
  isExerciseAllowedForProfile,
  MyGymProfile,
  resolveEffectiveGymProfile,
  SmartGenerateInput,
  TrainingEnvironment,
} from '@/lib/smart-workout-engine';
import { isSupabaseConfigured, supabase } from '@/lib/supabase';
import { WorkoutExerciseBlock } from '@/lib/types';
import { checkRateLimit, getClientIp } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

const VALID_MUSCLES = new Set<MuscleGroup>([
  'Pecho',
  'Espalda',
  'Piernas',
  'Hombros',
  'Brazos',
  'Core',
]);

function sanitizeRecentExercises(raw: unknown): RecentExerciseEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: RecentExerciseEntry[] = [];
  for (const item of raw.slice(0, 35)) {
    if (!item || typeof item !== 'object') continue;
    const o = item as Record<string, unknown>;
    const name = String(o.name || '').trim().slice(0, 80);
    if (!name) continue;
    const mg = VALID_MUSCLES.has(o.muscleGroup as MuscleGroup)
      ? (o.muscleGroup as MuscleGroup)
      : undefined;
    out.push({
      id: typeof o.id === 'string' ? o.id.slice(0, 60) : undefined,
      name,
      muscleGroup: mg,
      pattern: typeof o.pattern === 'string' ? o.pattern.slice(0, 40) : undefined,
      date: String(o.date || '').slice(0, 10),
      sets: Math.min(30, Math.max(1, Math.round(Number(o.sets) || 3))),
    });
  }
  return out;
}

function sanitizeIdList(raw: unknown, maxLen: number): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(0, maxLen)
    .map((v) => String(v || '').trim().slice(0, 60))
    .filter(Boolean);
}

function sanitizeWeeklySets(raw: unknown): Partial<Record<MuscleGroup, number>> {
  if (!raw || typeof raw !== 'object') return {};
  const out: Partial<Record<MuscleGroup, number>> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (VALID_MUSCLES.has(k as MuscleGroup)) {
      const n = Number(v);
      if (Number.isFinite(n) && n >= 0 && n <= 120) {
        out[k as MuscleGroup] = Math.round(n);
      }
    }
  }
  return out;
}

export async function POST(req: Request) {
  try {
    const clientIp = getClientIp(req);
    const rate = checkRateLimit(`smart-gen:${clientIp}`, 20, 10 * 60 * 1000);
    if (!rate.success) {
      return NextResponse.json(
        { error: `Límite de generaciones alcanzado. Espera ${rate.resetSeconds} segundos.` },
        { status: 429, headers: { 'Retry-After': String(rate.resetSeconds) } }
      );
    }

    const body = await req.json().catch(() => null);
    if (!body || typeof body.prompt !== 'string' || !body.prompt.trim()) {
      return NextResponse.json(
        { error: 'Describe qué entrenamiento quieres generar.' },
        { status: 400 }
      );
    }

    const prompt = body.prompt.trim().slice(0, 600);
    const rawEnv = body.gymProfile?.environment;
    const env: TrainingEnvironment =
      rawEnv === 'home_minimal' || rawEnv === 'home_no_equipment' || rawEnv === 'gym'
        ? rawEnv
        : 'gym';
    const baseProfile: MyGymProfile = {
      availableEquipment:
        Array.isArray(body.gymProfile?.availableEquipment) &&
        body.gymProfile.availableEquipment.length > 0
          ? (body.gymProfile.availableEquipment as EquipmentType[])
          : DEFAULT_GYM_PROFILE.availableEquipment,
      avoidLowerBackFatigue: Boolean(body.gymProfile?.avoidLowerBackFatigue),
      gymName: String(body.gymProfile?.gymName || DEFAULT_GYM_PROFILE.gymName).slice(0, 60),
      environment: env,
    };
    const { effectiveProfile: gymProfile, isHome } = resolveEffectiveGymProfile(baseProfile, prompt);
    const durationMinutes = ([45, 60, 75, 90].includes(body.durationMinutes)
      ? body.durationMinutes
      : 60) as 45 | 60 | 75 | 90;
    const goal = (['hypertrophy', 'strength', 'powerbuilding'].includes(body.goal)
      ? body.goal
      : 'hypertrophy') as 'hypertrophy' | 'strength' | 'powerbuilding';
    const knownWeights: Record<string, number> =
      body.knownWeights && typeof body.knownWeights === 'object' ? body.knownWeights : {};
    const wellness = body.wellness && typeof body.wellness === 'object' ? body.wellness : null;
    const weeklyMuscleDeficits = Array.isArray(body.weeklyMuscleDeficits)
      ? body.weeklyMuscleDeficits
          .slice(0, 10)
          .map((m: unknown) => String(m).slice(0, 40) as MuscleGroup)
      : [];
    const deloadMode = Boolean(body.deloadMode);

    const recentExercises = sanitizeRecentExercises(body.recentExercises);
    const recentExerciseIds = sanitizeIdList(body.recentExerciseIds, 40);
    const last48hExerciseIds = sanitizeIdList(body.last48hExerciseIds, 25);
    const weeklySetsByMuscle = sanitizeWeeklySets(body.weeklySetsByMuscle);
    const avoidRecentRepeats = body.avoidRecentRepeats !== false;
    const excludeExerciseIds = sanitizeIdList(body.excludeExerciseIds, 25);

    const localInput: SmartGenerateInput = {
      prompt,
      gymProfile,
      durationMinutes,
      goal,
      knownWeights,
      wellness,
      weeklyMuscleDeficits,
      deloadMode,
      recentExercises,
      recentExerciseIds,
      last48hExerciseIds,
      weeklySetsByMuscle,
      avoidRecentRepeats,
      excludeExerciseIds,
    };

    // Proteger la cuota de GEMINI_API_KEY: exigir sesión autenticada en Supabase si está configurado;
    // los usuarios sin sesión usan de forma segura el motor determinista local sin coste.
    let canUsePaidGemini = false;
    const geminiKey = process.env.GEMINI_API_KEY;
    if (geminiKey) {
      if (isSupabaseConfigured() && supabase) {
        const authHeader = req.headers.get('authorization');
        const jwt = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
        if (jwt) {
          const { data: authData } = await supabase.auth
            .getUser(jwt)
            .catch(() => ({ data: { user: null } }));
          canUsePaidGemini = Boolean(authData?.user);
        }
      } else {
        canUsePaidGemini = process.env.NODE_ENV !== 'production';
      }
    }

    if (!geminiKey || !canUsePaidGemini) {
      return NextResponse.json(generateSmartLocalRoutine(localInput));
    }

    // Filtrar catálogo al equipamiento y entorno reales del usuario para el prompt de Gemini
    const allowedCatalog = EXERCISE_CATALOG.filter((ex) =>
      isExerciseAllowedForProfile(ex, gymProfile),
    );
    const catalogSummary = allowedCatalog
      .map((ex) => `${ex.id} | ${ex.name} (${ex.muscleGroup}, ${ex.equipment}, Tier ${ex.tier})`)
      .join('\n');

    const recentExercisesText =
      recentExercises.length > 0
        ? recentExercises
            .map(
              (r) =>
                `${r.date || 'reciente'} | ${r.name}${r.id ? ` [${r.id}]` : ''} | ${r.muscleGroup || 'General'} | ${r.sets} series`,
            )
            .join('\n')
        : 'Sin historial reciente registrado.';

    const weeklySetsText =
      Object.keys(weeklySetsByMuscle).length > 0
        ? JSON.stringify(weeklySetsByMuscle)
        : 'Sin datos de series esta semana.';

    const systemInstruction = `Eres un entrenador experto en fuerza e hipertrofia y biomecánica de entrenamiento.
Debes diseñar una rutina optimizada para Garmin Fénix 8 eligiendo EXCLUSIVAMENTE IDs exactos de la lista PERMITIDA.
Restricciones del entorno del usuario ("${gymProfile.gymName}", modo ${gymProfile.environment || 'gym'}):
- Equipamiento permitido: ${gymProfile.availableEquipment.join(', ')}${isHome ? '\n- MODO EN CASA ACTIVO: selecciona exclusivamente ejercicios viables en un salón/habitación (sin máquinas, racks ni barra de dominadas).' : ''}
- Evitar fatiga lumbar: ${gymProfile.avoidLowerBackFatigue ? 'SÍ' : 'NO'}
- Objetivo: ${goal}
- Duración objetivo: ${durationMinutes} minutos
- Cargas conocidas del usuario (ID -> kg): ${JSON.stringify(knownWeights)}
- Principios científicos obligatorios:
  1) Hipertrofia mediada por estiramiento: incluye al menos 1 ejercicio con máxima tensión en estiramiento (ej. press inclinado mancuernas, extensión tríceps overhead, curl inclinado, curl femoral sentado).
  2) Ratio Estímulo-Fatiga (SFR): máximo 2 compuestos axiales pesados por sesión; ordena Tier 1 primero y aislamientos al final.
  3) Descansos basados en evidencia: >=150s en compuestos Tier 1, 60-90s en aislamientos Tier 3.
  4) Déficits semanales actuales del atleta: ${weeklyMuscleDeficits.length > 0 ? weeklyMuscleDeficits.join(', ') : 'ninguno'}.
  5) Modo Descarga (Deload): ${deloadMode ? 'ACTIVO (-40% series, RIR 3, mantener peso)' : 'NO'}.
  6) Rotación y variedad semanal (${avoidRecentRepeats ? 'ACTIVA' : 'OPCIONAL'}):
     - Ejercicios realizados en los últimos 7 días:
${recentExercisesText}
     - IDs recientes (7d): ${JSON.stringify(recentExerciseIds)}
     - IDs últimas 48h: ${JSON.stringify(last48hExerciseIds)}
     - IDs excluidos para ofrecer variante nueva: ${JSON.stringify(excludeExerciseIds)}
     - Series acumuladas esta semana por grupo muscular: ${weeklySetsText}
     ${avoidRecentRepeats ? '- REGLA OBLIGATORIA DE VARIEDAD: NO repitas los IDs recientes de los últimos 7 días (ni bajo ningún concepto los de las últimas 48h ni los IDs excluidos) mientras exista otro ejercicio válido para el mismo grupo muscular y equipamiento en la LISTA PERMITIDA. Varía ángulos, agarres e implementos (ej. barra → mancuernas/máquina, plano → inclinado, jalón → remo, sentadilla libre → prensa/búlgara). Si el usuario pide una rutina teniendo en cuenta lo hecho esta semana sin nombrar músculos concretos, prioriza los grupos musculares con MENOS series esta semana. Explica brevemente en coachRationale qué ejercicios recientes evitaste repetir y qué variantes nuevas elegiste.' : ''}
${wellness ? `- Contexto Garmin/Salud (Multideporte, Sueño y Recuperación): Readiness ${wellness.readinessIndex}/100, Sueño ${wellness.sleep?.durationHours ?? 'N/D'}h, HRV ${wellness.recovery?.hrvLastNight ?? 'N/D'} ms, Body Battery ${wellness.recovery?.bodyBatteryCurrent ?? 'N/D'}, Fatiga piernas (48h) ${wellness.lowerBodyFatigue}, Fatiga tren superior (48h) ${wellness.upperBodyFatigue}, Minutos semanales por deporte ${JSON.stringify(wellness.weeklySportMinutes)}. Adapta volumen, RIR y selección si la recuperación es baja o hay fatiga acumulada.` : ''}

Responde ÚNICAMENTE con JSON válido con este esquema:
{
  "routineName": "string (máximo 16 caracteres)",
  "coachRationale": "string (explicación breve en español de la selección biomecánica, variedad respecto a la semana y progresión)",
  "blocks": [
    {
      "exerciseId": "id exacto de la lista",
      "sets": number (2-6),
      "reps": number (4-20),
      "weightKg": number (0-300),
      "restSeconds": number (45-240)
    }
  ]
}

LISTA PERMITIDA DE EJERCICIOS:
${catalogSummary}`;

    const geminiRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': geminiKey,
        },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{ text: systemInstruction }],
          },
          contents: [
            {
              role: 'user',
              parts: [{ text: `SOLICITUD DEL ATLETA: ${prompt}` }],
            },
          ],
          generationConfig: {
            responseMimeType: 'application/json',
            temperature: 0.55,
          },
        }),
      },
    );

    if (!geminiRes.ok) {
      return NextResponse.json(generateSmartLocalRoutine(localInput));
    }

    const geminiData = await geminiRes.json();
    const rawText = geminiData?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) {
      return NextResponse.json(generateSmartLocalRoutine(localInput));
    }

    const parsedJson = JSON.parse(rawText);
    const catalogById = new Map(allowedCatalog.map((ex) => [ex.id, ex]));
    const seenIds = new Set<string>();
    const validBlocks: WorkoutExerciseBlock[] = [];

    if (Array.isArray(parsedJson.blocks)) {
      for (let i = 0; i < parsedJson.blocks.length; i++) {
        const rawBlock = parsedJson.blocks[i];
        const catalogEx = catalogById.get(String(rawBlock?.exerciseId));
        if (!catalogEx || seenIds.has(catalogEx.id)) continue;
        seenIds.add(catalogEx.id);

        const sets = Math.min(8, Math.max(1, Math.round(Number(rawBlock.sets) || 3)));
        const reps = Math.min(30, Math.max(1, Math.round(Number(rawBlock.reps) || 10)));
        const weightKg = Math.min(400, Math.max(0, Number(rawBlock.weightKg) || 0));
        const restSeconds = Math.min(
          300,
          Math.max(30, Math.round(Number(rawBlock.restSeconds) || 90)),
        );

        validBlocks.push({
          id: `ai-${Date.now()}-${i}`,
          exercise: catalogEx,
          sets,
          reps,
          weightKg,
          suggestedWeightKg: knownWeights[catalogEx.id] || undefined,
          restSeconds,
        });
      }
    }

    if (validBlocks.length === 0) {
      return NextResponse.json(generateSmartLocalRoutine(localInput));
    }

    return NextResponse.json({
      routine: {
        id: `ai-routine-${Date.now()}`,
        name: String(parsedJson.routineName || 'IA Coach').slice(0, 16),
        warmupSeconds: 300,
        cooldownSeconds: 180,
        blocks: validBlocks,
      },
      coachRationale: String(
        parsedJson.coachRationale ||
          'Rutina generada por IA adaptada al equipamiento disponible y con variedad respecto a tu semana.',
      ),
      source: 'gemini',
    });
  } catch (err) {
    console.error('Error en /api/routines/smart-generate:', err);
    return NextResponse.json(
      { error: 'No se pudo generar la rutina inteligente en este momento.' },
      { status: 500 },
    );
  }
}
