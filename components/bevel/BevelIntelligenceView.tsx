'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Bot, Dumbbell, Send, Sparkles, TrendingUp, Watch } from 'lucide-react';
import {
  askLocalCoach,
  askServerCoach,
  buildBiometricContextPrompt,
  generateDailyBriefing,
  generateProactiveInsights,
} from '@/lib/bevel/coach-engine';
import {
  buildStrengthCoachContext,
  StrengthCoachContext,
} from '@/lib/bevel/strength-context-builder';
import type {
  BevelUserProfile,
  CoachMessage,
  DailyMetrics,
  PersonalBaseline,
} from '@/lib/bevel/types';
import { sanitizeText } from '@/lib/bevel/validation';

interface BevelIntelligenceViewProps {
  today?: DailyMetrics;
  yesterday?: DailyMetrics;
  days: DailyMetrics[];
  baseline: PersonalBaseline;
  profile: BevelUserProfile;
  messages: CoachMessage[];
  aiCapabilities: { geminiConfigured: boolean; openaiConfigured: boolean };
  onAddMessages: (msgs: CoachMessage[]) => void;
  onOpenSources: () => void;
}

const SUGGESTIONS = [
  '¿Cómo entrenar hoy según mi Recovery?',
  'Analiza mi volumen muscular semanal',
  '¿Qué ejercicios tengo estancados?',
  'Analiza mi HRV y recuperación',
  'Plan de sueño para esta noche',
];

function renderFormattedText(text: string): React.ReactNode {
  return text.split('\n').map((line, i) => {
    const parts = line.split(/(\*\*[^*]+\*\*)/g);
    return (
      <p key={i} className={i > 0 ? 'mt-1.5' : ''}>
        {parts.map((part, j) =>
          part.startsWith('**') && part.endsWith('**') ? (
            <strong key={j} className="font-semibold text-foreground">
              {part.slice(2, -2)}
            </strong>
          ) : (
            <span key={j}>{part}</span>
          )
        )}
      </p>
    );
  });
}

export const BevelIntelligenceView: React.FC<BevelIntelligenceViewProps> = ({
  today,
  yesterday,
  days,
  baseline,
  profile,
  messages,
  aiCapabilities,
  onAddMessages,
  onOpenSources,
}) => {
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [selectedEngine, setSelectedEngine] = useState<'local' | 'gemini' | 'openai'>(
    aiCapabilities.geminiConfigured
      ? 'gemini'
      : aiCapabilities.openaiConfigured
        ? 'openai'
        : 'local'
  );
  const [strengthContext, setStrengthContext] = useState<StrengthCoachContext | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (aiCapabilities.geminiConfigured) setSelectedEngine('gemini');
    else if (aiCapabilities.openaiConfigured) setSelectedEngine('openai');
  }, [aiCapabilities.geminiConfigured, aiCapabilities.openaiConfigured]);

  useEffect(() => {
    let active = true;
    buildStrengthCoachContext()
      .then((ctx) => {
        if (active) setStrengthContext(ctx);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [days.length]);

  const briefing = useMemo(
    () => (today ? generateDailyBriefing(today, yesterday, baseline, profile) : null),
    [today, yesterday, baseline, profile]
  );

  const insights = useMemo(
    () => (days.length > 0 ? generateProactiveInsights(days, baseline, profile) : []),
    [days, baseline, profile]
  );

  if (!today || !briefing || days.length === 0) {
    return (
      <div className="bg-card border border-border/70 rounded-3xl p-6 sm:p-8 text-center space-y-4 saas-card">
        <div className="mx-auto h-12 w-12 rounded-2xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
          <Sparkles className="h-6 w-6" />
        </div>
        <div className="max-w-md mx-auto space-y-1.5">
          <h3 className="text-lg font-bold text-foreground">
            Tu Entrenador está listo para analizar tus datos
          </h3>
          <p className="text-xs sm:text-sm text-muted-foreground">
            Sincroniza tu cuenta de Garmin Connect, importa Apple Health o registra métricas manualmente para generar tu briefing diario e insights.
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenSources}
          className="min-h-[42px] inline-flex items-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white px-5 py-2.5 text-xs font-semibold transition-all"
        >
          <Watch className="h-4 w-4" />
          <span>Ir a Fuentes y Datos</span>
        </button>
      </div>
    );
  }

  const handleSend = async (promptText?: string) => {
    const text = sanitizeText(promptText ?? input, 600, true);
    if (!text || loading) return;

    setInput('');
    setErrorMsg(null);

    const userMsg: CoachMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: text,
      timestamp: new Date().toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' }),
    };

    setLoading(true);
    try {
      let replyText = '';
      let usedEngine: 'local' | 'gemini' | 'openai' = 'local';

      const canUseExternal =
        (selectedEngine === 'gemini' && aiCapabilities.geminiConfigured) ||
        (selectedEngine === 'openai' && aiCapabilities.openaiConfigured);

      if (canUseExternal && (selectedEngine === 'gemini' || selectedEngine === 'openai')) {
        try {
          const ctx = buildBiometricContextPrompt(
            today,
            days,
            baseline,
            profile,
            strengthContext,
          );
          const result = await askServerCoach(selectedEngine, [...messages, userMsg], ctx);
          replyText = result.reply;
          usedEngine = result.engine;
        } catch (err) {
          setErrorMsg(
            `${err instanceof Error ? err.message : 'Error LLM'} — usando Motor Local Inteligente.`
          );
          replyText = askLocalCoach(text, today, days, baseline, profile, strengthContext);
          usedEngine = 'local';
        }
      } else {
        replyText = askLocalCoach(text, today, days, baseline, profile, strengthContext);
      }

      const botMsg: CoachMessage = {
        id: `a-${Date.now() + 1}`,
        role: 'assistant',
        content: replyText,
        timestamp: new Date().toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' }),
        engine: usedEngine,
      };

      onAddMessages([userMsg, botMsg]);
      setTimeout(() => {
        scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
      }, 60);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header Hero */}
      <div className="bg-card border border-border/70 rounded-3xl p-5 sm:p-6 saas-card">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="h-11 w-11 rounded-2xl bg-gradient-to-br from-emerald-500/20 via-sky-500/20 to-indigo-500/20 flex items-center justify-center text-emerald-600 dark:text-emerald-400">
              <Sparkles className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-lg font-bold tracking-tight text-foreground">
                  Entrenador
                </h2>
                {strengthContext && (
                  <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20 inline-flex items-center gap-1 tabular-nums">
                    <Dumbbell className="w-3 h-3" />
                    Fuerza conectada: {strengthContext.sessionsLast28d} sesiones (28d)
                  </span>
                )}
              </div>
              <p className="text-xs text-muted-foreground">
                Entrenador biométrico y de fuerza conectado en tiempo real a tus métricas de {today.date}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            {(
              [
                { id: 'local' as const, label: 'Motor Local', enabled: true },
                { id: 'gemini' as const, label: 'Gemini', enabled: aiCapabilities.geminiConfigured },
                { id: 'openai' as const, label: 'OpenAI', enabled: aiCapabilities.openaiConfigured },
              ] as const
            )
              .filter((opt) => opt.enabled)
              .map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setSelectedEngine(opt.id)}
                  className={`min-h-[36px] px-3 py-1 rounded-full text-xs font-semibold border transition-all ${
                    selectedEngine === opt.id
                      ? 'bg-emerald-600 border-emerald-600 text-white'
                      : 'bg-muted/40 border-border/70 text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
          </div>
        </div>

        <div className="mt-4 rounded-2xl bg-muted/35 border border-border/70 p-4">
          <p className="text-xs font-semibold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
            Resumen Ejecutivo de Hoy
          </p>
          <p className="mt-1 text-sm font-semibold text-foreground">{briefing.headline}</p>
          <p className="mt-1 text-xs text-muted-foreground leading-relaxed">
            {briefing.summary} {briefing.sleepAdvice}
          </p>
          {briefing.anomalies.length > 0 && (
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {briefing.anomalies.map((a, idx) => (
                <span
                  key={idx}
                  className="rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 px-2.5 py-0.5 text-[11px] font-medium"
                >
                  Alerta: {a}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Proactive Insights Grid */}
      <div>
        <div className="flex items-center gap-2 mb-3 px-1">
          <TrendingUp className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
          <h3 className="text-sm font-semibold text-foreground">
            Insights Proactivos (últimos 7 días)
          </h3>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {insights.map((ins) => (
            <div
              key={ins.id}
              className="bg-card border border-border/70 rounded-2xl p-4 flex flex-col justify-between saas-card"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-foreground">{ins.title}</span>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold tabular-nums ${
                      ins.tone === 'positive'
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : ins.tone === 'warning'
                          ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                          : 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                    }`}
                  >
                    {ins.metricBadge}
                  </span>
                </div>
                <p className="mt-2 text-xs text-muted-foreground leading-relaxed">
                  {ins.description}
                </p>
              </div>
              <p className="mt-2.5 pt-2.5 border-t border-border/60 text-xs font-medium text-foreground">
                {ins.recommendation}
              </p>
            </div>
          ))}
        </div>
      </div>

      {/* Interactive Coach Chat */}
      <div className="bg-card border border-border/70 rounded-3xl p-4 sm:p-5 flex flex-col saas-card">
        <div className="flex items-center justify-between pb-3 border-b border-border/70">
          <div className="flex items-center gap-2">
            <Bot className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            <span className="text-sm font-semibold text-foreground">Chat con tu Entrenador</span>
          </div>
          <span className="text-[11px] text-muted-foreground tabular-nums">
            Recovery {today.recoveryScore}% &middot; Strain {today.strainScore}% &middot; Energy{' '}
            {today.energyCurrent}%
          </span>
        </div>

        <div ref={scrollRef} className="my-4 space-y-3 max-h-[340px] overflow-y-auto pr-1">
          {messages.length === 0 && (
            <p className="text-xs text-muted-foreground text-center py-4">
              Pregunta sobre tu recuperación, carga óptima de hoy o cómo afecta tu sueño a la fuerza.
            </p>
          )}
          {messages.map((m) => (
            <div
              key={m.id}
              className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
            >
              <div
                className={`max-w-[88%] sm:max-w-[78%] rounded-2xl px-4 py-3 text-xs sm:text-sm leading-relaxed ${
                  m.role === 'user'
                    ? 'bg-foreground text-background'
                    : 'bg-muted/45 border border-border/70 text-foreground'
                }`}
              >
                {renderFormattedText(m.content)}
                <div className="mt-1.5 flex items-center justify-end gap-2 text-[10px] opacity-60 tabular-nums">
                  {m.engine && <span>{m.engine === 'local' ? 'Local' : m.engine.toUpperCase()}</span>}
                  <span>{m.timestamp}</span>
                </div>
              </div>
            </div>
          ))}
          {loading && (
            <div className="flex justify-start">
              <div className="rounded-2xl bg-muted/45 border border-border/70 px-4 py-3 text-xs text-muted-foreground">
                Analizando tu biometría...
              </div>
            </div>
          )}
        </div>

        {errorMsg && (
          <div className="mb-3 rounded-xl bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 px-3 py-2 text-xs">
            {errorMsg}
          </div>
        )}

        <div className="flex flex-wrap gap-1.5 mb-3">
          {SUGGESTIONS.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => handleSend(s)}
              className="min-h-[36px] rounded-full bg-muted/45 hover:bg-muted border border-border/70 px-3 py-1.5 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
            >
              {s}
            </button>
          ))}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSend();
          }}
          className="flex items-center gap-2"
        >
          <input
            type="text"
            maxLength={600}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Pregunta a tu Entrenador sobre carga, HRV, sueño o recuperación..."
            className="flex-1 min-h-[42px] rounded-2xl bg-background border border-border/70 px-4 py-2 text-base sm:text-sm text-foreground outline-none focus:ring-2 focus:ring-emerald-500/35"
          />
          <button
            type="submit"
            disabled={!input.trim() || loading}
            aria-label="Enviar mensaje"
            className="min-h-[42px] min-w-[42px] rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white flex items-center justify-center disabled:opacity-40 transition-all"
          >
            <Send className="h-4 w-4" />
          </button>
        </form>
      </div>
    </div>
  );
};
