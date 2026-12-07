'use client';

import React from 'react';
import {
  Activity,
  AlertCircle,
  ArrowUpRight,
  Calendar,
  CheckCircle2,
  Clock,
  Dumbbell,
  Flame,
  Layers,
  Scale,
  Sparkles,
  TrendingDown,
  TrendingUp,
  Trophy,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import type {
  ComparisonMetric,
  MonthlyComparisonReport,
} from '@/lib/wrapped-and-monthly-engine';

interface MonthlyComparisonSectionProps {
  report: MonthlyComparisonReport;
  comparisonMode: 'same_pace' | 'full';
  onChangeComparisonMode: (mode: 'same_pace' | 'full') => void;
  onOpenMonthlyWrapped: () => void;
}

function MetricDeltaBadge({
  metric,
  invertGood = false,
}: {
  metric: ComparisonMetric;
  invertGood?: boolean;
}) {
  if (metric.deltaPct === null) {
    if (metric.current > 0 && metric.previous === 0) {
      return (
        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600 dark:text-blue-400">
          <ArrowUpRight className="w-3 h-3 shrink-0" />
          <span>Nuevo</span>
        </span>
      );
    }
    return <span className="text-[11px] text-muted-foreground">Sin ref. previa</span>;
  }

  const isUp = metric.deltaPct > 0;
  const isFlat = metric.deltaPct === 0;
  const good = invertGood ? !isUp : isUp;

  if (isFlat) {
    return (
      <span className="text-[11px] font-semibold text-muted-foreground tabular-nums">
        0% igual
      </span>
    );
  }

  return (
    <span
      className={`inline-flex items-center gap-1 text-[11px] font-bold tabular-nums ${
        good
          ? 'text-emerald-600 dark:text-emerald-400'
          : 'text-rose-600 dark:text-rose-400'
      }`}
    >
      {isUp ? (
        <TrendingUp className="w-3 h-3 shrink-0" />
      ) : (
        <TrendingDown className="w-3 h-3 shrink-0" />
      )}
      <span>
        {isUp ? '+' : ''}
        {metric.deltaPct}%
      </span>
    </span>
  );
}

export function MonthlyComparisonSection({
  report,
  comparisonMode,
  onChangeComparisonMode,
  onOpenMonthlyWrapped,
}: MonthlyComparisonSectionProps) {
  const verdictTone =
    report.verdict.status === 'improved'
      ? {
          badge: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
          label: 'En progresión',
          box: 'border-emerald-500/30 bg-emerald-500/5',
        }
      : report.verdict.status === 'steady'
        ? {
            badge: 'bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-500/30',
            label: 'Ritmo estable',
            box: 'border-blue-500/30 bg-blue-500/5',
          }
        : report.verdict.status === 'declined'
          ? {
              badge: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
              label: 'Menor carga',
              box: 'border-amber-500/30 bg-amber-500/5',
            }
          : {
              badge: 'bg-muted text-muted-foreground border-border',
              label: 'Línea base',
              box: 'border-border/70 bg-muted/20',
            };

  const kpiCards = [
    {
      label: 'Días activos y sesiones',
      icon: <Calendar className="w-3.5 h-3.5 text-blue-600" />,
      currentText: `${report.metrics.activeDays.current} d · ${report.metrics.totalSessions.current} ses.`,
      prevText: `Antes: ${report.metrics.activeDays.previous} d · ${report.metrics.totalSessions.previous} ses.`,
      metric: report.metrics.totalSessions,
    },
    {
      label: 'Volumen total',
      icon: <Dumbbell className="w-3.5 h-3.5 text-indigo-600" />,
      currentText:
        report.metrics.totalVolumeKg.current >= 1000
          ? `${(Math.round(report.metrics.totalVolumeKg.current / 100) / 10).toLocaleString('es-ES')} t`
          : `${report.metrics.totalVolumeKg.current.toLocaleString('es-ES')} kg`,
      prevText: `Antes: ${report.metrics.totalVolumeKg.previous.toLocaleString('es-ES')} kg`,
      metric: report.metrics.totalVolumeKg,
    },
    {
      label: 'Media por sesión',
      icon: <Flame className="w-3.5 h-3.5 text-amber-500" />,
      currentText: `${report.metrics.avgVolumePerSessionKg.current.toLocaleString('es-ES')} kg`,
      prevText: `Antes: ${report.metrics.avgVolumePerSessionKg.previous.toLocaleString('es-ES')} kg`,
      metric: report.metrics.avgVolumePerSessionKg,
    },
    {
      label: 'Series y repeticiones',
      icon: <Layers className="w-3.5 h-3.5 text-violet-500" />,
      currentText: `${report.metrics.totalSets.current} s · ${report.metrics.totalReps.current.toLocaleString('es-ES')} r`,
      prevText: `Antes: ${report.metrics.totalSets.previous} s · ${report.metrics.totalReps.previous.toLocaleString('es-ES')} r`,
      metric: report.metrics.totalSets,
    },
    {
      label: 'Carga Garmin',
      icon: <Clock className="w-3.5 h-3.5 text-emerald-600" />,
      currentText: `${report.metrics.garminMinutes.current} min · ${report.metrics.garminDistanceKm.current} km`,
      prevText: `Antes: ${report.metrics.garminMinutes.previous} min · ${report.metrics.garminDistanceKm.previous} km`,
      metric: report.metrics.garminMinutes,
    },
    {
      label: 'Récords (PRs)',
      icon: <Trophy className="w-3.5 h-3.5 text-amber-500" />,
      currentText: `${report.metrics.prsCount.current} PRs`,
      prevText: `Antes: ${report.metrics.prsCount.previous} PRs`,
      metric: report.metrics.prsCount,
    },
  ];

  const maxMuscleVol = Math.max(
    1,
    ...report.muscleDeltas.map((m) => Math.max(m.currentVolumeKg, m.previousVolumeKg)),
  );

  return (
    <Card className="saas-card">
      <CardContent className="space-y-4">
        {/* Cabecera comparativa + toggle ritmo justo + botón Wrapped del Mes */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <Activity className="w-4 h-4 text-blue-600 shrink-0" />
              <h3 className="text-sm font-bold text-foreground">
                Comparativa vs {report.previousMonthLabel}
              </h3>
              <Badge variant="outline" className="text-[10px] font-medium">
                Ref: {report.previousScopeLabel}
              </Badge>
            </div>
            <p className="text-xs text-muted-foreground">
              {report.isCurrentMonthInProgress && comparisonMode === 'same_pace'
                ? `Comparando días 1–${report.cutoffDay} de ${report.monthLabel} frente al mismo tramo de ${report.previousMonthLabel}.`
                : `Comparando el acumulado de ${report.monthLabel} frente a ${report.previousMonthLabel}.`}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {report.isCurrentMonthInProgress && (
              <div className="inline-flex items-center p-1 rounded-xl bg-muted border border-border/70">
                <button
                  type="button"
                  onClick={() => onChangeComparisonMode('same_pace')}
                  className={`min-h-[42px] px-3 py-1.5 rounded-lg text-[11px] font-semibold transition-all ${
                    comparisonMode === 'same_pace'
                      ? 'bg-card text-foreground shadow-xs border border-border/70'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  A igual ritmo (1–{report.cutoffDay})
                </button>
                <button
                  type="button"
                  onClick={() => onChangeComparisonMode('full')}
                  className={`min-h-[42px] px-3 py-1.5 rounded-lg text-[11px] font-semibold transition-all ${
                    comparisonMode === 'full'
                      ? 'bg-card text-foreground shadow-xs border border-border/70'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  Mes completo
                </button>
              </div>
            )}

            <Button
              type="button"
              onClick={onOpenMonthlyWrapped}
              className="min-h-[42px] px-3.5 py-2 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white text-xs font-semibold gap-1.5"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Wrapped del Mes</span>
            </Button>
          </div>
        </div>

        {/* Tarjeta Veredicto del Mes */}
        <div className={`rounded-xl border p-4 space-y-2.5 ${verdictTone.box}`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 flex-wrap">
              <span className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full border ${verdictTone.badge}`}>
                {verdictTone.label}
              </span>
              <span className="text-sm font-bold text-foreground">{report.verdict.headline}</span>
            </div>
            {report.hasPreviousData && (
              <span className="text-xs font-bold tabular-nums text-muted-foreground">
                Índice mensual: <strong className="text-foreground">{report.verdict.score}/100</strong>
              </span>
            )}
          </div>

          {report.verdict.highlights.length > 0 && (
            <ul className="space-y-1">
              {report.verdict.highlights.map((line, i) => (
                <li key={i} className="text-xs text-foreground flex items-start gap-2">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0 mt-0.5" />
                  <span>{line}</span>
                </li>
              ))}
            </ul>
          )}

          {report.verdict.watchouts.length > 0 && (
            <ul className="space-y-1">
              {report.verdict.watchouts.map((line, i) => (
                <li key={i} className="text-xs text-muted-foreground flex items-start gap-2">
                  <AlertCircle className="w-3.5 h-3.5 text-amber-500 shrink-0 mt-0.5" />
                  <span>{line}</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        {!report.hasPreviousData ? (
          <div className="rounded-xl border border-dashed border-border/70 bg-muted/20 p-5 text-center space-y-1.5">
            <Scale className="w-5 h-5 text-muted-foreground mx-auto" />
            <p className="text-xs font-semibold text-foreground">
              {report.monthLabel} establece tu punto de partida
            </p>
            <p className="text-[11px] text-muted-foreground max-w-md mx-auto">
              Cuando exista historial en dos meses consecutivos podrás comparar aquí volumen, densidad por sesión, salto de 1RM estimado y equilibrio muscular.
            </p>
          </div>
        ) : (
          <>
            {/* Grid 6 KPIs comparativos */}
            <div className="grid grid-cols-2 lg:grid-cols-3 gap-3 tabular-nums">
              {kpiCards.map((card) => (
                <div
                  key={card.label}
                  className="rounded-xl border border-border/70 bg-muted/25 p-3.5 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-muted-foreground">
                    <span className="truncate">{card.label}</span>
                    {card.icon}
                  </div>
                  <div className="text-base sm:text-lg font-black text-foreground">
                    {card.currentText}
                  </div>
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-[11px] text-muted-foreground">{card.prevText}</span>
                    <MetricDeltaBadge metric={card.metric} />
                  </div>
                </div>
              ))}
            </div>

            {/* Análisis 2 columnas: Progresión 1RM por ejercicio + Cambios por músculo */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-1">
              {/* Progresión por ejercicio */}
              <div className="rounded-xl border border-border/70 bg-muted/20 p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                    <TrendingUp className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                    <span>Progresión de Fuerza (1RM est.)</span>
                  </div>
                  <span className="text-[11px] text-muted-foreground tabular-nums">
                    {report.topImprovedExercises.length} mejoras
                  </span>
                </div>

                {report.topImprovedExercises.length === 0 && report.watchExercises.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    No hay ejercicios repetidos entre ambos meses para comparar 1RM directo.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {report.topImprovedExercises.map((ex) => (
                      <div
                        key={ex.exerciseTitle}
                        className="rounded-lg bg-card border border-border/70 px-3 py-2 flex items-center justify-between gap-2 tabular-nums"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-foreground truncate">
                            {ex.exerciseTitle}
                          </div>
                          <div className="text-[11px] text-muted-foreground">
                            {ex.previousBest1RMKg} kg → {ex.currentBest1RMKg} kg (1RM est.)
                          </div>
                        </div>
                        <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400 shrink-0">
                          +{ex.delta1RMKg} kg (+{ex.delta1RMPct}%)
                        </span>
                      </div>
                    ))}

                    {report.watchExercises.slice(0, 2).map((ex) => (
                      <div
                        key={ex.exerciseTitle}
                        className="rounded-lg bg-card border border-border/70 px-3 py-2 flex items-center justify-between gap-2 tabular-nums"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-foreground truncate">
                            {ex.exerciseTitle}
                          </div>
                          <div className="text-[11px] text-muted-foreground">
                            {ex.previousBest1RMKg} kg → {ex.currentBest1RMKg} kg (1RM est.)
                          </div>
                        </div>
                        <span
                          className={`text-xs font-bold shrink-0 ${
                            ex.delta1RMKg < 0
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-muted-foreground'
                          }`}
                        >
                          {ex.delta1RMKg === 0 ? 'Sin cambio' : `${ex.delta1RMKg} kg`}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Cambio por grupo muscular */}
              <div className="rounded-xl border border-border/70 bg-muted/20 p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                    <Layers className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                    <span>Volumen por Grupo Muscular</span>
                  </div>
                  <span className="text-[11px] text-muted-foreground">Actual vs anterior</span>
                </div>

                {report.muscleDeltas.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    Sin volumen muscular registrado en este rango.
                  </p>
                ) : (
                  <div className="space-y-2.5 tabular-nums">
                    {report.muscleDeltas.slice(0, 6).map((m) => {
                      const curPct = Math.round((m.currentVolumeKg / maxMuscleVol) * 100);
                      const prevPct = Math.round((m.previousVolumeKg / maxMuscleVol) * 100);
                      return (
                        <div key={m.muscleGroup} className="space-y-1">
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-semibold text-foreground">{m.muscleGroup}</span>
                            <div className="flex items-center gap-2">
                              <span className="text-[11px] text-muted-foreground">
                                {m.currentVolumeKg.toLocaleString('es-ES')} kg ({m.currentSets} s)
                              </span>
                              {m.deltaPct !== null ? (
                                <span
                                  className={`text-[11px] font-bold ${
                                    m.deltaPct >= 0
                                      ? 'text-emerald-600 dark:text-emerald-400'
                                      : 'text-rose-600 dark:text-rose-400'
                                  }`}
                                >
                                  {m.deltaPct >= 0 ? '+' : ''}
                                  {m.deltaPct}%
                                </span>
                              ) : (
                                <span className="text-[11px] font-semibold text-blue-600 dark:text-blue-400">
                                  Nuevo
                                </span>
                              )}
                            </div>
                          </div>
                          <div className="space-y-1">
                            <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                              <div
                                className="h-full rounded-full bg-blue-600"
                                style={{ width: `${Math.max(4, curPct)}%` }}
                              />
                            </div>
                            <div className="h-1 rounded-full bg-muted/60 overflow-hidden">
                              <div
                                className="h-full rounded-full bg-slate-400/70"
                                style={{ width: `${m.previousVolumeKg > 0 ? Math.max(4, prevPct) : 0}%` }}
                              />
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
