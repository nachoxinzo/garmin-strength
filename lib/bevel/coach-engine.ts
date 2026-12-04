import { supabase } from '@/lib/supabase';
import { evaluateHealthMonitor } from './scoring';
import type { StrengthCoachContext } from './strength-context-builder';
import type {
  BevelUserProfile,
  CoachMessage,
  DailyMetrics,
  PersonalBaseline,
} from './types';
import { sanitizeText } from './validation';

export interface DailyBriefing {
  headline: string;
  summary: string;
  trainingAdvice: string;
  sleepAdvice: string;
  tone: 'optimal' | 'moderate' | 'caution';
  anomalies: string[];
}

export interface ProactiveInsight {
  id: string;
  category: 'recovery' | 'sleep' | 'strain' | 'stress';
  title: string;
  metricBadge: string;
  description: string;
  recommendation: string;
  tone: 'positive' | 'neutral' | 'warning';
}

function formatHoursMin(totalMin: number): string {
  const h = Math.floor(totalMin / 60);
  const m = Math.round(totalMin % 60);
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

export function generateDailyBriefing(
  today: DailyMetrics,
  yesterday: DailyMetrics | undefined,
  baseline: PersonalBaseline,
  profile: BevelUserProfile
): DailyBriefing {
  const hrvDiff = Math.round(today.vitals.hrvMs - baseline.hrvMean);
  const rhrDiff = Math.round(today.vitals.rhrBpm - baseline.rhrMean);
  const healthItems = evaluateHealthMonitor(today.vitals, baseline);
  const anomalies = healthItems
    .filter((i) => i.status !== 'normal')
    .map((i) => `${i.label}: ${i.valueFormatted}${i.unit} (${i.deltaFormatted} vs base)`);

  const sleepDiffMin = today.sleep.totalSleepMin - profile.sleepGoalMin;
  const sleepDiffStr =
    sleepDiffMin >= 0
      ? `+${Math.round(sleepDiffMin)} min sobre objetivo`
      : `${Math.round(sleepDiffMin)} min bajo objetivo`;

  if (today.recoveryScore >= 67) {
    return {
      headline: `Sistema preparado para exigirte (${today.recoveryScore}% Recovery)`,
      summary: `Tu HRV nocturna (${today.vitals.hrvMs} ms, ${hrvDiff >= 0 ? '+' : ''}${hrvDiff} ms vs base) y FC en reposo (${today.vitals.rhrBpm} lpm) muestran una excelente respuesta parasimpática tras ${formatHoursMin(today.sleep.totalSleepMin)} de sueño.`,
      trainingAdvice: `Tu rango objetivo de Strain hoy es ${today.targetStrainMin}–${today.targetStrainMax}%. Ideal para sesión de umbral, intervalos o fuerza pesada (Zonas 3–5).`,
      sleepAdvice: `Mantén tu hora habitual de acostarte (~${today.sleep.bedTime}) para sostener esta racha (${sleepDiffStr}).`,
      tone: 'optimal',
      anomalies,
    };
  }

  if (today.recoveryScore >= 40) {
    const yesterdayLoad = yesterday ? ` tras el Strain de ${yesterday.strainScore}% de ayer` : '';
    return {
      headline: `Recuperación moderada (${today.recoveryScore}%) — dosifica la carga`,
      summary: `Tu HRV está en ${today.vitals.hrvMs} ms (${hrvDiff >= 0 ? '+' : ''}${hrvDiff} ms vs tu media de ${Math.round(baseline.hrvMean)} ms) y FC en reposo en ${today.vitals.rhrBpm} lpm${yesterdayLoad}.`,
      trainingAdvice: `Apunta a un Strain entre ${today.targetStrainMin} y ${today.targetStrainMax}%: cardio aeróbico suave en Zona 2, técnica o fuerza submáxima.`,
      sleepAdvice: `Prioriza 20–30 minutos extra de sueño esta noche (${sleepDiffStr}).`,
      tone: 'moderate',
      anomalies,
    };
  }

  return {
    headline: `Recuperación baja (${today.recoveryScore}%) — prioridad: descanso activo`,
    summary: `Se observa fatiga autonómica: HRV de ${today.vitals.hrvMs} ms (${hrvDiff} ms vs base) y FC en reposo elevada (${today.vitals.rhrBpm} lpm, ${rhrDiff >= 0 ? '+' : ''}${rhrDiff} lpm).`,
    trainingAdvice: `Limita el Strain a ${today.targetStrainMin}–${today.targetStrainMax}%: caminata ligera, movilidad o descanso completo.`,
    sleepAdvice: `Acuéstate al menos 45 min antes y evita cafeína después de las 14:00.`,
    tone: 'caution',
    anomalies,
  };
}

export function generateProactiveInsights(
  days: DailyMetrics[],
  baseline: PersonalBaseline,
  profile: BevelUserProfile
): ProactiveInsight[] {
  if (days.length === 0) return [];
  const latest = days[days.length - 1];
  const recent7 = days.slice(-7);
  const avgHrv7 = recent7.reduce((s, d) => s + d.vitals.hrvMs, 0) / recent7.length;
  const hrvTrendPct = ((avgHrv7 - baseline.hrvMean) / Math.max(1, baseline.hrvMean)) * 100;

  const avgSleep7 = recent7.reduce((s, d) => s + d.sleep.totalSleepMin, 0) / recent7.length;
  const sleepDebtMin = Math.round((profile.sleepGoalMin - avgSleep7) * 7);

  const avgStrain7 = recent7.reduce((s, d) => s + d.strainScore, 0) / recent7.length;
  const avgRec7 = recent7.reduce((s, d) => s + d.recoveryScore, 0) / recent7.length;

  return [
    {
      id: 'ins-hrv',
      category: 'recovery',
      title: 'Tendencia autonómica (HRV 7 días)',
      metricBadge: `${Math.round(avgHrv7)} ms media`,
      description: `Tu HRV media semanal (${Math.round(avgHrv7)} ms) está un ${Math.abs(hrvTrendPct).toFixed(1)}% ${hrvTrendPct >= 0 ? 'por encima' : 'por debajo'} de tu línea base (${Math.round(baseline.hrvMean)} ms).`,
      recommendation:
        hrvTrendPct >= 0
          ? 'Tu sistema nervioso asimila bien el volumen actual; puedes mantener o progresar ligeramente la intensidad.'
          : 'Reduce sesiones de alta intensidad 48h para permitir supercompensación vagal.',
      tone: hrvTrendPct >= -2 ? 'positive' : 'warning',
    },
    {
      id: 'ins-sleep',
      category: 'sleep',
      title: 'Deuda de sueño y fase reparadora',
      metricBadge: formatHoursMin(avgSleep7),
      description: `Promedias ${formatHoursMin(avgSleep7)}/noche frente a tu meta de ${formatHoursMin(profile.sleepGoalMin)}. Sueño profundo + REM hoy: ${latest.sleep.deepMin + latest.sleep.remMin} min.`,
      recommendation:
        sleepDebtMin > 60
          ? `Acumulas ~${formatHoursMin(sleepDebtMin)} de deuda semanal; suma 30 min hoy y mañana.`
          : 'Tu consistencia de sueño es sólida y sostiene una recuperación eficiente.',
      tone: sleepDebtMin > 90 ? 'warning' : 'positive',
    },
    {
      id: 'ins-strain',
      category: 'strain',
      title: 'Balance Strain vs Recovery',
      metricBadge: `${Math.round(avgStrain7)}% / ${Math.round(avgRec7)}%`,
      description: `En los últimos 7 días tu Strain medio fue ${Math.round(avgStrain7)}% frente a un Recovery medio de ${Math.round(avgRec7)}%.`,
      recommendation:
        avgStrain7 > avgRec7 + 8
          ? 'Carga ligeramente agresiva respecto a tu recuperación; programa un día de descarga.'
          : 'Relación carga-recuperación equilibrada para progreso sostenible.',
      tone: avgStrain7 > avgRec7 + 10 ? 'neutral' : 'positive',
    },
    {
      id: 'ins-energy',
      category: 'stress',
      title: 'Dinámica del Energy Bank',
      metricBadge: `${latest.energyCurrent}% actual`,
      description: `Arrancaste el día con ${latest.energyPeak}% en tu pico matinal (+${latest.energyRecharged}% recargado) y llevas -${latest.energyDrained}% de desgaste entre estrés (${latest.stressAvg} medio) y actividad.`,
      recommendation:
        latest.energyCurrent < 35
          ? 'Reserva baja: prioriza respiración nasal lenta o una desconexión de 15 min.'
          : 'Aún conservas buena reserva energética para finalizar la jornada sin fatiga residual.',
      tone: latest.energyCurrent < 35 ? 'warning' : 'neutral',
    },
  ];
}

export function buildBiometricContextPrompt(
  today: DailyMetrics,
  days: DailyMetrics[],
  baseline: PersonalBaseline,
  profile: BevelUserProfile,
  strengthContext?: StrengthCoachContext | null
): string {
  const recent = days.slice(-5).map((d) => ({
    date: d.date,
    recovery: d.recoveryScore,
    strain: d.strainScore,
    sleep: d.sleepScore,
    sleepMin: d.sleep.totalSleepMin,
    hrv: d.vitals.hrvMs,
    rhr: d.vitals.rhrBpm,
    energyCurrent: d.energyCurrent,
    stressAvg: d.stressAvg,
  }));

  return JSON.stringify({
    usuario: sanitizeText(profile.name, 40),
    objetivoSuenoMin: profile.sleepGoalMin,
    fcMax: profile.maxHr,
    hoy: {
      fecha: today.date,
      recoveryScore: today.recoveryScore,
      strainScore: today.strainScore,
      targetStrain: `${today.targetStrainMin}-${today.targetStrainMax}`,
      sleepScore: today.sleepScore,
      sleepTotalMin: today.sleep.totalSleepMin,
      deepMin: today.sleep.deepMin,
      remMin: today.sleep.remMin,
      efficiencyPct: today.sleep.efficiencyPct,
      energyBank: {
        actual: today.energyCurrent,
        picoMatinal: today.energyPeak,
        recargado: today.energyRecharged,
        gastado: today.energyDrained,
      },
      stress: { actual: today.stressCurrent, medio: today.stressAvg },
      vitales: today.vitals,
      entrenamientosHoy: today.workouts.map(
        (w) => `${sanitizeText(w.title, 60)} (${w.durationMin}m, FC ${w.avgHr} lpm)`
      ),
    },
    lineaBasePersonal: {
      hrvMediaMs: baseline.hrvMean,
      rhrMediaLpm: baseline.rhrMean,
      suenoMedioMin: baseline.sleepMeanMin,
      recoveryMedio: baseline.recoveryMean,
    },
    ultimos5Dias: recent,
    contextoFuerza: strengthContext ?? null,
  });
}

export function askLocalCoach(
  question: string,
  today: DailyMetrics,
  days: DailyMetrics[],
  baseline: PersonalBaseline,
  profile: BevelUserProfile,
  strengthContext?: StrengthCoachContext | null
): string {
  const q = sanitizeText(question, 400).toLowerCase();
  const hrvDelta = Math.round(today.vitals.hrvMs - baseline.hrvMean);
  const rhrDelta = Math.round(today.vitals.rhrBpm - baseline.rhrMean);
  const recent7 = days.slice(-7);
  const avgRec7 = Math.round(
    recent7.reduce((s, d) => s + d.recoveryScore, 0) / Math.max(1, recent7.length)
  );
  const avgStrain7 = Math.round(
    recent7.reduce((s, d) => s + d.strainScore, 0) / Math.max(1, recent7.length)
  );

  // Análisis específico de volumen muscular semanal
  if (
    q.includes('muscul') ||
    q.includes('múscul') ||
    q.includes('volumen') ||
    q.includes('series') ||
    q.includes('pecho') ||
    q.includes('espalda') ||
    q.includes('piern') ||
    q.includes('hombro') ||
    q.includes('brazo') ||
    q.includes('core') ||
    q.includes('desequilib')
  ) {
    const vol = strengthContext?.weeklyMuscleVolume ?? [];
    if (vol.length === 0) {
      return [
        `**Volumen Muscular Semanal:**`,
        `• Todavía no hay suficientes series registradas esta semana o rutina planificada para calcular tu balance muscular.`,
        `• Completa una sesión en **Entreno en Vivo** o configura tu **Plan Semanal** para analizar cada grupo muscular frente a su rango óptimo.`,
      ].join('\n');
    }
    const deficits = vol.filter((m) => m.status === 'deficit');
    const optimal = vol.filter((m) => m.status === 'optimal');
    const high = vol.filter((m) => m.status === 'high');
    const lines = [
      `**Balance de Volumen Muscular Semanal (${strengthContext?.volumeLast7dKg?.toLocaleString('es-ES') ?? 0} kg últimos 7d):**`,
      ...vol.map((m) => {
        const effective = Math.max(m.recordedSets, m.plannedSets);
        const tag = m.status === 'optimal' ? 'Óptimo' : m.status === 'deficit' ? 'Déficit' : 'Alto';
        return `• **${m.muscle}:** ${effective} series (${m.recordedSets} hechas / ${m.plannedSets} planif.) — rango ${m.targetMin}–${m.targetMax} [${tag}]`;
      }),
    ];
    if (deficits.length > 0) {
      lines.push(
        `• **Prioridad de ajuste:** añade 2–3 series semanales a **${deficits.map((d) => d.muscle).join(', ')}** para entrar en zona óptima de hipertrofia.`
      );
    } else if (high.length > 0) {
      lines.push(
        `• **Control de fatiga:** **${high.map((h) => h.muscle).join(', ')}** supera su techo semanal; vigila el RIR (deja 1–2 reps en recámara) con tu Recovery actual (${today.recoveryScore}%).`
      );
    } else if (optimal.length === vol.length) {
      lines.push(`• Todos los grupos musculares están dentro de su rango semanal óptimo.`);
    }
    return lines.join('\n');
  }

  // Análisis de progresión, e1RM y mesetas
  if (
    q.includes('progres') ||
    q.includes('meseta') ||
    q.includes('estanc') ||
    q.includes('peso') ||
    q.includes('1rm') ||
    q.includes('récord') ||
    q.includes('record')
  ) {
    const topEx = strengthContext?.topExercises ?? [];
    if (topEx.length === 0) {
      return [
        `**Progresión de Fuerza:**`,
        `• Aún no hay registros recientes de ejercicios con historial de progresión.`,
        `• Registra tus series en **Entreno en Vivo** o importa tu CSV de Hevy para seguir tu **e1RM** y detectar mesetas automáticamente.`,
      ].join('\n');
    }
    const stalled = topEx.filter((e) => e.isStalled);
    const lines = [
      `**Estado de Progresión y Cargas (${strengthContext?.sessionsLast28d ?? 0} sesiones en 28d):**`,
      ...topEx.slice(0, 5).map(
        (e) =>
          `• **${e.name}:** ${e.lastWeightKg} kg × ${e.lastReps} reps (e1RM **${e.estimated1RM} kg** · esfuerzo ${e.effortRating === 'easy' ? 'fácil' : e.effortRating === 'hard' ? 'duro' : 'óptimo'})`
      ),
    ];
    if (stalled.length > 0) {
      lines.push(
        `• **Mesetas detectadas:** ${stalled.map((s) => s.name).join(', ')}. Baja un 5–10% la carga 1 semana o cambia el rango de repeticiones (+2–3 reps) para desbloquear la progresión.`
      );
    } else {
      lines.push(
        `• Sin mesetas acumuladas: con Recovery del **${today.recoveryScore}%**, intenta consolidar repeticiones antes de subir +2.5 kg en los ejercicios marcados como *fácil* u *óptimo*.`
      );
    }
    return lines.join('\n');
  }

  if (
    q.includes('entren') ||
    q.includes('hiit') ||
    q.includes('fuerza') ||
    q.includes('cardio') ||
    q.includes('rutina') ||
    q.includes('hoy') ||
    q.includes('sesi') ||
    q.includes('train') ||
    q.includes('workout')
  ) {
    const remaining = Math.max(0, today.targetStrainMax - today.strainScore);
    const recMode =
      today.recoveryScore >= 67
        ? 'alta intensidad o fuerza progresiva (RIR 1–2, buscando progresión en básicos)'
        : today.recoveryScore >= 40
          ? 'fuerza técnica moderada (RIR 2–3) o cardio aeróbico en Zona 2'
          : 'descarga técnica ligera, movilidad o descanso completo';

    const lines = [
      `**Plan de entrenamiento para hoy (${today.date}):**`,
      `• **Biometría:** Recovery del **${today.recoveryScore}%** (HRV ${today.vitals.hrvMs} ms, ${hrvDelta >= 0 ? '+' : ''}${hrvDelta} ms vs base) · Strain actual **${today.strainScore}%** (objetivo ${today.targetStrainMin}–${today.targetStrainMax}%).`,
    ];

    if (strengthContext?.todayPlannedRoutine) {
      lines.push(
        `• **Rutina planificada hoy (${strengthContext.todayPlannedRoutine.name}):** ${strengthContext.todayPlannedRoutine.blocksCount} ejercicios — ${strengthContext.todayPlannedRoutine.exercises.slice(0, 3).join(' · ')}.`
      );
    }
    if (strengthContext?.localFatigue && strengthContext.localFatigue.lowerBody !== 'low') {
      lines.push(
        `• **Fatiga de piernas (${strengthContext.localFatigue.lowerBody}):** por carga reciente de carrera/bici, modera 1 serie en sentadilla/bisagra si notas pesadez.`
      );
    }
    if (strengthContext && strengthContext.recentSessions.length > 0) {
      const lastSess = strengthContext.recentSessions[0];
      lines.push(
        `• **Última sesión de fuerza (${lastSess.date} · ${lastSess.title}):** ${lastSess.totalSets} series, ${lastSess.totalVolumeKg.toLocaleString('es-ES')} kg${lastSess.avgRpe ? ` (RPE medio ${lastSess.avgRpe})` : ''}.`
      );
    }
    lines.push(
      remaining > 10
        ? `• **Recomendación:** Tienes **${remaining} puntos** de margen de carga; te encaja **${recMode}**.`
        : `• **Recomendación:** Estás cerca del techo diario de Strain; prioriza técnica limpia y buena recuperación tras entrenar.`
    );
    return lines.join('\n');
  }

  if (
    q.includes('hrv') ||
    q.includes('recup') ||
    q.includes('recovery') ||
    q.includes('fc') ||
    q.includes('puls')
  ) {
    return [
      `**Análisis de tu Recovery (${today.recoveryScore}%) y biometría:**`,
      `• **HRV:** ${today.vitals.hrvMs} ms (${hrvDelta >= 0 ? '+' : ''}${hrvDelta} ms respecto a tu media personal de ${Math.round(baseline.hrvMean)} ms).`,
      `• **FC en Reposo:** ${today.vitals.rhrBpm} lpm (${rhrDelta >= 0 ? '+' : ''}${rhrDelta} lpm vs base de ${Math.round(baseline.rhrMean)} lpm).`,
      `• **Otros vitales:** Frec. respiratoria ${today.vitals.respRate.toFixed(1)} rpm · SpO2 ${today.vitals.spo2Pct.toFixed(1)}% · Temp. piel ${today.vitals.skinTempDeltaC >= 0 ? '+' : ''}${today.vitals.skinTempDeltaC.toFixed(2)}°C.`,
      today.recoveryScore >= 67
        ? `• Tu sistema nervioso autónomo muestra predominio parasimpático y alta disponibilidad física.`
        : `• Hay señales leves de carga acumulada; cuidar el descanso hoy acelerará el rebote de tu HRV mañana.`,
    ].join('\n');
  }

  if (
    q.includes('sueñ') ||
    q.includes('dorm') ||
    q.includes('sleep') ||
    q.includes('rem') ||
    q.includes('profund')
  ) {
    const deepPct = Math.round(
      (today.sleep.deepMin / Math.max(1, today.sleep.totalSleepMin)) * 100
    );
    const remPct = Math.round(
      (today.sleep.remMin / Math.max(1, today.sleep.totalSleepMin)) * 100
    );
    const diffGoal = today.sleep.totalSleepMin - profile.sleepGoalMin;
    return [
      `**Desglose de tu Sleep Score (${today.sleepScore}%):**`,
      `• **Duración total:** ${formatHoursMin(today.sleep.totalSleepMin)} (${diffGoal >= 0 ? '+' : ''}${Math.round(diffGoal)} min frente a tu meta de ${formatHoursMin(profile.sleepGoalMin)}), con **${today.sleep.efficiencyPct}% de eficiencia**.`,
      `• **Arquitectura:** Profundo ${today.sleep.deepMin} min (${deepPct}%) · REM ${today.sleep.remMin} min (${remPct}%) · Ligero ${today.sleep.coreMin} min.`,
      `• **Plan para esta noche:** Acuéstate alrededor de las **${today.sleep.bedTime}**, cena al menos 2h antes y evita pantallas intensas en los últimos 30 min para proteger la primera ventana de sueño profundo.`,
    ].join('\n');
  }

  if (
    q.includes('energy') ||
    q.includes('energ') ||
    q.includes('estr') ||
    q.includes('stress') ||
    q.includes('cans')
  ) {
    return [
      `**Estado de Energy Bank (${today.energyCurrent}%) y Stress:**`,
      `• Arrancaste la mañana con un pico de **${today.energyPeak}%** (+${today.energyRecharged}% recargado durante la noche).`,
      `• El desgaste acumulado hoy es de **-${today.energyDrained}%**, con un estrés medio diurno de **${today.stressAvg}/100** (actual: ${today.stressCurrent}/100).`,
      today.energyCurrent < 40
        ? `• Tu reserva está por debajo del 40%: una pausa de 15 min de respiración diafragmática o siesta breve de 20 min puede frenar la caída.`
        : `• Conservas una reserva saludable para afrontar el resto del día sin comprometer el descanso nocturno.`,
    ].join('\n');
  }

  return [
    `**Resumen de tu Entrenador — ${today.date}:**`,
    `• **Recovery:** ${today.recoveryScore}% (media 7d: ${avgRec7}%) · **Sleep:** ${today.sleepScore}% (${formatHoursMin(today.sleep.totalSleepMin)})`,
    `• **Strain:** ${today.strainScore}% (objetivo ${today.targetStrainMin}–${today.targetStrainMax}%, media 7d: ${avgStrain7}%)`,
    `• **Energy Bank:** ${today.energyCurrent}% disponible · **Stress medio:** ${today.stressAvg}/100`,
    `• **Siguiente paso:** ${
      today.recoveryScore >= 67
        ? 'Aprovecha tu buena disposición para tu sesión principal dentro de la ventana objetivo.'
        : 'Prioriza ritmo aeróbico suave, buena hidratación y acostarte puntual hoy.'
    }`,
  ].join('\n');
}

export async function askServerCoach(
  provider: 'gemini' | 'openai',
  history: CoachMessage[],
  biometricContext: string
): Promise<{ reply: string; engine: 'gemini' | 'openai' }> {
  const recentMsgs = history.slice(-6).map((m) => ({
    role: m.role,
    content: sanitizeText(m.content, 600, true),
  }));
  const cleanContext = biometricContext.slice(0, 14000);

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (supabase) {
    try {
      const { data } = await supabase.auth.getSession();
      const jwt = data.session?.access_token;
      if (jwt) headers.Authorization = `Bearer ${jwt}`;
    } catch {
      // Sin sesión activa
    }
  }

  const res = await fetch('/api/bevel/coach', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      provider,
      history: recentMsgs,
      biometricContext: cleanContext,
    }),
  });

  if (!res.ok) {
    const errData = await res.json().catch(() => ({}));
    throw new Error(String(errData?.error || `Error del proxy IA (${res.status})`));
  }

  const data = await res.json();
  if (!data?.reply) throw new Error('El servidor no devolvió respuesta.');
  return { reply: String(data.reply), engine: provider };
}
