'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Award,
  Bike,
  Calendar,
  Car,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  Dumbbell,
  Flame,
  Landmark,
  Mountain,
  Plane,
  Rocket,
  Scale,
  Share2,
  Shield,
  Sparkles,
  Target,
  TrendingDown,
  TrendingUp,
  Trophy,
  Truck,
  Waves,
  X,
} from 'lucide-react';
import type { EquivalencyIconKey, WrappedData } from '@/lib/wrapped-and-monthly-engine';
import { downloadWrappedPosterPng, shareWrappedPosterPng } from '@/lib/wrapped-poster-canvas';

interface WrappedModalProps {
  open: boolean;
  data: WrappedData;
  onClose: () => void;
  onSwitchMode?: (mode: 'annual' | 'monthly') => void;
}

function renderEquivalencyIcon(iconKey: EquivalencyIconKey, className = 'w-10 h-10') {
  switch (iconKey) {
    case 'bike':
      return <Bike className={className} />;
    case 'car':
      return <Car className={className} />;
    case 'truck':
      return <Truck className={className} />;
    case 'mountain':
      return <Mountain className={className} />;
    case 'flame':
      return <Flame className={className} />;
    case 'shield':
      return <Shield className={className} />;
    case 'plane':
      return <Plane className={className} />;
    case 'waves':
      return <Waves className={className} />;
    case 'landmark':
      return <Landmark className={className} />;
    case 'rocket':
      return <Rocket className={className} />;
  }
}

function renderArchetypeIcon(
  iconKey: WrappedData['archetype']['iconKey'],
  className = 'w-6 h-6',
) {
  switch (iconKey) {
    case 'activity':
      return <Activity className={className} />;
    case 'flame':
      return <Flame className={className} />;
    case 'trophy':
      return <Trophy className={className} />;
    case 'target':
      return <Target className={className} />;
    default:
      return <Dumbbell className={className} />;
  }
}

function DeltaTag({ value }: { value: number | null }) {
  if (value === null) {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-400">
        Sin referencia
      </span>
    );
  }
  const positive = value >= 0;
  return (
    <span
      className={`inline-flex items-center gap-1 text-xs font-bold tabular-nums px-2 py-0.5 rounded-full border ${
        positive
          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30'
          : 'bg-rose-500/15 text-rose-300 border-rose-400/30'
      }`}
    >
      {positive ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}
      <span>
        {positive ? '+' : ''}
        {value}%
      </span>
    </span>
  );
}

export function WrappedModal({ open, data, onClose, onSwitchMode }: WrappedModalProps) {
  const [slideIdx, setSlideIdx] = useState(0);
  const [posterBusy, setPosterBusy] = useState<'download' | 'share' | null>(null);
  const [posterNotice, setPosterNotice] = useState<string | null>(null);
  const touchStartXRef = useRef<number | null>(null);

  const slides = useMemo(() => {
    const base = [
      { id: 'intro', label: 'Portada' },
      { id: 'volume', label: 'Volumen' },
      { id: 'muscles', label: 'Músculos' },
      { id: 'strength', label: 'Fuerza y PRs' },
      { id: 'consistency', label: 'Consistencia' },
    ];
    if (data.vsPrevious.hasPreviousData) {
      base.push({ id: 'comparison', label: 'Comparativa' });
    }
    base.push({ id: 'poster', label: 'Resumen' });
    return base;
  }, [data.vsPrevious.hasPreviousData]);

  useEffect(() => {
    setSlideIdx(0);
    setPosterNotice(null);
  }, [open, data.mode, data.periodTitle]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === 'ArrowRight') {
        setSlideIdx((prev) => Math.min(slides.length - 1, prev + 1));
      } else if (e.key === 'ArrowLeft') {
        setSlideIdx((prev) => Math.max(0, prev - 1));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose, slides.length]);

  if (!open) return null;

  const safeIdx = Math.min(slideIdx, slides.length - 1);
  const currentSlide = slides[safeIdx];

  const goPrev = () => setSlideIdx((prev) => Math.max(0, prev - 1));
  const goNext = () => setSlideIdx((prev) => Math.min(slides.length - 1, prev + 1));

  const handleTouchStart = (e: React.TouchEvent) => {
    touchStartXRef.current = e.touches[0]?.clientX ?? null;
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (touchStartXRef.current === null) return;
    const endX = e.changedTouches[0]?.clientX ?? touchStartXRef.current;
    const delta = endX - touchStartXRef.current;
    touchStartXRef.current = null;
    if (Math.abs(delta) < 48) return;
    if (delta < 0) goNext();
    else goPrev();
  };

  const handleDownloadPoster = async () => {
    setPosterBusy('download');
    setPosterNotice(null);
    try {
      const ok = await downloadWrappedPosterPng(data);
      setPosterNotice(
        ok ? 'Imagen PNG guardada en tu dispositivo.' : 'No se pudo generar la imagen.',
      );
    } finally {
      setPosterBusy(null);
    }
  };

  const handleSharePoster = async () => {
    setPosterBusy('share');
    setPosterNotice(null);
    try {
      const result = await shareWrappedPosterPng(data);
      if (result === 'shared') {
        setPosterNotice('Listo para compartir tu Wrapped.');
      } else if (result === 'downloaded') {
        setPosterNotice('Imagen PNG descargada para compartirla donde quieras.');
      } else {
        setPosterNotice('No se pudo exportar la imagen.');
      }
    } finally {
      setPosterBusy(null);
    }
  };

  const maxRhythmVol = Math.max(1, ...data.monthlyRhythm.map((b) => b.volumeKg));
  const maxRhythmSes = Math.max(1, ...data.monthlyRhythm.map((b) => b.sessions));

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`IronSync Wrapped ${data.periodTitle}`}
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      className="fixed inset-0 z-50 bg-slate-950/95 backdrop-blur-md text-white flex flex-col justify-between pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] px-3 sm:px-6 overflow-y-auto"
    >
      {/* Cabecera Story: barra de progreso + cambio de modo + cerrar */}
      <div className="max-w-2xl w-full mx-auto space-y-3 shrink-0">
        {data.hasData && (
          <div className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${slides.length}, minmax(0, 1fr))` }}>
            {slides.map((s, idx) => (
              <button
                key={s.id}
                type="button"
                aria-label={`Ir a ${s.label}`}
                onClick={() => setSlideIdx(idx)}
                className="py-2 group focus:outline-none"
              >
                <span
                  className={`block h-1.5 rounded-full transition-all ${
                    idx <= safeIdx
                      ? 'bg-blue-400'
                      : 'bg-white/20 group-hover:bg-white/35'
                  }`}
                />
              </button>
            ))}
          </div>
        )}

        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-blue-500/20 border border-blue-400/35 text-blue-200 text-[11px] font-bold shrink-0">
              <Sparkles className="w-3.5 h-3.5" />
              <span>IRONSYNC WRAPPED</span>
            </span>

            {onSwitchMode && (
              <div className="inline-flex items-center p-0.5 rounded-lg bg-white/10 border border-white/15">
                <button
                  type="button"
                  onClick={() => onSwitchMode('monthly')}
                  className={`min-h-[42px] px-3 py-1.5 rounded-md text-[11px] font-semibold transition-all ${
                    data.mode === 'monthly'
                      ? 'bg-white text-slate-950 shadow-xs'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  Mensual
                </button>
                <button
                  type="button"
                  onClick={() => onSwitchMode('annual')}
                  className={`min-h-[42px] px-3 py-1.5 rounded-md text-[11px] font-semibold transition-all ${
                    data.mode === 'annual'
                      ? 'bg-white text-slate-950 shadow-xs'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  Anual
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar Wrapped"
            className="min-h-[42px] min-w-[42px] rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 flex items-center justify-center transition-all active:scale-95 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Cuerpo central de cada tarjeta */}
      <div className="max-w-2xl w-full mx-auto my-4 flex-1 flex items-center justify-center">
        {!data.hasData ? (
          <div className="w-full rounded-3xl bg-gradient-to-br from-slate-900 to-slate-900/90 border border-white/15 p-8 text-center space-y-4">
            <div className="w-14 h-14 rounded-2xl bg-blue-500/15 border border-blue-400/30 flex items-center justify-center mx-auto text-blue-300">
              <Dumbbell className="w-7 h-7" />
            </div>
            <div className="space-y-1.5">
              <h2 className="text-xl font-black text-white">{data.periodTitle}</h2>
              <p className="text-sm text-slate-300 max-w-md mx-auto">
                Todavía no hay entrenamientos suficientes en este periodo para generar tu Wrapped. Registra una sesión en vivo, importa tu historial o sincroniza Garmin.
              </p>
            </div>
            {onSwitchMode && data.mode === 'monthly' && (
              <button
                type="button"
                onClick={() => onSwitchMode('annual')}
                className="min-h-[44px] px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-xs font-bold inline-flex items-center gap-1.5"
              >
                <Sparkles className="w-4 h-4" />
                <span>Ver Wrapped Anual {data.year}</span>
              </button>
            )}
          </div>
        ) : (
          <div className="w-full rounded-3xl bg-gradient-to-br from-slate-900 via-slate-900 to-indigo-950 border border-white/15 p-5 sm:p-8 shadow-2xl space-y-6 animate-in fade-in duration-200">
            {/* SLIDE 1: PORTADA Y ARQUETIPO */}
            {currentSlide.id === 'intro' && (
              <div className="space-y-6">
                <div className="space-y-2">
                  <div className="text-xs font-bold uppercase tracking-widest text-blue-300">
                    {data.periodSubtitle}
                  </div>
                  <h2 className="text-3xl sm:text-4xl font-black tracking-tight text-white">
                    {data.periodTitle}
                  </h2>
                </div>

                <div className="rounded-2xl bg-gradient-to-r from-blue-600/25 to-emerald-500/20 border border-blue-400/35 p-4 sm:p-5 flex items-start gap-4">
                  <div className="w-12 h-12 rounded-2xl bg-blue-500/25 border border-blue-400/40 flex items-center justify-center shrink-0 text-blue-200">
                    {renderArchetypeIcon(data.archetype.iconKey, 'w-6 h-6')}
                  </div>
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-white/15 text-white">
                        Tu Perfil: {data.archetype.badgeLabel}
                      </span>
                    </div>
                    <h3 className="text-lg font-extrabold text-white">{data.archetype.title}</h3>
                    <p className="text-xs sm:text-sm text-slate-200 leading-relaxed">
                      {data.archetype.subtitle}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 tabular-nums">
                  <div className="rounded-2xl bg-white/5 border border-white/10 p-3.5">
                    <div className="text-[11px] text-slate-300">Sesiones</div>
                    <div className="text-2xl sm:text-3xl font-black mt-1">{data.totalSessions}</div>
                    <div className="text-[11px] text-slate-400">
                      {data.strengthSessions} fuerza &middot; {data.garminSessions} Garmin
                    </div>
                  </div>
                  <div className="rounded-2xl bg-white/5 border border-white/10 p-3.5">
                    <div className="text-[11px] text-slate-300">Días activos</div>
                    <div className="text-2xl sm:text-3xl font-black text-emerald-400 mt-1">
                      {data.activeDays}
                    </div>
                    <div className="text-[11px] text-slate-400">Con entrenamiento</div>
                  </div>
                  <div className="rounded-2xl bg-white/5 border border-white/10 p-3.5">
                    <div className="text-[11px] text-slate-300">Tiempo total</div>
                    <div className="text-2xl sm:text-3xl font-black text-blue-400 mt-1">
                      {data.estimatedTotalHours} h
                    </div>
                    <div className="text-[11px] text-slate-400">Bajo carga y cardio</div>
                  </div>
                  <div className="rounded-2xl bg-white/5 border border-white/10 p-3.5">
                    <div className="text-[11px] text-slate-300">Mejor racha</div>
                    <div className="text-2xl sm:text-3xl font-black text-amber-400 mt-1">
                      {data.longestStreakDays} d
                    </div>
                    <div className="text-[11px] text-slate-400">Días seguidos</div>
                  </div>
                </div>
              </div>
            )}

            {/* SLIDE 2: VOLUMEN Y EQUIVALENCIA ESTILO HEVY */}
            {currentSlide.id === 'volume' && (
              <div className="space-y-6">
                <div className="space-y-1">
                  <span className="text-xs font-bold uppercase tracking-widest text-blue-300">
                    Volumen Total Levantado
                  </span>
                  <div className="flex flex-wrap items-baseline gap-3 tabular-nums">
                    <span className="text-4xl sm:text-5xl font-black text-white">
                      {data.totalTonnes.toLocaleString('es-ES')} toneladas
                    </span>
                    <span className="text-sm font-semibold text-slate-300">
                      ({data.totalVolumeKg.toLocaleString('es-ES')} kg)
                    </span>
                  </div>
                </div>

                {/* Tarjeta Equivalencia Física */}
                <div className="rounded-2xl bg-gradient-to-br from-blue-600/30 via-indigo-600/20 to-slate-900 border border-blue-400/40 p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center gap-4">
                  <div className="w-16 h-16 rounded-2xl bg-blue-500/25 border border-blue-300/40 flex items-center justify-center shrink-0 text-blue-200">
                    {renderEquivalencyIcon(data.weightEquivalency.iconKey, 'w-9 h-9')}
                  </div>
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-blue-200">
                      Equivalencia real (estilo Hevy)
                    </div>
                    <div className="text-2xl sm:text-3xl font-black text-white tabular-nums">
                      {data.weightEquivalency.headline}
                    </div>
                    <p className="text-xs text-slate-200 leading-relaxed">
                      {data.weightEquivalency.secondaryText}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-3 tabular-nums">
                  <div className="rounded-xl bg-white/5 border border-white/10 p-3.5 text-center">
                    <div className="text-[11px] text-slate-300">Series Totales</div>
                    <div className="text-xl sm:text-2xl font-black mt-1">
                      {data.totalSets.toLocaleString('es-ES')}
                    </div>
                  </div>
                  <div className="rounded-xl bg-white/5 border border-white/10 p-3.5 text-center">
                    <div className="text-[11px] text-slate-300">Repeticiones</div>
                    <div className="text-xl sm:text-2xl font-black text-emerald-400 mt-1">
                      {data.totalReps.toLocaleString('es-ES')}
                    </div>
                  </div>
                  <div className="rounded-xl bg-white/5 border border-white/10 p-3.5 text-center">
                    <div className="text-[11px] text-slate-300">Media / Sesión</div>
                    <div className="text-xl sm:text-2xl font-black text-blue-300 mt-1">
                      {data.avgVolumePerSessionKg.toLocaleString('es-ES')} kg
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* SLIDE 3: MÚSCULO REY Y TOP EJERCICIOS */}
            {currentSlide.id === 'muscles' && (
              <div className="space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="text-xs font-bold uppercase tracking-widest text-emerald-300">
                      Mapa Muscular y Ejercicios
                    </span>
                    <h2 className="text-2xl font-black text-white mt-0.5">
                      {data.topMuscle
                        ? `Tu músculo rey: ${data.topMuscle.muscleGroup}`
                        : 'Reparto de ejercicios'}
                    </h2>
                  </div>
                  {data.topMuscle && (
                    <span className="px-3 py-1 rounded-full bg-emerald-500/20 border border-emerald-400/35 text-emerald-200 text-xs font-bold tabular-nums">
                      {data.topMuscle.pct}% del volumen
                    </span>
                  )}
                </div>

                {data.muscleDistribution.length > 0 && (
                  <div className="space-y-2.5">
                    {data.muscleDistribution.slice(0, 5).map((m) => (
                      <div key={m.muscleGroup} className="space-y-1">
                        <div className="flex items-center justify-between text-xs tabular-nums">
                          <span className="font-semibold text-white">{m.muscleGroup}</span>
                          <span className="text-slate-300">
                            {m.volumeKg.toLocaleString('es-ES')} kg &middot;{' '}
                            <strong className="text-white">{m.pct}%</strong>
                          </span>
                        </div>
                        <div className="h-2 rounded-full bg-white/10 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-blue-500 to-emerald-400"
                            style={{ width: `${Math.max(6, m.pct)}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <div className="space-y-2 pt-2 border-t border-white/10">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-300">
                    Top Ejercicios Estrella
                  </div>
                  {data.topExercises.length === 0 ? (
                    <p className="text-xs text-slate-400">Sin ejercicios de fuerza registrados.</p>
                  ) : (
                    <div className="space-y-2">
                      {data.topExercises.slice(0, 4).map((ex, idx) => (
                        <div
                          key={ex.name}
                          className="rounded-xl bg-white/5 border border-white/10 px-3.5 py-2.5 flex items-center justify-between gap-2 tabular-nums"
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-white truncate">
                              #{idx + 1} {ex.name}
                            </div>
                            <div className="text-[11px] text-slate-400">
                              {ex.muscleGroup} &middot; {ex.sessions} ses. &middot; {ex.sets} series
                            </div>
                          </div>
                          <div className="text-right shrink-0">
                            <div className="text-xs font-extrabold text-blue-300">
                              {ex.volumeKg.toLocaleString('es-ES')} kg
                            </div>
                            {ex.best1RMKg > 0 && (
                              <div className="text-[10px] text-slate-400">
                                1RM est. {ex.best1RMKg} kg
                              </div>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* SLIDE 4: FUERZA Y RÉCORDS (PRs) */}
            {currentSlide.id === 'strength' && (
              <div className="space-y-5">
                <div>
                  <span className="text-xs font-bold uppercase tracking-widest text-amber-300">
                    Fuerza Máxima y Progresión
                  </span>
                  <h2 className="text-2xl font-black text-white mt-0.5">
                    Tus hitos de carga y récords
                  </h2>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="rounded-2xl bg-amber-500/15 border border-amber-400/35 p-4 space-y-1.5">
                    <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-amber-200">
                      <Scale className="w-3.5 h-3.5" />
                      <span>Levantamiento más pesado</span>
                    </div>
                    {data.heaviestLift ? (
                      <>
                        <div className="text-2xl font-black text-white tabular-nums">
                          {data.heaviestLift.weightKg} kg &times; {data.heaviestLift.reps}
                        </div>
                        <div className="text-xs text-amber-100/90 truncate">
                          {data.heaviestLift.exerciseTitle} ({data.heaviestLift.date})
                        </div>
                      </>
                    ) : (
                      <div className="text-xs text-slate-300">Sin marcas registradas</div>
                    )}
                  </div>

                  <div className="rounded-2xl bg-emerald-500/15 border border-emerald-400/35 p-4 space-y-1.5">
                    <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-emerald-200">
                      <TrendingUp className="w-3.5 h-3.5" />
                      <span>Mayor salto de 1RM est.</span>
                    </div>
                    {data.biggestStrengthJump ? (
                      <>
                        <div className="text-2xl font-black text-white tabular-nums">
                          +{data.biggestStrengthJump.deltaKg} kg (+{data.biggestStrengthJump.deltaPct}%)
                        </div>
                        <div className="text-xs text-emerald-100/90 truncate">
                          {data.biggestStrengthJump.exerciseTitle} ({data.biggestStrengthJump.start1RMKg} → {data.biggestStrengthJump.peak1RMKg} kg)
                        </div>
                      </>
                    ) : (
                      <div className="text-xs text-slate-300">
                        Completa más sesiones del mismo ejercicio para medir su salto de 1RM.
                      </div>
                    )}
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-slate-200">
                    <Trophy className="w-4 h-4 text-amber-400" />
                    <span>Cuadro de Récords ({data.periodTitle})</span>
                  </div>
                  {data.topPRs.length === 0 ? (
                    <p className="text-xs text-slate-400">Sin PRs con peso registrados.</p>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {data.topPRs.map((pr) => (
                        <div
                          key={pr.id}
                          className="rounded-xl bg-white/5 border border-white/10 p-3 flex items-center justify-between gap-2 tabular-nums"
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-white truncate">
                              {pr.exerciseTitle}
                            </div>
                            <div className="text-[11px] text-slate-400">
                              {pr.maxWeightKg} kg &times; {pr.repsAtMax} &middot; {pr.achievedAt}
                            </div>
                          </div>
                          <div className="text-right shrink-0">
                            <div className="text-sm font-black text-amber-300">
                              {pr.estimated1RMKg} kg
                            </div>
                            {pr.delta1RMKg ? (
                              <div className="text-[10px] font-bold text-emerald-300">
                                +{pr.delta1RMKg} kg
                              </div>
                            ) : (
                              <div className="text-[10px] text-slate-400">1RM est.</div>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* SLIDE 5: CONSISTENCIA Y RITMO */}
            {currentSlide.id === 'consistency' && (
              <div className="space-y-5">
                <div>
                  <span className="text-xs font-bold uppercase tracking-widest text-indigo-300">
                    Disciplina y Hábito
                  </span>
                  <h2 className="text-2xl font-black text-white mt-0.5">
                    Tu ritmo en {data.periodTitle}
                  </h2>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 tabular-nums">
                  <div className="rounded-2xl bg-white/5 border border-white/10 p-4">
                    <div className="flex items-center gap-1.5 text-[11px] text-slate-300">
                      <Calendar className="w-3.5 h-3.5 text-blue-400" />
                      <span>Tu día favorito</span>
                    </div>
                    <div className="text-xl font-black text-white mt-1">
                      {data.favoriteWeekday?.label || '—'}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {data.favoriteWeekday ? `${data.favoriteWeekday.sessions} sesiones` : 'Sin sesiones'}
                    </div>
                  </div>

                  <div className="rounded-2xl bg-white/5 border border-white/10 p-4">
                    <div className="flex items-center gap-1.5 text-[11px] text-slate-300">
                      <Flame className="w-3.5 h-3.5 text-amber-400" />
                      <span>Racha máxima</span>
                    </div>
                    <div className="text-xl font-black text-amber-300 mt-1">
                      {data.longestStreakDays} días
                    </div>
                    <div className="text-[11px] text-slate-400">Consecutivos activos</div>
                  </div>

                  <div className="rounded-2xl bg-white/5 border border-white/10 p-4">
                    <div className="flex items-center gap-1.5 text-[11px] text-slate-300">
                      <Award className="w-3.5 h-3.5 text-emerald-400" />
                      <span>{data.mode === 'annual' ? 'Mejor mes' : 'Mejor semana'}</span>
                    </div>
                    <div className="text-xl font-black text-emerald-300 mt-1">
                      {data.bestPeriodUnit?.label || '—'}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {data.bestPeriodUnit
                        ? `${data.bestPeriodUnit.sessions} ses. · ${data.bestPeriodUnit.volumeKg.toLocaleString('es-ES')} kg`
                        : 'Sin datos'}
                    </div>
                  </div>
                </div>

                {/* Mini gráfico de barras de ritmo */}
                <div className="rounded-2xl bg-white/5 border border-white/10 p-4 space-y-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-200">
                      {data.mode === 'annual' ? 'Evolución mes a mes' : 'Evolución semana a semana'}
                    </span>
                    {data.garminHours > 0 && (
                      <span className="text-[11px] text-emerald-300 font-semibold tabular-nums">
                        Garmin: {data.garminHours} h &middot; {data.garminDistanceKm} km
                      </span>
                    )}
                  </div>
                  <div className="flex items-end gap-1.5 sm:gap-2 h-28 pt-2">
                    {data.monthlyRhythm.map((bar) => {
                      const ratio =
                        bar.volumeKg > 0
                          ? bar.volumeKg / maxRhythmVol
                          : bar.sessions / maxRhythmSes;
                      const heightPct = bar.sessions > 0 || bar.volumeKg > 0 ? Math.max(14, Math.round(ratio * 100)) : 4;
                      return (
                        <div
                          key={bar.label}
                          className="flex-1 flex flex-col items-center justify-end gap-1 h-full min-w-0"
                          title={`${bar.label}: ${bar.sessions} ses. · ${bar.volumeKg.toLocaleString('es-ES')} kg`}
                        >
                          <div className="w-full flex-1 flex items-end">
                            <div
                              className={`w-full rounded-t-md transition-all ${
                                bar.sessions > 0 || bar.volumeKg > 0
                                  ? 'bg-gradient-to-t from-blue-600 to-cyan-400'
                                  : 'bg-white/10'
                              }`}
                              style={{ height: `${heightPct}%` }}
                            />
                          </div>
                          <span className="text-[10px] text-slate-400 truncate w-full text-center">
                            {bar.label}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            {/* SLIDE 6: COMPARATIVA VS PERIODO ANTERIOR */}
            {currentSlide.id === 'comparison' && (
              <div className="space-y-5">
                <div>
                  <span className="text-xs font-bold uppercase tracking-widest text-cyan-300">
                    Evolución Real
                  </span>
                  <h2 className="text-2xl font-black text-white mt-0.5">
                    {data.periodTitle} vs {data.vsPrevious.previousLabel}
                  </h2>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 tabular-nums">
                  <div className="rounded-2xl bg-white/5 border border-white/10 p-4 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs text-slate-300">Volumen Total</span>
                      <DeltaTag value={data.vsPrevious.volumeDeltaPct} />
                    </div>
                    <div className="text-2xl font-black text-white">
                      {data.totalVolumeKg.toLocaleString('es-ES')} kg
                    </div>
                    <div className="text-[11px] text-slate-400">
                      Antes: {data.vsPrevious.previousVolumeKg.toLocaleString('es-ES')} kg
                    </div>
                  </div>

                  <div className="rounded-2xl bg-white/5 border border-white/10 p-4 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs text-slate-300">Sesiones</span>
                      <DeltaTag value={data.vsPrevious.sessionsDeltaPct} />
                    </div>
                    <div className="text-2xl font-black text-white">{data.totalSessions}</div>
                    <div className="text-[11px] text-slate-400">
                      Antes: {data.vsPrevious.previousSessions} sesiones
                    </div>
                  </div>

                  <div className="rounded-2xl bg-white/5 border border-white/10 p-4 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs text-slate-300">Media / Sesión</span>
                      <DeltaTag value={data.vsPrevious.avgVolumeDeltaPct} />
                    </div>
                    <div className="text-2xl font-black text-white">
                      {data.vsPrevious.currentAvgVolumeKg.toLocaleString('es-ES')} kg
                    </div>
                    <div className="text-[11px] text-slate-400">
                      Antes: {data.vsPrevious.previousAvgVolumeKg.toLocaleString('es-ES')} kg
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* SLIDE FINAL: TARJETA RESUMEN Y EXPORTACIÓN PNG */}
            {currentSlide.id === 'poster' && (
              <div className="space-y-5">
                <div className="text-center space-y-1">
                  <span className="text-xs font-bold uppercase tracking-widest text-blue-300">
                    Tarjeta Compartible · {data.periodTitle}
                  </span>
                  <h2 className="text-2xl font-black text-white">
                    Tu resumen listo para guardar
                  </h2>
                </div>

                {/* Vista previa compacta de la tarjeta */}
                <div className="rounded-2xl bg-slate-950/80 border border-blue-400/35 p-4 sm:p-5 space-y-4">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div>
                      <div className="text-base font-black text-white">{data.periodTitle}</div>
                      <div className="text-xs text-blue-300 font-semibold">
                        {data.archetype.title} &middot; {data.totalSessions} sesiones
                      </div>
                    </div>
                    <span className="px-2.5 py-1 rounded-full bg-emerald-500/20 border border-emerald-400/30 text-emerald-200 text-[11px] font-bold tabular-nums">
                      {data.totalTonnes.toLocaleString('es-ES')} toneladas
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 text-xs tabular-nums">
                    <div className="rounded-xl bg-white/5 border border-white/10 p-3">
                      <div className="text-[11px] text-slate-400">Equivalencia</div>
                      <div className="font-bold text-white mt-0.5 truncate">
                        {data.weightEquivalency.headline}
                      </div>
                    </div>
                    <div className="rounded-xl bg-white/5 border border-white/10 p-3">
                      <div className="text-[11px] text-slate-400">Músculo Rey</div>
                      <div className="font-bold text-emerald-300 mt-0.5 truncate">
                        {data.topMuscle ? `${data.topMuscle.muscleGroup} (${data.topMuscle.pct}%)` : '—'}
                      </div>
                    </div>
                    <div className="rounded-xl bg-white/5 border border-white/10 p-3">
                      <div className="text-[11px] text-slate-400">Ejercicio Top</div>
                      <div className="font-bold text-blue-200 mt-0.5 truncate">
                        {data.topExercises[0]?.name || '—'}
                      </div>
                    </div>
                    <div className="rounded-xl bg-white/5 border border-white/10 p-3">
                      <div className="text-[11px] text-slate-400">Tiempo y Racha</div>
                      <div className="font-bold text-amber-300 mt-0.5">
                        {data.estimatedTotalHours} h &middot; {data.longestStreakDays} d
                      </div>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <button
                    type="button"
                    disabled={posterBusy !== null}
                    onClick={handleDownloadPoster}
                    className="min-h-[44px] px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold inline-flex items-center justify-center gap-2 transition-all active:scale-[0.98] disabled:opacity-60"
                  >
                    <Download className="w-4 h-4" />
                    <span>
                      {posterBusy === 'download' ? 'Generando PNG...' : 'Guardar imagen PNG'}
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={posterBusy !== null}
                    onClick={handleSharePoster}
                    className="min-h-[44px] px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 border border-white/20 text-white text-xs font-bold inline-flex items-center justify-center gap-2 transition-all active:scale-[0.98] disabled:opacity-60"
                  >
                    <Share2 className="w-4 h-4" />
                    <span>
                      {posterBusy === 'share' ? 'Preparando...' : 'Compartir Wrapped'}
                    </span>
                  </button>
                </div>

                {posterNotice && (
                  <div className="rounded-xl bg-emerald-500/15 border border-emerald-400/30 px-3.5 py-2 text-xs text-emerald-200 flex items-center justify-center gap-2">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>{posterNotice}</span>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Pie Story: navegación Anterior / Siguiente */}
      {data.hasData && (
        <div className="max-w-2xl w-full mx-auto flex items-center justify-between gap-3 shrink-0">
          <button
            type="button"
            disabled={safeIdx === 0}
            onClick={goPrev}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-35 transition-all active:scale-95"
          >
            <ChevronLeft className="w-4 h-4" />
            <span>Anterior</span>
          </button>

          <span className="text-xs text-slate-400 tabular-nums">
            {safeIdx + 1} / {slides.length} &middot; {currentSlide.label}
          </span>

          {safeIdx < slides.length - 1 ? (
            <button
              type="button"
              onClick={goNext}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold inline-flex items-center gap-1.5 transition-all active:scale-95"
            >
              <span>Siguiente</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          ) : (
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-1.5 transition-all active:scale-95"
            >
              <Clock className="w-4 h-4" />
              <span>Listo</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
