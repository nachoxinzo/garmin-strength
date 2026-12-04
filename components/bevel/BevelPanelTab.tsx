'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Apple,
  BatteryCharging,
  ChevronRight,
  Clock,
  Dumbbell,
  Flame,
  HeartPulse,
  Moon,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Watch,
  Zap,
} from 'lucide-react';
import type { UserProfile } from '@/lib/social-service';
import type { GarminAccountStatus } from '@/lib/types';
import {
  loadGarminWellnessSnapshot,
  saveGarminWellnessSnapshot,
} from '@/lib/garmin-wellness-client';
import {
  BevelPersistedState,
  BevelSourcesMeta,
  BevelUserProfile,
  CoachMessage,
  DailyMetrics,
  DataSourceKind,
  HealthVitalFlag,
  NapLog,
  WorkoutLog,
} from '@/lib/bevel/types';
import {
  createEmptyBevelState,
  loadBevelStateMultiUser,
  saveBevelStateMultiUser,
} from '@/lib/bevel/bevel-storage';
import { importAppleHealthFile } from '@/lib/bevel/apple-health-parser';
import {
  buildDefaultSleep,
  buildIntradayCurve,
  formatDateISO,
} from '@/lib/bevel/helpers';
import {
  computePersonalBaseline,
  estimateWorkoutStrain,
  evaluateHealthMonitor,
  getRecoveryStatus,
  recomputeAllDays,
} from '@/lib/bevel/scoring';
import { generateDailyBriefing } from '@/lib/bevel/coach-engine';
import {
  loadIronSyncWorkoutLogs,
  mergeWorkoutLogsIntoBevelDays,
} from '@/lib/bevel/workout-logs-bridge';
import {
  loadPureGarminBackup,
  mergeAppleHealthIntoWellnessSnapshot,
  mergeGarminConnectIntoBevelDays,
  restorePureGarminWellnessSnapshot,
  savePureGarminBackup,
} from '@/lib/bevel/unified-wellness-bridge';
import { ArcGauge } from './ArcGauge';
import { EnergyBankChart, StressChart } from './SparkCharts';
import { MetricDetailKind, MetricDetailModal } from './MetricDetailModal';
import { QuickLogModal } from './QuickLogModal';
import { BevelIntelligenceView } from './BevelIntelligenceView';
import { BevelSourcesPanel } from './BevelSourcesPanel';

export type BiometricSection = 'overview' | 'coach' | 'sources';

interface BevelPanelTabProps {
  currentUser: UserProfile | null;
  accountStatus: GarminAccountStatus | null;
  onOpenAuth: () => void;
  onOpenGarminAuth: () => void;
  onOpenAppleHealthGuide?: () => void;
  activeSection: BiometricSection;
  onChangeSection: (section: BiometricSection) => void;
  onWellnessUpdated?: () => void;
}

const SOURCE_BADGE: Record<DataSourceKind, { label: string; cls: string }> = {
  ironsync: {
    label: 'IronSync',
    cls: 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30',
  },
  garmin: {
    label: 'Garmin',
    cls: 'bg-sky-500/15 text-sky-600 dark:text-sky-400 border-sky-500/30',
  },
  apple_health: {
    label: 'Apple Health',
    cls: 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/30',
  },
  manual: {
    label: 'Manual',
    cls: 'bg-muted text-muted-foreground border-border',
  },
};

function fmtDayLabel(iso: string, todayIso: string): string {
  if (iso === todayIso) return 'Hoy';
  const d = new Date(`${iso}T12:00:00`);
  return d.toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric' });
}

function fmtHM(min: number): string {
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

function makeEmptyDay(date: string, profile: BevelUserProfile): DailyMetrics {
  const sleep = buildDefaultSleep(profile.sleepGoalMin, 91, 42);
  const intraday = buildIntradayCurve(54, [], 24, 42);
  return {
    date,
    vitals: {
      hrvMs: 58,
      rhrBpm: 54,
      respRate: 14.5,
      spo2Pct: 98,
      skinTempDeltaC: 0.0,
    },
    sleep,
    workouts: [],
    naps: [],
    activeKcal: 0,
    steps: 0,
    intraday,
    recoveryScore: 68,
    sleepScore: 76,
    strainScore: 0,
    targetStrainMin: 36,
    targetStrainMax: 72,
    stressAvg: 24,
    stressCurrent: 24,
    energyCurrent: intraday[intraday.length - 1]?.energy ?? 70,
    energyPeak: 82,
    energyRecharged: 40,
    energyDrained: 12,
    sources: ['manual'],
  };
}

export const BevelPanelTab: React.FC<BevelPanelTabProps> = ({
  currentUser,
  accountStatus,
  onOpenAuth,
  onOpenGarminAuth,
  onOpenAppleHealthGuide,
  activeSection,
  onChangeSection,
  onWellnessUpdated,
}) => {
  const quickAppleInputRef = useRef<HTMLInputElement | null>(null);
  const [state, setState] = useState<BevelPersistedState>(() => createEmptyBevelState());
  const [selectedDate, setSelectedDate] = useState<string>('');
  const [isLoading, setIsLoading] = useState(true);
  const [cloudSynced, setCloudSynced] = useState(false);
  const [tableMissing, setTableMissing] = useState(false);
  const [workoutBridgeCount, setWorkoutBridgeCount] = useState(0);
  const [detailMetric, setDetailMetric] = useState<MetricDetailKind | null>(null);
  const [quickLogOpen, setQuickLogOpen] = useState(false);
  const [isSyncingGarmin, setIsSyncingGarmin] = useState(false);
  const [garminSyncNotice, setGarminSyncNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [quickAppleBusy, setQuickAppleBusy] = useState(false);
  const [quickAppleNotice, setQuickAppleNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [aiCapabilities, setAiCapabilities] = useState<{
    geminiConfigured: boolean;
    openaiConfigured: boolean;
  }>({
    geminiConfigured: false,
    openaiConfigured: false,
  });

  const userId = currentUser?.id ?? null;

  const persistState = useCallback(
    async (next: BevelPersistedState) => {
      setState(next);
      const res = await saveBevelStateMultiUser(next, userId);
      setCloudSynced(res.cloudSaved);
      setTableMissing(res.tableMissing);
    },
    [userId],
  );

  // Cargar estado por usuario e hidratar desde la caché existente de Garmin + workout_logs
  useEffect(() => {
    let active = true;
    setIsLoading(true);

    (async () => {
      const [{ state: loaded, cloudSynced: cloud, tableMissing: missing }, logs] =
        await Promise.all([loadBevelStateMultiUser(userId), loadIronSyncWorkoutLogs()]);

      if (!active) return;

      const cachedGarmin = loadPureGarminBackup() ?? loadGarminWellnessSnapshot();
      const withGarmin = mergeGarminConnectIntoBevelDays(
        loaded.days,
        cachedGarmin,
        [],
        loaded.profile,
      );
      const merged = mergeWorkoutLogsIntoBevelDays(withGarmin, logs, loaded.profile);

      const nextState: BevelPersistedState = {
        ...loaded,
        days: merged.days,
        sourcesMeta: {
          ...loaded.sourcesMeta,
          garminLastSync: cachedGarmin?.syncedAt ?? loaded.sourcesMeta.garminLastSync,
          ironsyncLastMerge: new Date().toISOString(),
          ironsyncSessionsCount: merged.syncedSessionsCount,
        },
        updatedAt: new Date().toISOString(),
      };

      setState(nextState);
      setWorkoutBridgeCount(merged.syncedSessionsCount);
      setCloudSynced(cloud);
      setTableMissing(missing);
      setSelectedDate((prev) =>
        prev && nextState.days.some((d) => d.date === prev)
          ? prev
          : nextState.days[nextState.days.length - 1]?.date ?? formatDateISO(new Date()),
      );
      setIsLoading(false);

      if (nextState.days.length !== loaded.days.length) {
        const saveRes = await saveBevelStateMultiUser(nextState, userId);
        if (active) {
          setCloudSynced(saveRes.cloudSaved);
          setTableMissing(saveRes.tableMissing);
        }
      }
    })();

    fetch('/api/bevel/coach')
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (active && json) {
          setAiCapabilities({
            geminiConfigured: Boolean(json.geminiConfigured),
            openaiConfigured: Boolean(json.openaiConfigured),
          });
        }
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [userId]);

  const sortedDays = useMemo(
    () => [...state.days].sort((a, b) => a.date.localeCompare(b.date)),
    [state.days],
  );

  const baseline = useMemo(() => computePersonalBaseline(sortedDays), [sortedDays]);

  const activeDay = useMemo(() => {
    if (sortedDays.length === 0) return undefined;
    return (
      sortedDays.find((d) => d.date === selectedDate) ?? sortedDays[sortedDays.length - 1]
    );
  }, [sortedDays, selectedDate]);

  const activeIndex = activeDay ? sortedDays.findIndex((d) => d.date === activeDay.date) : -1;
  const prevDay = activeIndex > 0 ? sortedDays[activeIndex - 1] : undefined;
  const latestDay = sortedDays[sortedDays.length - 1];
  const latestPrev = sortedDays.length > 1 ? sortedDays[sortedDays.length - 2] : undefined;

  const briefing = useMemo(() => {
    if (!activeDay) return null;
    return generateDailyBriefing(activeDay, prevDay, baseline, state.profile);
  }, [activeDay, prevDay, baseline, state.profile]);

  const healthItems = useMemo(() => {
    if (!activeDay) return [];
    return evaluateHealthMonitor(activeDay.vitals, baseline);
  }, [activeDay, baseline]);

  const todayIso = useMemo(() => formatDateISO(new Date()), []);
  const recentPills = useMemo(() => sortedDays.slice(-7), [sortedDays]);

  const handleSyncGarminUnified = async () => {
    setIsSyncingGarmin(true);
    setGarminSyncNotice(null);
    try {
      const res = await fetch('/api/garmin/wellness-summary', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (res.status === 401) {
        onOpenGarminAuth();
        throw new Error(data?.error || 'Conecta tu cuenta de Garmin Connect para sincronizar.');
      }
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || 'No se pudo sincronizar con Garmin Connect.');
      }

      saveGarminWellnessSnapshot(data.snapshot);
      savePureGarminBackup(data.snapshot);

      const biometricDays = Array.isArray(data.biometricDays)
        ? (data.biometricDays as DailyMetrics[])
        : [];
      const withGarmin = mergeGarminConnectIntoBevelDays(
        state.days,
        data.snapshot,
        biometricDays,
        state.profile,
      );
      const logs = await loadIronSyncWorkoutLogs();
      const merged = mergeWorkoutLogsIntoBevelDays(withGarmin, logs, state.profile);

      const next: BevelPersistedState = {
        ...state,
        days: merged.days,
        sourcesMeta: {
          ...state.sourcesMeta,
          garminLastSync: data.snapshot?.syncedAt || new Date().toISOString(),
          garminDaysCount: biometricDays.length || merged.days.length,
          ironsyncLastMerge: new Date().toISOString(),
          ironsyncSessionsCount: merged.syncedSessionsCount,
        },
        updatedAt: new Date().toISOString(),
      };

      setWorkoutBridgeCount(merged.syncedSessionsCount);
      await persistState(next);
      if (merged.days.length > 0) {
        setSelectedDate(merged.days[merged.days.length - 1].date);
      }
      onWellnessUpdated?.();
      setGarminSyncNotice({
        ok: true,
        text: 'Garmin sincronizado en toda la app: sueño, HRV, Body Battery, recuperación y actividades actualizadas.',
      });
    } catch (err) {
      setGarminSyncNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Error sincronizando con Garmin Connect.',
      });
    } finally {
      setIsSyncingGarmin(false);
    }
  };

  const handleQuickAppleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setQuickAppleBusy(true);
    setQuickAppleNotice(null);
    try {
      const result = await importAppleHealthFile(file, state.days, state.profile);
      const logs = await loadIronSyncWorkoutLogs();
      const merged = mergeWorkoutLogsIntoBevelDays(result.days, logs, state.profile);
      const next: BevelPersistedState = {
        ...state,
        days: merged.days,
        sourcesMeta: {
          ...state.sourcesMeta,
          appleHealthLastImport: new Date().toISOString(),
          appleHealthDaysCount: result.daysImported,
          ironsyncLastMerge: new Date().toISOString(),
          ironsyncSessionsCount: merged.syncedSessionsCount,
        },
        updatedAt: new Date().toISOString(),
      };
      setWorkoutBridgeCount(merged.syncedSessionsCount);
      await persistState(next);

      const existingSnap = loadGarminWellnessSnapshot();
      mergeAppleHealthIntoWellnessSnapshot(existingSnap, merged.days);
      onWellnessUpdated?.();

      if (merged.days.length > 0) {
        setSelectedDate(merged.days[merged.days.length - 1].date);
      }
      setQuickAppleNotice({
        ok: true,
        text: `Apple Health integrado: ${result.daysImported} días (${result.sleepNights} noches, ${result.hrvRecords} reg. HRV).`,
      });
    } catch (err) {
      setQuickAppleNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Error importando Apple Health',
      });
    } finally {
      setQuickAppleBusy(false);
      e.target.value = '';
    }
  };

  const handleResyncWorkouts = async (): Promise<number> => {
    const logs = await loadIronSyncWorkoutLogs();
    const merged = mergeWorkoutLogsIntoBevelDays(state.days, logs, state.profile);
    const next: BevelPersistedState = {
      ...state,
      days: merged.days,
      sourcesMeta: {
        ...state.sourcesMeta,
        ironsyncLastMerge: new Date().toISOString(),
        ironsyncSessionsCount: merged.syncedSessionsCount,
      },
      updatedAt: new Date().toISOString(),
    };
    setWorkoutBridgeCount(merged.syncedSessionsCount);
    await persistState(next);
    if (merged.days.length > 0) {
      setSelectedDate(merged.days[merged.days.length - 1].date);
    }
    return merged.syncedSessionsCount;
  };

  const handleApplyImportedDays = async (
    nextDays: DailyMetrics[],
    metaPatch: Partial<BevelSourcesMeta>,
  ) => {
    const recomputed = recomputeAllDays(nextDays, state.profile);
    const next: BevelPersistedState = {
      ...state,
      days: recomputed,
      sourcesMeta: {
        ...state.sourcesMeta,
        ...metaPatch,
      },
      updatedAt: new Date().toISOString(),
    };
    await persistState(next);
    if (recomputed.length > 0) {
      setSelectedDate(recomputed[recomputed.length - 1].date);
    }
  };

  const handleUpdateProfile = async (nextProfile: BevelUserProfile) => {
    const recomputed = recomputeAllDays(state.days, nextProfile);
    await persistState({
      ...state,
      profile: nextProfile,
      days: recomputed,
      updatedAt: new Date().toISOString(),
    });
  };

  const handleClearAllBiometricData = async () => {
    restorePureGarminWellnessSnapshot();
    const empty = createEmptyBevelState();
    empty.profile = state.profile;
    await persistState(empty);
    setWorkoutBridgeCount(0);
    setSelectedDate(todayIso);
    onWellnessUpdated?.();
  };

  const getTargetDateForQuickLog = (): string => activeDay?.date || todayIso;

  const ensureAndMutateDay = async (
    date: string,
    mutator: (day: DailyMetrics) => DailyMetrics,
  ) => {
    const existingIdx = sortedDays.findIndex((d) => d.date === date);
    const baseDay = existingIdx >= 0 ? sortedDays[existingIdx] : makeEmptyDay(date, state.profile);
    const updatedDay = mutator(baseDay);
    updatedDay.intraday = buildIntradayCurve(
      updatedDay.vitals.rhrBpm,
      updatedDay.workouts,
      updatedDay.stressAvg || 26,
      updatedDay.date.split('').reduce((acc, ch) => acc + ch.charCodeAt(0), 0),
    );
    const mergedDays =
      existingIdx >= 0
        ? sortedDays.map((d, idx) => (idx === existingIdx ? updatedDay : d))
        : [...sortedDays, updatedDay];
    const recomputed = recomputeAllDays(mergedDays, state.profile);
    await persistState({
      ...state,
      days: recomputed,
      updatedAt: new Date().toISOString(),
    });
    setSelectedDate(date);
  };

  const handleUpdateBiometrics = (hrvMs: number, rhrBpm: number, sleepHours: number) => {
    const targetDate = getTargetDateForQuickLog();
    ensureAndMutateDay(targetDate, (d) => {
      const totalSleepMin = Math.round(sleepHours * 60);
      const deepMin = Math.round(totalSleepMin * 0.22);
      const remMin = Math.round(totalSleepMin * 0.24);
      const coreMin = Math.max(0, totalSleepMin - deepMin - remMin);
      return {
        ...d,
        vitals: {
          ...d.vitals,
          hrvMs,
          rhrBpm,
        },
        sleep: {
          ...d.sleep,
          totalSleepMin,
          timeInBedMin: totalSleepMin + d.sleep.awakeMin,
          deepMin,
          remMin,
          coreMin,
        },
      };
    });
  };

  const handleAddWorkout = (w: Omit<WorkoutLog, 'id' | 'strainContribution' | 'source'>) => {
    const targetDate = getTargetDateForQuickLog();
    ensureAndMutateDay(targetDate, (d) => {
      const strainContribution = estimateWorkoutStrain(
        w.durationMin,
        w.avgHr,
        state.profile.maxHr,
        d.vitals.rhrBpm,
      );
      const newWorkout: WorkoutLog = {
        ...w,
        id: `manual-${Date.now()}`,
        strainContribution,
        source: 'manual',
      };
      return {
        ...d,
        workouts: [...d.workouts, newWorkout],
      };
    });
  };

  const handleAddNap = (n: Omit<NapLog, 'id'>) => {
    const targetDate = getTargetDateForQuickLog();
    ensureAndMutateDay(targetDate, (d) => ({
      ...d,
      naps: [...d.naps, { ...n, id: `nap-${Date.now()}` }],
    }));
  };

  const handleAddCoachMessages = async (msgs: CoachMessage[]) => {
    await persistState({
      ...state,
      coachMessages: [...state.coachMessages, ...msgs].slice(-40),
      updatedAt: new Date().toISOString(),
    });
  };

  const recoveryKind = activeDay ? getRecoveryStatus(activeDay.recoveryScore) : 'optimal';
  const recoveryStatusInfo =
    recoveryKind === 'optimal'
      ? { label: 'Óptima', color: '#10B981' }
      : recoveryKind === 'moderate'
        ? { label: 'Moderada', color: '#F59E0B' }
        : { label: 'Baja', color: '#EF4444' };

  const statusToneBadge = (status: HealthVitalFlag) => {
    if (status === 'normal') return 'text-emerald-500 bg-emerald-500/10 border-emerald-500/20';
    if (status === 'elevated') return 'text-amber-500 bg-amber-500/10 border-amber-500/20';
    return 'text-rose-500 bg-rose-500/10 border-rose-500/20';
  };

  const energyStartPoint = activeDay?.intraday[0]?.energy ?? activeDay?.energyCurrent ?? 70;
  const activeSources = activeDay?.sources ?? [];

  return (
    <div className="space-y-4">
      <input
        ref={quickAppleInputRef}
        type="file"
        accept=".xml,.json,text/xml,application/xml,application/json"
        className="hidden"
        onChange={handleQuickAppleUpload}
      />

      {/* Sub-vista: Entrenador */}
      {activeSection === 'coach' && (
        <BevelIntelligenceView
          today={latestDay}
          yesterday={latestPrev}
          days={sortedDays}
          baseline={baseline}
          profile={state.profile}
          messages={state.coachMessages}
          aiCapabilities={aiCapabilities}
          onAddMessages={handleAddCoachMessages}
          onOpenSources={() => onChangeSection('sources')}
        />
      )}

      {/* Sub-vista: Fuentes y Datos */}
      {activeSection === 'sources' && (
        <BevelSourcesPanel
          currentUser={currentUser}
          accountStatus={accountStatus}
          onOpenAuth={onOpenAuth}
          onOpenGarminAuth={onOpenGarminAuth}
          onOpenAppleHealthGuide={onOpenAppleHealthGuide}
          onSyncGarminUnified={handleSyncGarminUnified}
          isSyncingGarmin={isSyncingGarmin}
          garminSyncNotice={garminSyncNotice}
          days={sortedDays}
          profile={state.profile}
          sourcesMeta={state.sourcesMeta}
          cloudSynced={cloudSynced}
          tableMissing={tableMissing}
          workoutBridgeCount={workoutBridgeCount}
          onUpdateProfile={handleUpdateProfile}
          onApplyImportedDays={handleApplyImportedDays}
          onResyncWorkouts={handleResyncWorkouts}
          onWellnessUpdated={onWellnessUpdated}
          onClearAllBiometricData={handleClearAllBiometricData}
        />
      )}

      {/* Sub-vista: Resumen Biométrico integrado */}
      {activeSection === 'overview' && (
        <>
          {/* Cabecera compacta unificada de Recuperación, Sueño y Carga */}
          <div className="saas-card p-4 sm:p-5 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="text-base sm:text-lg font-bold tracking-tight text-foreground">
                    Recuperación, Sueño y Carga
                  </h2>
                  <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-500 border border-emerald-500/20 inline-flex items-center gap-1">
                    <ShieldCheck className="w-3 h-3" />
                    {currentUser ? (cloudSynced ? 'RLS Cloud' : 'Usuario Local') : 'Local'}
                  </span>
                  {activeSources.includes('garmin') && (
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-sky-500/10 text-sky-600 dark:text-sky-400 border border-sky-500/20 inline-flex items-center gap-1">
                      <Watch className="w-3 h-3" />
                      Garmin
                    </span>
                  )}
                  {activeSources.includes('apple_health') && (
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20 inline-flex items-center gap-1">
                      <Apple className="w-3 h-3" />
                      Apple Health
                    </span>
                  )}
                  {workoutBridgeCount > 0 && (
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-500 border border-amber-500/20 inline-flex items-center gap-1 tabular-nums">
                      <Dumbbell className="w-3 h-3" />
                      {workoutBridgeCount} sesiones IronSync
                    </span>
                  )}
                </div>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Lectura unificada desde tu Garmin Connect, Apple Health y entrenamientos de fuerza.
                </p>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  disabled={isSyncingGarmin}
                  onClick={
                    accountStatus?.authenticated ? handleSyncGarminUnified : onOpenGarminAuth
                  }
                  className="saas-btn bg-blue-600 hover:bg-blue-700 text-white px-3 py-2 rounded-xl text-xs font-semibold min-h-[42px] flex items-center gap-1.5 disabled:opacity-60"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isSyncingGarmin ? 'animate-spin' : ''}`} />
                  {accountStatus?.authenticated ? 'Sincronizar Garmin' : 'Conectar Garmin'}
                </button>
                <button
                  type="button"
                  disabled={quickAppleBusy}
                  onClick={() => quickAppleInputRef.current?.click()}
                  className="saas-btn bg-muted/60 hover:bg-muted border border-border px-3 py-2 rounded-xl text-xs font-semibold min-h-[42px] flex items-center gap-1.5 disabled:opacity-60"
                >
                  <Apple className="w-3.5 h-3.5 text-rose-500" />
                  {quickAppleBusy ? 'Importando...' : 'Apple Health'}
                </button>
                <button
                  type="button"
                  onClick={() => setQuickLogOpen(true)}
                  className="saas-btn bg-primary text-primary-foreground px-3 py-2 rounded-xl text-xs font-semibold min-h-[42px] flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Registrar
                </button>
              </div>
            </div>

            {garminSyncNotice && (
              <div
                className={`rounded-lg px-3 py-2 text-xs border ${
                  garminSyncNotice.ok
                    ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20'
                    : 'bg-destructive/10 text-destructive border-destructive/20'
                }`}
              >
                {garminSyncNotice.text}
              </div>
            )}

            {quickAppleNotice && (
              <div
                className={`rounded-lg px-3 py-2 text-xs border ${
                  quickAppleNotice.ok
                    ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20'
                    : 'bg-destructive/10 text-destructive border-destructive/20'
                }`}
              >
                {quickAppleNotice.text}
              </div>
            )}
          </div>

          {isLoading ? (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              {[0, 1, 2].map((idx) => (
                <div key={idx} className="saas-card p-6 h-48 animate-pulse bg-muted/40" />
              ))}
            </div>
          ) : !activeDay ? (
            <div className="saas-card p-6 sm:p-8 text-center space-y-4">
              <div className="w-12 h-12 rounded-2xl bg-primary/10 border border-primary/20 flex items-center justify-center mx-auto">
                <HeartPulse className="w-6 h-6 text-primary" />
              </div>
              <div className="space-y-1.5 max-w-md mx-auto">
                <h3 className="text-base font-semibold text-foreground">
                  Tu resumen biométrico está listo
                </h3>
                <p className="text-xs text-muted-foreground">
                  Sincroniza tu cuenta de Garmin Connect, importa tus datos de sueño y recuperación de Apple Health (<code className="font-mono">export.xml</code> / <code className="font-mono">.json</code>) o registra métricas manualmente.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => onChangeSection('sources')}
                  className="saas-btn bg-primary text-primary-foreground px-4 py-2.5 text-xs font-semibold min-h-[42px] flex items-center gap-1.5"
                >
                  <Watch className="w-4 h-4" />
                  Configurar Garmin / Apple Health
                </button>
                <button
                  type="button"
                  onClick={() => setQuickLogOpen(true)}
                  className="saas-btn bg-muted/60 hover:bg-muted border border-border px-4 py-2.5 text-xs font-semibold min-h-[42px] flex items-center gap-1.5"
                >
                  <Plus className="w-4 h-4" />
                  Registrar métricas hoy
                </button>
                <button
                  type="button"
                  onClick={handleResyncWorkouts}
                  className="saas-btn bg-amber-500/10 hover:bg-amber-500/20 text-amber-600 dark:text-amber-400 border border-amber-500/30 px-4 py-2.5 text-xs font-semibold min-h-[42px] flex items-center gap-1.5"
                >
                  <RefreshCw className="w-4 h-4" />
                  Sincronizar workout_logs
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Selector rápido de días recientes */}
              {recentPills.length > 0 && (
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
                  {recentPills.map((d) => {
                    const selected = d.date === activeDay.date;
                    return (
                      <button
                        key={d.date}
                        type="button"
                        onClick={() => setSelectedDate(d.date)}
                        className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap border transition-all tabular-nums ${
                          selected
                            ? 'bg-foreground text-background border-foreground shadow-xs'
                            : 'bg-card text-muted-foreground border-border/70 hover:text-foreground'
                        }`}
                      >
                        {fmtDayLabel(d.date, todayIso)}
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Banner Entrenador */}
              {briefing && (
                <button
                  type="button"
                  onClick={() => onChangeSection('coach')}
                  className="w-full text-left saas-card p-4 hover:border-primary/40 transition-all flex items-start justify-between gap-3 group"
                >
                  <div className="flex items-start gap-3">
                    <div className="w-9 h-9 rounded-xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center shrink-0">
                      <Sparkles className="w-4 h-4 text-amber-500" />
                    </div>
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-semibold text-foreground">
                          {briefing.headline}
                        </span>
                        <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-muted text-muted-foreground border border-border/70">
                          Entrenador
                        </span>
                      </div>
                      <p className="text-xs text-muted-foreground leading-relaxed">
                        {briefing.summary}
                      </p>
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-muted-foreground group-hover:translate-x-0.5 transition-transform shrink-0 mt-1" />
                </button>
              )}

              {/* Tríada Principal: Strain, Recovery, Sleep */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <button
                  type="button"
                  onClick={() => setDetailMetric('strain')}
                  className="saas-card p-4 sm:p-5 flex flex-col items-center text-center hover:border-amber-500/40 transition-all group"
                >
                  <div className="w-full flex items-center justify-between text-xs mb-1">
                    <span className="font-semibold text-foreground inline-flex items-center gap-1.5">
                      <Flame className="w-3.5 h-3.5 text-amber-500" />
                      Strain
                    </span>
                    <span className="text-[11px] text-muted-foreground tabular-nums">
                      Meta {activeDay.targetStrainMin}–{activeDay.targetStrainMax}%
                    </span>
                  </div>
                  <ArcGauge
                    value={activeDay.strainScore}
                    label="Carga diaria"
                    color="#F59E0B"
                    targetMin={activeDay.targetStrainMin}
                    targetMax={activeDay.targetStrainMax}
                  />
                  <span className="text-[11px] text-muted-foreground mt-1 group-hover:text-foreground transition-colors">
                    {activeDay.workouts.length} {activeDay.workouts.length === 1 ? 'entreno' : 'entrenos'} &middot; Ver detalle
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setDetailMetric('recovery')}
                  className="saas-card p-4 sm:p-5 flex flex-col items-center text-center hover:border-emerald-500/40 transition-all group"
                >
                  <div className="w-full flex items-center justify-between text-xs mb-1">
                    <span className="font-semibold text-foreground inline-flex items-center gap-1.5">
                      <HeartPulse className="w-3.5 h-3.5" style={{ color: recoveryStatusInfo.color }} />
                      Recovery
                    </span>
                    <span className="text-[11px] text-muted-foreground tabular-nums">
                      HRV {Math.round(activeDay.vitals.hrvMs)} ms
                    </span>
                  </div>
                  <ArcGauge
                    value={activeDay.recoveryScore}
                    label={recoveryStatusInfo.label}
                    color={recoveryStatusInfo.color}
                  />
                  <span className="text-[11px] text-muted-foreground mt-1 group-hover:text-foreground transition-colors tabular-nums">
                    RHR {Math.round(activeDay.vitals.rhrBpm)} bpm &middot; Ver detalle
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setDetailMetric('sleep')}
                  className="saas-card p-4 sm:p-5 flex flex-col items-center text-center hover:border-violet-500/40 transition-all group"
                >
                  <div className="w-full flex items-center justify-between text-xs mb-1">
                    <span className="font-semibold text-foreground inline-flex items-center gap-1.5">
                      <Moon className="w-3.5 h-3.5 text-violet-500" />
                      Sleep
                    </span>
                    <span className="text-[11px] text-muted-foreground tabular-nums">
                      {fmtHM(activeDay.sleep.totalSleepMin)}
                    </span>
                  </div>
                  <ArcGauge
                    value={activeDay.sleepScore}
                    label="Calidad"
                    color="#8B5CF6"
                  />
                  <span className="text-[11px] text-muted-foreground mt-1 group-hover:text-foreground transition-colors tabular-nums">
                    Eficiencia {Math.round(activeDay.sleep.efficiencyPct)}% &middot; {activeDay.sleep.bedTime} → {activeDay.sleep.wakeTime}
                  </span>
                </button>
              </div>

              {/* Energy Bank + Stress Intradía */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="saas-card p-4 sm:p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <BatteryCharging className="w-4 h-4 text-sky-500" />
                      <div>
                        <h3 className="text-sm font-semibold text-foreground">Energy Bank</h3>
                        <p className="text-[11px] text-muted-foreground">Balance energético intradía</p>
                      </div>
                    </div>
                    <div className="text-right tabular-nums">
                      <span className="text-lg font-bold text-foreground">
                        {Math.round(activeDay.energyCurrent)}%
                      </span>
                      <p className="text-[11px] text-muted-foreground">
                        Inicio {Math.round(energyStartPoint)}% &middot; Pico {Math.round(activeDay.energyPeak)}%
                      </p>
                    </div>
                  </div>
                  <EnergyBankChart points={activeDay.intraday} />
                </div>

                <div className="saas-card p-4 sm:p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Zap className="w-4 h-4 text-amber-500" />
                      <div>
                        <h3 className="text-sm font-semibold text-foreground">Stress</h3>
                        <p className="text-[11px] text-muted-foreground">Carga autonómica durante el día</p>
                      </div>
                    </div>
                    <div className="text-right tabular-nums">
                      <span className="text-lg font-bold text-foreground">
                        {Math.round(activeDay.stressAvg)}
                      </span>
                      <p className="text-[11px] text-muted-foreground">Media / 100</p>
                    </div>
                  </div>
                  <StressChart points={activeDay.intraday} />
                </div>
              </div>

              {/* Health Monitor (5 biomarcadores vs baseline personal) */}
              <div className="saas-card p-4 sm:p-5 space-y-3">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div className="flex items-center gap-2">
                    <Activity className="w-4 h-4 text-emerald-500" />
                    <div>
                      <h3 className="text-sm font-semibold text-foreground">Health Monitor</h3>
                      <p className="text-[11px] text-muted-foreground">
                        Comparativa nocturna frente a tu baseline personal ({sortedDays.length} días)
                      </p>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
                  {healthItems.map((item) => (
                    <div
                      key={item.key}
                      className="rounded-xl border border-border/70 bg-muted/25 p-3 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[11px] font-medium text-muted-foreground truncate">
                          {item.label}
                        </span>
                        <span
                          className={`text-[10px] font-semibold px-1.5 py-0.5 rounded border ${statusToneBadge(item.status)}`}
                        >
                          {item.status === 'normal' ? 'OK' : item.status === 'elevated' ? 'Alto' : 'Bajo'}
                        </span>
                      </div>
                      <div className="text-lg font-bold text-foreground tabular-nums">
                        {item.valueFormatted}
                        <span className="text-xs font-normal text-muted-foreground ml-1">
                          {item.unit}
                        </span>
                      </div>
                      <div className="text-[11px] text-muted-foreground tabular-nums">
                        {item.deltaFormatted} &middot; Base {item.baselineFormatted}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Actividades & Siestas del día */}
              <div className="saas-card p-4 sm:p-5 space-y-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2">
                    <Dumbbell className="w-4 h-4 text-amber-500" />
                    <h3 className="text-sm font-semibold text-foreground">
                      Actividades que alimentan el Strain
                    </h3>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleResyncWorkouts}
                      className="saas-btn bg-muted/50 hover:bg-muted border border-border px-2.5 py-1.5 text-xs font-medium min-h-[38px] flex items-center gap-1.5"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Sync workout_logs
                    </button>
                    <button
                      type="button"
                      onClick={() => setQuickLogOpen(true)}
                      className="saas-btn bg-primary text-primary-foreground px-3 py-1.5 text-xs font-semibold min-h-[38px] flex items-center gap-1"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Añadir
                    </button>
                  </div>
                </div>

                {activeDay.workouts.length === 0 && activeDay.naps.length === 0 ? (
                  <p className="text-xs text-muted-foreground py-3">
                    No hay entrenamientos ni siestas registradas este día. Puedes registrar una actividad manual o completar un entreno en IronSync.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    {activeDay.workouts.map((w) => {
                      const badge = SOURCE_BADGE[w.source];
                      return (
                        <div
                          key={w.id}
                          className="rounded-xl border border-border/70 bg-muted/20 p-3 flex items-center justify-between gap-3"
                        >
                          <div className="min-w-0 space-y-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-xs font-semibold text-foreground truncate">
                                {w.title}
                              </span>
                              <span
                                className={`text-[10px] font-semibold px-1.5 py-0.5 rounded border ${badge.cls}`}
                              >
                                {badge.label}
                              </span>
                            </div>
                            <p className="text-[11px] text-muted-foreground tabular-nums">
                              {w.startTime} &middot; {w.durationMin} min &middot; {Math.round(w.avgHr)} bpm &middot; {w.calories} kcal
                            </p>
                          </div>
                          <div className="text-right shrink-0 tabular-nums">
                            <span className="text-sm font-bold text-amber-500">
                              +{Math.round(w.strainContribution)}
                            </span>
                            <p className="text-[10px] text-muted-foreground">Strain</p>
                          </div>
                        </div>
                      );
                    })}

                    {activeDay.naps.map((nap) => (
                      <div
                        key={nap.id}
                        className="rounded-xl border border-border/70 bg-violet-500/5 p-3 flex items-center justify-between gap-3"
                      >
                        <div className="flex items-center gap-2.5">
                          <Clock className="w-4 h-4 text-violet-500 shrink-0" />
                          <div>
                            <p className="text-xs font-semibold text-foreground">
                              Siesta ({nap.quality === 'restorative' ? 'Reparadora' : 'Ligera'})
                            </p>
                            <p className="text-[11px] text-muted-foreground tabular-nums">
                              {nap.startTime} &middot; {nap.durationMin} min
                            </p>
                          </div>
                        </div>
                        <span className="text-xs font-semibold text-violet-500">+Sleep</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </>
      )}

      {/* Modales biométricos */}
      {activeDay && (
        <MetricDetailModal
          metric={detailMetric}
          day={activeDay}
          days={sortedDays}
          baseline={baseline}
          profile={state.profile}
          onClose={() => setDetailMetric(null)}
        />
      )}

      <QuickLogModal
        open={quickLogOpen}
        onClose={() => setQuickLogOpen(false)}
        onAddWorkout={handleAddWorkout}
        onAddNap={handleAddNap}
        onUpdateBiometrics={handleUpdateBiometrics}
        currentHrv={activeDay?.vitals.hrvMs ?? 60}
        currentRhr={activeDay?.vitals.rhrBpm ?? 54}
        currentSleepHours={(activeDay?.sleep.totalSleepMin ?? 450) / 60}
      />
    </div>
  );
};
