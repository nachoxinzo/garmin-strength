'use client';

import React, { useState } from 'react';
import { Flame, HeartPulse, Moon, X } from 'lucide-react';
import type { BevelUserProfile, DailyMetrics, PersonalBaseline } from '@/lib/bevel/types';
import { ArcGauge } from './ArcGauge';
import { SleepHypnogram, TrendChart } from './SparkCharts';

export type MetricDetailKind = 'recovery' | 'strain' | 'sleep';

interface MetricDetailModalProps {
  metric: MetricDetailKind | null;
  day: DailyMetrics;
  days: DailyMetrics[];
  baseline: PersonalBaseline;
  profile: BevelUserProfile;
  onClose: () => void;
}

function fmtHM(min: number): string {
  return `${Math.floor(min / 60)}h ${String(Math.round(min % 60)).padStart(2, '0')}m`;
}

export const MetricDetailModal: React.FC<MetricDetailModalProps> = ({
  metric,
  day,
  days,
  baseline,
  profile,
  onClose,
}) => {
  const [rangeDays, setRangeDays] = useState<14 | 30 | 60>(60);

  if (!metric) return null;

  const recent = days.slice(-rangeDays);

  const meta = {
    recovery: {
      title: 'Recovery',
      subtitle: 'Disposición autonómica y recuperación nocturna',
      color:
        day.recoveryScore >= 67 ? '#10B981' : day.recoveryScore >= 34 ? '#F59E0B' : '#EF4444',
      value: day.recoveryScore,
      icon: HeartPulse,
    },
    strain: {
      title: 'Strain',
      subtitle: 'Carga cardiovascular y neuromuscular acumulada',
      color: '#F59E0B',
      value: day.strainScore,
      icon: Flame,
    },
    sleep: {
      title: 'Sleep',
      subtitle: 'Calidad, duración y arquitectura del sueño',
      color: '#6366F1',
      value: day.sleepScore,
      icon: Moon,
    },
  }[metric];

  const Icon = meta.icon;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/60 backdrop-blur-xs p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-2xl max-h-[90vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-card border border-border/80 p-5 sm:p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 pb-4 border-b border-border/70">
          <div className="flex items-center gap-3">
            <div
              className="h-10 w-10 rounded-2xl flex items-center justify-center"
              style={{ backgroundColor: `${meta.color}18`, color: meta.color }}
            >
              <Icon className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-lg font-bold tracking-tight text-foreground">{meta.title}</h2>
              <p className="text-xs text-muted-foreground">
                {meta.subtitle} &middot; {day.date}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="min-h-[42px] min-w-[42px] rounded-full bg-muted/60 hover:bg-muted border border-border/60 flex items-center justify-center text-muted-foreground hover:text-foreground transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="py-5 flex flex-col sm:flex-row items-center gap-6">
          <ArcGauge
            value={meta.value}
            label={meta.title}
            color={meta.color}
            size={146}
            targetMin={metric === 'strain' ? day.targetStrainMin : undefined}
            targetMax={metric === 'strain' ? day.targetStrainMax : undefined}
          />

          <div className="flex-1 w-full grid grid-cols-2 gap-3">
            {metric === 'recovery' && (
              <>
                <div className="rounded-2xl bg-muted/35 border border-border/70 p-3">
                  <p className="text-[11px] uppercase tracking-wider text-muted-foreground">
                    HRV Nocturna
                  </p>
                  <p className="mt-1 text-lg font-bold tabular-nums text-foreground">
                    {day.vitals.hrvMs} ms
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Base: {Math.round(baseline.hrvMean)} ms
                  </p>
                </div>
                <div className="rounded-2xl bg-muted/35 border border-border/70 p-3">
                  <p className="text-[11px] uppercase tracking-wider text-muted-foreground">
                    FC Reposo
                  </p>
                  <p className="mt-1 text-lg font-bold tabular-nums text-foreground">
                    {day.vitals.rhrBpm} lpm
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Base: {Math.round(baseline.rhrMean)} lpm
                  </p>
                </div>
                <div className="rounded-2xl bg-muted/35 border border-border/70 p-3">
                  <p className="text-[11px] uppercase tracking-wider text-muted-foreground">
                    Temp. Piel
                  </p>
                  <p className="mt-1 text-lg font-bold tabular-nums text-foreground">
                    {day.vitals.skinTempDeltaC >= 0 ? '+' : ''}
                    {day.vitals.skinTempDeltaC.toFixed(2)}°C
                  </p>
                  <p className="text-xs text-muted-foreground">Desviación nocturna</p>
                </div>
                <div className="rounded-2xl bg-muted/35 border border-border/70 p-3">
                  <p className="text-[11px] uppercase tracking-wider text-muted-foreground">
                    Aporte Sueño
                  </p>
                  <p className="mt-1 text-lg font-bold tabular-nums text-foreground">
                    {day.sleepScore}%
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {fmtHM(day.sleep.totalSleepMin)} dormidos
                  </p>
                </div>
              </>
            )}

            {metric === 'strain' && (
              <>
                <div className="rounded-2xl bg-muted/35 border border-border/70 p-3">
                  <p className="text-[11px] uppercase tracking-wider text-muted-foreground">
                    Objetivo Diario
                  </p>
                  <p className="mt-1 text-lg font-bold tabular-nums text-amber-500">
                    {day.targetStrainMin}–{day.targetStrainMax}%
                  </p>
                  <p className="text-xs text-muted-foreground">Ajustado por Recovery</p>
                </div>
                <div className="rounded-2xl bg-muted/35 border border-border/70 p-3">
                  <p className="text-[11px] uppercase tracking-wider text-muted-foreground">
                    Energía Activa
                  </p>
                  <p className="mt-1 text-lg font-bold tabular-nums text-foreground">
                    {day.activeKcal} kcal
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {day.steps.toLocaleString('es-ES')} pasos
                  </p>
                </div>
                <div className="rounded-2xl bg-muted/35 border border-border/70 p-3 col-span-2">
                  <p className="text-[11px] uppercase tracking-wider text-muted-foreground mb-2">
                    Progreso hacia zona óptima
                  </p>
                  <div className="relative h-3 rounded-full bg-muted overflow-hidden">
                    <div
                      className="absolute top-0 bottom-0 bg-amber-500/25"
                      style={{
                        left: `${day.targetStrainMin}%`,
                        width: `${Math.max(4, day.targetStrainMax - day.targetStrainMin)}%`,
                      }}
                    />
                    <div
                      className="h-full rounded-full bg-amber-500 transition-all duration-500"
                      style={{ width: `${day.strainScore}%` }}
                    />
                  </div>
                </div>
              </>
            )}

            {metric === 'sleep' && (
              <>
                <div className="rounded-2xl bg-muted/35 border border-border/70 p-3">
                  <p className="text-[11px] uppercase tracking-wider text-muted-foreground">
                    Tiempo Dormido
                  </p>
                  <p className="mt-1 text-lg font-bold tabular-nums text-foreground">
                    {fmtHM(day.sleep.totalSleepMin)}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Meta: {fmtHM(profile.sleepGoalMin)}
                  </p>
                </div>
                <div className="rounded-2xl bg-muted/35 border border-border/70 p-3">
                  <p className="text-[11px] uppercase tracking-wider text-muted-foreground">
                    Eficiencia
                  </p>
                  <p className="mt-1 text-lg font-bold tabular-nums text-foreground">
                    {day.sleep.efficiencyPct}%
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {day.sleep.disturbances} interrupciones
                  </p>
                </div>
                <div className="rounded-2xl bg-muted/35 border border-border/70 p-3">
                  <p className="text-[11px] uppercase tracking-wider text-muted-foreground">
                    En Cama
                  </p>
                  <p className="mt-1 text-lg font-bold tabular-nums text-foreground">
                    {fmtHM(day.sleep.timeInBedMin)}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {day.sleep.bedTime} &rarr; {day.sleep.wakeTime}
                  </p>
                </div>
                <div className="rounded-2xl bg-muted/35 border border-border/70 p-3">
                  <p className="text-[11px] uppercase tracking-wider text-muted-foreground">
                    Sueño Reparador
                  </p>
                  <p className="mt-1 text-lg font-bold tabular-nums text-foreground">
                    {fmtHM(day.sleep.deepMin + day.sleep.remMin)}
                  </p>
                  <p className="text-xs text-muted-foreground">Profundo + REM</p>
                </div>
              </>
            )}
          </div>
        </div>

        {metric === 'sleep' && (
          <div className="mt-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2">
              Hipnograma de fases
            </h3>
            <SleepHypnogram sleep={day.sleep} />
          </div>
        )}

        <div className="mt-5 pt-4 border-t border-border/70">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Tendencia últimos {recent.length} días (
              {metric === 'recovery' ? 'HRV ms' : meta.title})
            </h3>
            <div className="flex items-center gap-1">
              {([14, 30, 60] as const).map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setRangeDays(r)}
                  className={`min-h-[34px] rounded-full px-3 py-1 text-[11px] font-semibold transition-all ${
                    rangeDays === r
                      ? 'bg-foreground text-background'
                      : 'bg-muted/50 text-muted-foreground hover:text-foreground border border-border/60'
                  }`}
                >
                  {r}d
                </button>
              ))}
            </div>
          </div>
          <TrendChart
            color={meta.color}
            unit={metric === 'recovery' ? ' ms' : '%'}
            baselineMean={metric === 'recovery' ? baseline.hrvMean : undefined}
            baselineBand={metric === 'recovery' ? baseline.hrvStd : undefined}
            values={recent.map((d) => ({
              label: d.date.slice(5),
              value:
                metric === 'recovery'
                  ? d.vitals.hrvMs
                  : metric === 'strain'
                    ? d.strainScore
                    : d.sleepScore,
            }))}
          />
        </div>
      </div>
    </div>
  );
};
