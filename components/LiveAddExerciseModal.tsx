'use client';

import React, { useMemo, useState } from 'react';
import { CheckCircle2, Dumbbell, Filter, Layers, Plus, Search, X } from 'lucide-react';
import {
  CatalogExercise,
  DEFAULT_TIMED_EXERCISE_SECONDS,
  EquipmentType,
  EXERCISE_CATALOG,
  isTimedExercise,
  MuscleGroup,
} from '@/lib/exercise-catalog';
import { ExerciseLastSessionSets } from '@/lib/last-session-sets';
import { ExerciseProgressRecord } from '@/lib/progressive-overload-engine';

interface LiveAddExerciseModalProps {
  isOpen: boolean;
  onClose: () => void;
  existingExerciseIds: string[];
  lastSessionSetsMap: Record<string, ExerciseLastSessionSets>;
  history: Record<string, ExerciseProgressRecord>;
  onAddExercise: (
    exercise: CatalogExercise,
    config: { sets: number; reps: number; weightKg: number; restSeconds: number }
  ) => void;
}

const MUSCLE_OPTIONS: ('Todos' | MuscleGroup)[] = [
  'Todos',
  'Pecho',
  'Espalda',
  'Piernas',
  'Hombros',
  'Brazos',
  'Core',
];

const EQUIPMENT_OPTIONS: ('Todas' | EquipmentType)[] = [
  'Todas',
  'Barra',
  'Mancuernas',
  'Polea',
  'Máquina',
  'Peso Corporal',
];

export default function LiveAddExerciseModal({
  isOpen,
  onClose,
  existingExerciseIds,
  lastSessionSetsMap,
  history,
  onAddExercise,
}: LiveAddExerciseModalProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [muscleFilter, setMuscleFilter] = useState<'Todos' | MuscleGroup>('Todos');
  const [equipmentFilter, setEquipmentFilter] = useState<'Todas' | EquipmentType>('Todas');
  const [setsCount, setSetsCount] = useState(3);
  const [repsCount, setRepsCount] = useState(10);
  const [restSeconds, setRestSeconds] = useState(90);

  const existingSet = useMemo(() => new Set(existingExerciseIds), [existingExerciseIds]);
  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredExercises = useMemo(() => {
    return EXERCISE_CATALOG.filter((ex) => {
      if (muscleFilter !== 'Todos' && ex.muscleGroup !== muscleFilter) return false;
      if (equipmentFilter !== 'Todas' && ex.equipment !== equipmentFilter) return false;
      if (!normalizedQuery) return true;
      return (
        ex.name.toLowerCase().includes(normalizedQuery) ||
        ex.muscleGroup.toLowerCase().includes(normalizedQuery) ||
        ex.pattern.toLowerCase().includes(normalizedQuery) ||
        ex.equipment.toLowerCase().includes(normalizedQuery)
      );
    });
  }, [muscleFilter, equipmentFilter, normalizedQuery]);

  if (!isOpen) return null;

  const getSuggestedInitialWeight = (ex: CatalogExercise): number => {
    const prevLastSet = lastSessionSetsMap[ex.id]?.sets?.[0]?.weightKg;
    if (prevLastSet !== undefined) return prevLastSet;
    const prevRec = history[ex.id]?.lastWeightKg;
    if (prevRec !== undefined) return prevRec;
    return ex.equipment === 'Peso Corporal' ? 0 : 20;
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs animate-in fade-in duration-150">
      <div className="bg-card text-foreground rounded-2xl border border-border/80 shadow-2xl max-w-2xl w-full max-h-[88vh] flex flex-col overflow-hidden animate-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="p-4 sm:p-5 border-b border-border/60 bg-muted/25 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-blue-500/15 border border-blue-500/30 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
              <Plus className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="font-bold text-foreground text-base truncate">
                Añadir Ejercicio al Entreno
              </h3>
              <p className="text-xs text-muted-foreground">
                Se añadirá a tu sesión activa sin detener el cronómetro
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar selector"
            className="min-h-[42px] min-w-[42px] flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted rounded-lg transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Parámetros iniciales rápidos */}
        <div className="px-4 py-3 bg-muted/35 border-b border-border/60 flex flex-wrap items-center gap-3 text-xs">
          <div className="flex items-center gap-1.5">
            <span className="font-semibold text-muted-foreground">Series:</span>
            {[2, 3, 4, 5].map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => setSetsCount(n)}
                className={`min-h-[34px] px-2.5 rounded-lg font-bold border tabular-nums transition-all ${
                  setsCount === n
                    ? 'bg-blue-600 border-blue-600 text-white'
                    : 'bg-card border-border/70 text-foreground hover:bg-accent'
                }`}
              >
                {n}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5">
            <span className="font-semibold text-muted-foreground">Reps:</span>
            {[8, 10, 12, 15].map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setRepsCount(r)}
                className={`min-h-[34px] px-2.5 rounded-lg font-bold border tabular-nums transition-all ${
                  repsCount === r
                    ? 'bg-blue-600 border-blue-600 text-white'
                    : 'bg-card border-border/70 text-foreground hover:bg-accent'
                }`}
              >
                {r}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5">
            <span className="font-semibold text-muted-foreground">Descanso:</span>
            {[60, 90, 120].map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setRestSeconds(s)}
                className={`min-h-[34px] px-2.5 rounded-lg font-bold border tabular-nums transition-all ${
                  restSeconds === s
                    ? 'bg-emerald-600 border-emerald-600 text-white'
                    : 'bg-card border-border/70 text-foreground hover:bg-accent'
                }`}
              >
                {s}s
              </button>
            ))}
          </div>
        </div>

        {/* Buscador y Filtros */}
        <div className="px-4 py-3 bg-card border-b border-border/60 space-y-2 text-xs">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar ejercicio por nombre, músculo o material..."
              className="w-full min-h-[42px] pl-8 pr-8 py-1.5 text-base sm:text-xs bg-muted/40 focus:bg-background border border-border/70 rounded-lg text-foreground placeholder:text-muted-foreground outline-none focus:ring-2 focus:ring-blue-500/25"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Limpiar búsqueda"
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-muted-foreground hover:text-foreground"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            <Layers className="w-3.5 h-3.5 text-muted-foreground shrink-0 mr-1" />
            {MUSCLE_OPTIONS.map((grp) => (
              <button
                key={grp}
                type="button"
                onClick={() => setMuscleFilter(grp)}
                className={`min-h-[36px] px-2.5 py-1 rounded-lg font-medium whitespace-nowrap transition-all ${
                  muscleFilter === grp
                    ? 'bg-indigo-600 text-white shadow-xs'
                    : 'bg-muted hover:bg-accent text-muted-foreground hover:text-foreground'
                }`}
              >
                {grp}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto">
            <Filter className="w-3.5 h-3.5 text-muted-foreground shrink-0 mr-1" />
            {EQUIPMENT_OPTIONS.map((eq) => (
              <button
                key={eq}
                type="button"
                onClick={() => setEquipmentFilter(eq)}
                className={`min-h-[34px] px-2.5 py-1 rounded-lg font-medium whitespace-nowrap transition-all ${
                  equipmentFilter === eq
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'bg-muted hover:bg-accent text-muted-foreground hover:text-foreground'
                }`}
              >
                {eq}
              </button>
            ))}
          </div>
        </div>

        {/* Listado del Catálogo */}
        <div className="p-4 overflow-y-auto space-y-2.5 flex-1">
          {filteredExercises.length === 0 ? (
            <div className="text-center py-8">
              <Dumbbell className="w-8 h-8 text-muted-foreground/50 mx-auto mb-2" />
              <p className="text-sm font-medium text-foreground">No se encontraron ejercicios</p>
              <p className="text-xs text-muted-foreground mt-1">
                Prueba cambiando el grupo muscular, el material o el texto buscado.
              </p>
            </div>
          ) : (
            filteredExercises.map((ex) => {
              const alreadyInSession = existingSet.has(ex.id);
              const timed = isTimedExercise(ex);
              const initialWeight = getSuggestedInitialWeight(ex);
              const prevDetail = lastSessionSetsMap[ex.id]?.sets?.[0] ||
                (history[ex.id]
                  ? { weightKg: history[ex.id].lastWeightKg, reps: history[ex.id].lastReps }
                  : null);
              const initialRepsOrSecs = timed
                ? prevDetail?.reps && prevDetail.reps >= 10
                  ? prevDetail.reps
                  : DEFAULT_TIMED_EXERCISE_SECONDS
                : repsCount;

              return (
                <div
                  key={ex.id}
                  className="p-3.5 rounded-xl border border-border/80 hover:border-blue-500/50 hover:bg-blue-500/5 bg-muted/20 transition-all flex items-center justify-between gap-3"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-semibold text-foreground text-sm">
                        {ex.name}
                      </span>
                      {alreadyInSession && (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 text-[10px] font-semibold">
                          <CheckCircle2 className="w-3 h-3" />
                          <span>Ya en sesión</span>
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      <span className="px-2 py-0.5 rounded bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border border-indigo-500/20 font-medium text-[11px]">
                        {ex.muscleGroup}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-muted text-foreground font-medium text-[11px] border border-border/60">
                        {ex.equipment}
                      </span>
                      {prevDetail && (
                        <span className="text-[11px] tabular-nums">
                          Última vez:{' '}
                          {timed
                            ? `${prevDetail.weightKg > 0 ? `${prevDetail.weightKg}kg × ` : ''}${prevDetail.reps}s`
                            : `${prevDetail.weightKg}kg × ${prevDetail.reps}`}
                        </span>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      onAddExercise(ex, {
                        sets: setsCount,
                        reps: initialRepsOrSecs,
                        weightKg: initialWeight,
                        restSeconds,
                      });
                      onClose();
                    }}
                    className="min-h-[42px] px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-xs transition-all active:scale-[0.98] shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Añadir</span>
                  </button>
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="p-3.5 bg-muted/35 border-t border-border/60 flex justify-between items-center text-xs text-muted-foreground">
          <span>{filteredExercises.length} ejercicios en catálogo</span>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] px-4 py-1.5 rounded-lg bg-card border border-border/80 hover:bg-accent font-semibold text-foreground"
          >
            Cancelar
          </button>
        </div>
      </div>
    </div>
  );
}
