'use client';

import React, { useEffect, useState } from 'react';
import { Activity, BatteryCharging, Dumbbell, X } from 'lucide-react';
import type { NapLog, WorkoutCategory, WorkoutLog } from '@/lib/bevel/types';

interface QuickLogModalProps {
  open: boolean;
  onClose: () => void;
  onAddWorkout: (workout: Omit<WorkoutLog, 'id' | 'strainContribution' | 'source'>) => void;
  onAddNap: (nap: Omit<NapLog, 'id'>) => void;
  onUpdateBiometrics: (hrvMs: number, rhrBpm: number, sleepHours: number) => void;
  currentHrv: number;
  currentRhr: number;
  currentSleepHours: number;
}

export const QuickLogModal: React.FC<QuickLogModalProps> = ({
  open,
  onClose,
  onAddWorkout,
  onAddNap,
  onUpdateBiometrics,
  currentHrv,
  currentRhr,
  currentSleepHours,
}) => {
  const [tab, setTab] = useState<'workout' | 'nap' | 'biometrics'>('biometrics');

  const [wTitle, setWTitle] = useState('Carrera de umbral');
  const [wType, setWType] = useState<WorkoutCategory>('cardio');
  const [wDuration, setWDuration] = useState(45);
  const [wAvgHr, setWAvgHr] = useState(154);

  const [nDuration, setNDuration] = useState(25);
  const [nQuality, setNQuality] = useState<'light' | 'restorative'>('restorative');

  const [hrv, setHrv] = useState(currentHrv);
  const [rhr, setRhr] = useState(currentRhr);
  const [sleepH, setSleepH] = useState(Number(currentSleepHours.toFixed(1)));

  useEffect(() => {
    if (open) {
      setHrv(currentHrv);
      setRhr(currentRhr);
      setSleepH(Number(currentSleepHours.toFixed(1)));
    }
  }, [open, currentHrv, currentRhr, currentSleepHours]);

  if (!open) return null;

  const submitWorkout = (e: React.FormEvent) => {
    e.preventDefault();
    const now = new Date();
    const startTime = `${String(now.getHours()).padStart(2, '0')}:${String(
      now.getMinutes()
    ).padStart(2, '0')}`;
    onAddWorkout({
      title: wTitle.trim() || 'Entrenamiento',
      type: wType,
      startTime,
      durationMin: Math.max(5, Number(wDuration)),
      avgHr: Math.max(70, Math.min(210, Number(wAvgHr))),
      maxHr: Math.min(220, Number(wAvgHr) + 18),
      calories: Math.round(Number(wDuration) * (Number(wAvgHr) * 0.065)),
    });
    onClose();
  };

  const submitNap = (e: React.FormEvent) => {
    e.preventDefault();
    const now = new Date();
    const startTime = `${String(now.getHours()).padStart(2, '0')}:${String(
      now.getMinutes()
    ).padStart(2, '0')}`;
    onAddNap({
      startTime,
      durationMin: Math.max(10, Number(nDuration)),
      quality: nQuality,
    });
    onClose();
  };

  const submitBiometrics = (e: React.FormEvent) => {
    e.preventDefault();
    onUpdateBiometrics(Number(hrv), Number(rhr), Number(sleepH));
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/60 backdrop-blur-xs p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl bg-card border border-border/80 p-5 sm:p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between pb-3 border-b border-border/70">
          <h2 className="text-base font-bold text-foreground">Registro biométrico rápido</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="min-h-[42px] min-w-[42px] rounded-full bg-muted/60 hover:bg-muted border border-border/60 flex items-center justify-center text-muted-foreground hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid grid-cols-3 gap-1.5 my-4 p-1 rounded-2xl bg-muted/50 border border-border/60">
          {[
            { id: 'biometrics' as const, label: 'Biometría', icon: Activity },
            { id: 'workout' as const, label: 'Entreno', icon: Dumbbell },
            { id: 'nap' as const, label: 'Siesta', icon: BatteryCharging },
          ].map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`min-h-[42px] flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-semibold transition-all ${
                  active
                    ? 'bg-card text-foreground shadow-xs border border-border/80'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        {tab === 'workout' && (
          <form onSubmit={submitWorkout} className="space-y-3">
            <div>
              <label className="block text-xs font-medium text-muted-foreground mb-1">
                Nombre de la sesión
              </label>
              <input
                type="text"
                value={wTitle}
                onChange={(e) => setWTitle(e.target.value)}
                className="w-full min-h-[42px] rounded-xl bg-background border border-border/70 px-3 py-2 text-base sm:text-sm text-foreground outline-none focus:ring-2 focus:ring-blue-500/25"
              />
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-xs font-medium text-muted-foreground mb-1">
                  Tipo
                </label>
                <select
                  value={wType}
                  onChange={(e) => setWType(e.target.value as WorkoutCategory)}
                  className="w-full min-h-[42px] rounded-xl bg-background border border-border/70 px-2.5 py-2 text-base sm:text-xs text-foreground outline-none"
                >
                  <option value="cardio">Cardio</option>
                  <option value="strength">Fuerza</option>
                  <option value="hiit">HIIT</option>
                  <option value="cycling">Ciclismo</option>
                  <option value="walk">Caminata</option>
                  <option value="yoga">Movilidad</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-muted-foreground mb-1">
                  Duración (min)
                </label>
                <input
                  type="number"
                  min={5}
                  max={360}
                  value={wDuration}
                  onChange={(e) => setWDuration(Number(e.target.value))}
                  className="w-full min-h-[42px] rounded-xl bg-background border border-border/70 px-3 py-2 text-base sm:text-sm tabular-nums text-foreground outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-muted-foreground mb-1">
                  FC media
                </label>
                <input
                  type="number"
                  min={75}
                  max={205}
                  value={wAvgHr}
                  onChange={(e) => setWAvgHr(Number(e.target.value))}
                  className="w-full min-h-[42px] rounded-xl bg-background border border-border/70 px-3 py-2 text-base sm:text-sm tabular-nums text-foreground outline-none"
                />
              </div>
            </div>

            <button
              type="submit"
              className="w-full min-h-[44px] mt-2 rounded-2xl bg-amber-500 hover:bg-amber-600 text-white py-2.5 text-sm font-semibold transition-all active:scale-[0.98]"
            >
              Guardar entreno y recalcular Strain
            </button>
          </form>
        )}

        {tab === 'nap' && (
          <form onSubmit={submitNap} className="space-y-3">
            <div>
              <label className="block text-xs font-medium text-muted-foreground mb-1">
                Duración de siesta / descanso (min)
              </label>
              <input
                type="number"
                min={10}
                max={180}
                value={nDuration}
                onChange={(e) => setNDuration(Number(e.target.value))}
                className="w-full min-h-[42px] rounded-xl bg-background border border-border/70 px-3 py-2 text-base sm:text-sm tabular-nums text-foreground outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-muted-foreground mb-1">
                Calidad percibida
              </label>
              <select
                value={nQuality}
                onChange={(e) => setNQuality(e.target.value as 'light' | 'restorative')}
                className="w-full min-h-[42px] rounded-xl bg-background border border-border/70 px-3 py-2 text-base sm:text-sm text-foreground outline-none"
              >
                <option value="restorative">Reparadora (recarga alta)</option>
                <option value="light">Ligera / Desconexión</option>
              </select>
            </div>
            <button
              type="submit"
              className="w-full min-h-[44px] mt-2 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white py-2.5 text-sm font-semibold transition-all active:scale-[0.98]"
            >
              Recargar Energy Bank
            </button>
          </form>
        )}

        {tab === 'biometrics' && (
          <form onSubmit={submitBiometrics} className="space-y-3">
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-xs font-medium text-muted-foreground mb-1">
                  HRV (ms)
                </label>
                <input
                  type="number"
                  min={15}
                  max={180}
                  value={hrv}
                  onChange={(e) => setHrv(Number(e.target.value))}
                  className="w-full min-h-[42px] rounded-xl bg-background border border-border/70 px-3 py-2 text-base sm:text-sm tabular-nums text-foreground outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-muted-foreground mb-1">
                  FC Reposo
                </label>
                <input
                  type="number"
                  min={35}
                  max={110}
                  value={rhr}
                  onChange={(e) => setRhr(Number(e.target.value))}
                  className="w-full min-h-[42px] rounded-xl bg-background border border-border/70 px-3 py-2 text-base sm:text-sm tabular-nums text-foreground outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-muted-foreground mb-1">
                  Sueño (h)
                </label>
                <input
                  type="number"
                  step="0.1"
                  min={2}
                  max={14}
                  value={sleepH}
                  onChange={(e) => setSleepH(Number(e.target.value))}
                  className="w-full min-h-[42px] rounded-xl bg-background border border-border/70 px-3 py-2 text-base sm:text-sm tabular-nums text-foreground outline-none"
                />
              </div>
            </div>
            <button
              type="submit"
              className="w-full min-h-[44px] mt-2 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white py-2.5 text-sm font-semibold transition-all active:scale-[0.98]"
            >
              Actualizar Recovery y Sleep
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
