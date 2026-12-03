'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  Copy,
  Info,
  Scale,
  Sparkles,
  TrendingUp,
  X,
} from 'lucide-react';
import {
  computeProgressiveOverload,
  EffortRating,
  ProgressionActionType,
  ProgressionChange,
} from '@/lib/progressive-overload-engine';
import { StrengthRoutine } from '@/lib/types';

interface ProgressionAdviceModalProps {
  isOpen: boolean;
  routine: StrengthRoutine;
  onClose: () => void;
  onApplySingle: (
    blockId: string,
    suggested: { sets: number; reps: number; weightKg: number; restSeconds: number },
    exerciseName: string
  ) => void;
  onApplyAll: (updatedRoutine: StrengthRoutine, count: number) => void;
}

const ACTION_BADGES: Record<
  ProgressionActionType,
  { label: string; className: string }
> = {
  increase_weight: {
    label: 'Subir peso',
    className:
      'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
  },
  increase_reps: {
    label: 'Subir reps',
    className:
      'bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-500/30',
  },
  increase_sets: {
    label: '+1 serie',
    className:
      'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/30',
  },
  deload: {
    label: 'Descarga',
    className:
      'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/30',
  },
  consolidate: {
    label: 'Consolidar',
    className:
      'bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-500/30',
  },
};

export function ProgressionAdviceModal({
  isOpen,
  routine,
  onClose,
  onApplySingle,
  onApplyAll,
}: ProgressionAdviceModalProps) {
  const [fallbackEffort, setFallbackEffort] = useState<EffortRating>('optimal');
  const [appliedBlockIds, setAppliedBlockIds] = useState<Record<string, boolean>>({});
  const [copiedSummary, setCopiedSummary] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setAppliedBlockIds({});
      setCopiedSummary(false);
    }
  }, [isOpen, routine.id]);

  const { updatedRoutine, changes } = useMemo(
    () => computeProgressiveOverload(routine, fallbackEffort),
    [routine, fallbackEffort]
  );

  const summaryText = useMemo(() => {
    if (changes.length === 0) {
      return 'No hay ejercicios en la rutina actual para evaluar.';
    }
    const header = `Recomendación de Progresión · ${routine.name} (${changes.length} ejercicios)\n`;
    const lines = changes.map((c: ProgressionChange, idx: number) => {
      const curLoad = c.current.weightKg > 0 ? `${c.current.weightKg} kg` : 'Libre';
      const sugLoad = c.suggested.weightKg > 0 ? `${c.suggested.weightKg} kg` : 'Libre';
      const unit = c.isTimed ? 's' : '';
      return `${idx + 1}. ${c.exerciseName}\n   Actual: ${c.current.sets}×${c.current.reps}${unit} (${curLoad}, ${c.current.restSeconds}s desc.)\n   Sugerido: ${c.suggested.sets}×${c.suggested.reps}${unit} (${sugLoad}, ${c.suggested.restSeconds}s desc.) [${c.summary}]\n   Motivo: ${c.reason}`;
    });
    return `${header}\n${lines.join('\n\n')}`;
  }, [changes, routine.name]);

  if (!isOpen) return null;

  const hasApplicableChange = changes.some(
    (c) =>
      !appliedBlockIds[c.blockId] &&
      (c.current.sets !== c.suggested.sets ||
        c.current.reps !== c.suggested.reps ||
        c.current.weightKg !== c.suggested.weightKg ||
        c.current.restSeconds !== c.suggested.restSeconds)
  );

  const handleCopySummary = async () => {
    try {
      await navigator.clipboard.writeText(summaryText);
      setCopiedSummary(true);
      setTimeout(() => setCopiedSummary(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Recomendaciones de progresión progresiva"
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
    >
      <div className="bg-card border border-border/70 rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-200 my-auto">
        {/* Header */}
        <div className="p-5 sm:p-6 border-b border-border/70 flex items-start justify-between gap-4 shrink-0">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-500/30 text-[11px] font-semibold">
              <TrendingUp className="w-3.5 h-3.5" />
              <span>Asistente de Sobrecarga Progresiva</span>
            </div>
            <h3 className="text-lg sm:text-xl font-bold text-foreground">
              Recomendación para tu próxima sesión
            </h3>
            <p className="text-xs text-muted-foreground">
              Rutina: <strong className="text-foreground">{routine.name}</strong>
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar asistente de progresión"
            className="min-h-[42px] min-w-[42px] flex items-center justify-center rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Contenido scrollable */}
        <div className="p-5 sm:p-6 space-y-4 overflow-y-auto flex-1">
          {/* Aviso explícito de no modificación automática */}
          <div className="rounded-xl bg-blue-500/10 border border-blue-500/25 p-3.5 flex items-start gap-2.5 text-xs text-foreground">
            <Info className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
            <p className="leading-relaxed">
              <strong>No se ha modificado ningún peso ni repetición.</strong> Revisa las
              recomendaciones generadas a partir de tu historial y decide tú si quieres
              aplicar alguna sugerencia o ajustar los valores manualmente.
            </p>
          </div>

          {/* Selector de esfuerzo por defecto para ejercicios sin historial previo */}
          <div className="flex flex-wrap items-center justify-between gap-2 bg-muted/30 border border-border/60 rounded-xl px-3.5 py-2.5">
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Scale className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
              <span>Referencia si no hay historial guardado:</span>
            </div>
            <div className="flex items-center gap-1.5">
              {(
                [
                  { id: 'easy', label: 'Fácil' },
                  { id: 'optimal', label: 'Óptimo' },
                  { id: 'hard', label: 'Al límite' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setFallbackEffort(opt.id)}
                  className={`min-h-[34px] px-2.5 py-1 rounded-lg text-xs font-semibold border transition-all active:scale-[0.98] ${
                    fallbackEffort === opt.id
                      ? 'bg-indigo-600 border-indigo-600 text-white'
                      : 'bg-card border-border/70 text-foreground hover:bg-muted'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Cuadro de texto con el resumen completo legible */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="progression-advice-textbox"
                className="text-xs font-bold uppercase tracking-wider text-muted-foreground"
              >
                Resumen en texto de recomendaciones
              </label>
              <button
                type="button"
                onClick={handleCopySummary}
                className="min-h-[34px] px-2.5 py-1 rounded-lg bg-muted/50 hover:bg-muted border border-border/60 text-xs font-semibold text-foreground inline-flex items-center gap-1.5 transition-all active:scale-[0.98]"
              >
                {copiedSummary ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Copiado</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copiar texto</span>
                  </>
                )}
              </button>
            </div>
            <textarea
              id="progression-advice-textbox"
              readOnly
              rows={5}
              value={summaryText}
              className="w-full rounded-xl border border-border/70 bg-muted/25 p-3 text-base sm:text-xs font-mono text-foreground leading-relaxed resize-y focus:outline-none focus:ring-2 focus:ring-indigo-500/25"
            />
          </div>

          {/* Tarjetas por ejercicio con comparación Antes -> Sugerido y acción opcional */}
          <div className="space-y-2.5">
            <div className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
              Detalle por ejercicio
            </div>
            {changes.map((item) => {
              const badge =
                item.isTimed && item.actionType === 'increase_reps'
                  ? { label: 'Subir tiempo', className: ACTION_BADGES.increase_reps.className }
                  : ACTION_BADGES[item.actionType];
              const unit = item.isTimed ? 's' : '';
              const isApplied = Boolean(appliedBlockIds[item.blockId]);
              const isChanged =
                item.current.sets !== item.suggested.sets ||
                item.current.reps !== item.suggested.reps ||
                item.current.weightKg !== item.suggested.weightKg ||
                item.current.restSeconds !== item.suggested.restSeconds;

              return (
                <div
                  key={item.blockId}
                  className="rounded-xl border border-border/70 bg-muted/20 p-3.5 space-y-2"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold text-foreground">
                          {item.exerciseName}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-md border text-[11px] font-semibold ${badge.className}`}
                        >
                          {badge.label}
                        </span>
                        {!item.hasHistory && (
                          <span className="px-2 py-0.5 rounded-md bg-muted text-muted-foreground text-[10px] font-medium">
                            Sin historial previo
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 text-xs tabular-nums">
                        <span className="text-muted-foreground font-medium">
                          Actual: {item.current.sets}&times;{item.current.reps}{unit} &bull;{' '}
                          {item.current.weightKg > 0 ? `${item.current.weightKg} kg` : 'Libre'} &bull;{' '}
                          {item.current.restSeconds}s
                        </span>
                        <ArrowRight className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                        <span className="font-bold text-foreground">
                          Sugerido: {item.suggested.sets}&times;{item.suggested.reps}{unit} &bull;{' '}
                          {item.suggested.weightKg > 0 ? `${item.suggested.weightKg} kg` : 'Libre'} &bull;{' '}
                          {item.suggested.restSeconds}s
                        </span>
                      </div>
                    </div>

                    {isChanged && (
                      <button
                        type="button"
                        disabled={isApplied}
                        onClick={() => {
                          onApplySingle(item.blockId, item.suggested, item.exerciseName);
                          setAppliedBlockIds((prev) => ({ ...prev, [item.blockId]: true }));
                        }}
                        className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 border transition-all active:scale-[0.98] shrink-0 ${
                          isApplied
                            ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-700 dark:text-emerald-300'
                            : 'bg-card hover:bg-accent border-border/80 text-foreground'
                        }`}
                      >
                        {isApplied ? (
                          <>
                            <Check className="w-3.5 h-3.5" />
                            <span>Aplicado</span>
                          </>
                        ) : (
                          <>
                            <Sparkles className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                            <span>Aplicar este</span>
                          </>
                        )}
                      </button>
                    )}
                  </div>

                  <p className="text-xs text-muted-foreground leading-relaxed flex items-start gap-1.5">
                    {item.actionType === 'deload' ? (
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0 mt-0.5" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5 text-indigo-500 shrink-0 mt-0.5" />
                    )}
                    <span>{item.reason}</span>
                  </p>
                </div>
              );
            })}
          </div>
        </div>

        {/* Footer */}
        <div className="p-4 sm:p-5 border-t border-border/70 bg-muted/20 flex flex-wrap items-center justify-end gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[42px] px-4 py-2 rounded-xl bg-card hover:bg-accent border border-border/80 text-xs sm:text-sm font-semibold text-foreground transition-all active:scale-[0.98]"
          >
            Cerrar sin cambiar
          </button>

          {hasApplicableChange && (
            <button
              type="button"
              onClick={() => {
                const count = changes.filter(
                  (c) =>
                    c.current.sets !== c.suggested.sets ||
                    c.current.reps !== c.suggested.reps ||
                    c.current.weightKg !== c.suggested.weightKg ||
                    c.current.restSeconds !== c.suggested.restSeconds
                ).length;
                onApplyAll(updatedRoutine, count);
              }}
              className="min-h-[42px] px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 shadow-sm transition-all active:scale-[0.98]"
            >
              <TrendingUp className="w-4 h-4" />
              <span>Aplicar todas las sugerencias</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
