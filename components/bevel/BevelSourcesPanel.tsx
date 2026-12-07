'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  Apple,
  BookOpen,
  Check,
  CheckCircle2,
  Cloud,
  Copy,
  Database,
  Dumbbell,
  FileSpreadsheet,
  HeartPulse,
  KeyRound,
  Link2,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Unlink,
  Upload,
  UploadCloud,
  UserCheck,
  Watch,
} from 'lucide-react';
import {
  BevelSourcesMeta,
  BevelUserProfile,
  DailyMetrics,
} from '@/lib/bevel/types';
import { importAppleHealthFile } from '@/lib/bevel/apple-health-parser';
import { importGarminExportFile } from '@/lib/bevel/garmin-parser';
import { mergeAppleHealthIntoWellnessSnapshot } from '@/lib/bevel/unified-wellness-bridge';
import { loadGarminWellnessSnapshot } from '@/lib/garmin-wellness-client';
import { parseCsvToDbLogs, supabase } from '@/lib/supabase';
import type { GoogleHealthWorkoutInput } from '@/lib/google-health-client';
import {
  buildGoogleHealthFingerprint,
  getSyncedGoogleHealthMap,
  syncWorkoutsToGoogleHealthClient,
} from '@/lib/google-health-sync';
import type { GarminAccountStatus } from '@/lib/types';
import type { UserProfile } from '@/lib/social-service';

interface BevelSourcesPanelProps {
  currentUser: UserProfile | null;
  accountStatus: GarminAccountStatus | null;
  onOpenAuth: () => void;
  onOpenGarminAuth: () => void;
  onOpenAppleHealthGuide?: () => void;
  onSyncGarminUnified: () => Promise<void>;
  isSyncingGarmin: boolean;
  garminSyncNotice: { ok: boolean; text: string } | null;
  days: DailyMetrics[];
  profile: BevelUserProfile;
  sourcesMeta: BevelSourcesMeta;
  cloudSynced: boolean;
  tableMissing: boolean;
  workoutBridgeCount: number;
  onUpdateProfile: (profile: BevelUserProfile) => void;
  onApplyImportedDays: (
    nextDays: DailyMetrics[],
    metaPatch: Partial<BevelSourcesMeta>,
  ) => void;
  onResyncWorkouts: () => Promise<number>;
  onWellnessUpdated?: () => void;
  onClearAllBiometricData: () => void;
}

export function BevelSourcesPanel({
  currentUser,
  accountStatus,
  onOpenAuth,
  onOpenGarminAuth,
  onOpenAppleHealthGuide,
  onSyncGarminUnified,
  isSyncingGarmin,
  garminSyncNotice,
  days,
  profile,
  sourcesMeta,
  cloudSynced,
  tableMissing,
  workoutBridgeCount,
  onUpdateProfile,
  onApplyImportedDays,
  onResyncWorkouts,
  onWellnessUpdated,
  onClearAllBiometricData,
}: BevelSourcesPanelProps) {
  const appleInputRef = useRef<HTMLInputElement | null>(null);
  const garminFileInputRef = useRef<HTMLInputElement | null>(null);

  const [appleBusy, setAppleBusy] = useState(false);
  const [appleMessage, setAppleMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const [webhookStatus, setWebhookStatus] = useState<{
    configured: boolean;
    lastSyncAt: string | null;
    tableMissing: boolean;
  }>({ configured: false, lastSyncAt: null, tableMissing: false });
  const [webhookBusy, setWebhookBusy] = useState(false);
  const [generatedToken, setGeneratedToken] = useState<string | null>(null);
  const [webhookNotice, setWebhookNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [copiedField, setCopiedField] = useState<'url' | 'auth' | null>(null);

  const [garminFileBusy, setGarminFileBusy] = useState(false);
  const [garminFileMessage, setGarminFileMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const [bridgeBusy, setBridgeBusy] = useState(false);
  const [bridgeMessage, setBridgeMessage] = useState<string | null>(null);

  const [ghStatus, setGhStatus] = useState<{
    loading: boolean;
    configured: boolean;
    connected: boolean;
    autoSync: boolean;
    connectedAt: string | null;
    lastSyncAt: string | null;
    syncedCount: number;
  }>({
    loading: true,
    configured: true,
    connected: false,
    autoSync: true,
    connectedAt: null,
    lastSyncAt: null,
    syncedCount: 0,
  });
  const [ghBusy, setGhBusy] = useState(false);
  const [ghNotice, setGhNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const [maxHrDraft, setMaxHrDraft] = useState(String(profile.maxHr));
  const [sleepGoalDraft, setSleepGoalDraft] = useState(
    String(Math.round((profile.sleepGoalMin / 60) * 10) / 10),
  );
  const [profileSavedToast, setProfileSavedToast] = useState(false);

  const getAuthHeaders = async (): Promise<Record<string, string>> => {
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
    return headers;
  };

  useEffect(() => {
    let active = true;
    if (!currentUser) {
      setWebhookStatus({ configured: false, lastSyncAt: null, tableMissing: false });
      setGeneratedToken(null);
      return;
    }

    (async () => {
      try {
        const headers = await getAuthHeaders();
        const res = await fetch('/api/apple-health/token', { headers });
        if (!active || !res.ok) return;
        const json = await res.json();
        setWebhookStatus({
          configured: Boolean(json.configured),
          lastSyncAt: json.lastSyncAt || null,
          tableMissing: Boolean(json.tableMissing),
        });
      } catch {
        // ignore network hiccup
      }
    })();

    return () => {
      active = false;
    };
  }, [currentUser?.id]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch('/api/google-health/status');
        if (!active || !res.ok) {
          if (active) setGhStatus((prev) => ({ ...prev, loading: false }));
          return;
        }
        const json = await res.json();
        if (!active) return;
        setGhStatus({
          loading: false,
          configured: Boolean(json.configured),
          connected: Boolean(json.connected),
          autoSync: json.autoSync !== false,
          connectedAt: json.connectedAt || null,
          lastSyncAt: json.lastSyncAt || null,
          syncedCount: Number(json.syncedCount || 0),
        });
      } catch {
        if (active) setGhStatus((prev) => ({ ...prev, loading: false }));
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const handleToggleGoogleHealthAutoSync = async (nextAutoSync: boolean) => {
    setGhBusy(true);
    setGhNotice(null);
    try {
      const res = await fetch('/api/google-health/status', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ autoSync: nextAutoSync }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'No se pudo actualizar la configuración de envío automático.');
      }
      setGhStatus((prev) => ({ ...prev, autoSync: nextAutoSync }));
      setGhNotice({
        ok: true,
        text: nextAutoSync
          ? 'Envío automático activado al finalizar cada entreno en vivo.'
          : 'Envío automático pausado. Podrás enviar sesiones manualmente.',
      });
    } catch (err) {
      setGhNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Error guardando preferencia de Google Health.',
      });
    } finally {
      setGhBusy(false);
    }
  };

  const handleDisconnectGoogleHealth = async () => {
    setGhBusy(true);
    setGhNotice(null);
    try {
      const res = await fetch('/api/google-health/status', { method: 'DELETE' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'No se pudo desconectar Google Health.');
      }
      setGhStatus((prev) => ({
        ...prev,
        connected: false,
        connectedAt: null,
        lastSyncAt: null,
        syncedCount: 0,
      }));
      setGhNotice({ ok: true, text: 'Cuenta de Google Health desconectada.' });
    } catch (err) {
      setGhNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Error desconectando Google Health.',
      });
    } finally {
      setGhBusy(false);
    }
  };

  const handlePushRecentToGoogleHealth = async () => {
    setGhBusy(true);
    setGhNotice(null);
    try {
      const cutoffMs = Date.now() - 14 * 24 * 60 * 60 * 1000;
      const cutoffIso = new Date(cutoffMs).toISOString().slice(0, 10);
      const syncedMap = getSyncedGoogleHealthMap();
      const candidates: Array<GoogleHealthWorkoutInput & { fingerprint?: string }> = [];
      const seenFp = new Set<string>();

      for (const day of days) {
        if (day.date < cutoffIso) continue;
        for (const w of day.workouts) {
          if (w.source !== 'ironsync' && w.source !== 'manual') continue;
          const durationMin = Math.max(10, Math.round(w.durationMin || 45));
          const fp = buildGoogleHealthFingerprint(day.date, w.title, durationMin);
          if (syncedMap[fp] || seenFp.has(fp)) continue;
          seenFp.add(fp);

          const startTimeStr = /^\d{2}:\d{2}$/.test(w.startTime || '') ? w.startTime : '18:00';
          const parsedStart = new Date(`${day.date}T${startTimeStr}:00`);
          const startDate = Number.isFinite(parsedStart.getTime())
            ? parsedStart
            : new Date(`${day.date}T18:00:00Z`);
          const endDate = new Date(startDate.getTime() + durationMin * 60_000);

          candidates.push({
            title: w.title || 'Entrenamiento de fuerza',
            startTimeIso: startDate.toISOString(),
            endTimeIso: endDate.toISOString(),
            utcOffsetSeconds: -startDate.getTimezoneOffset() * 60,
            durationSeconds: durationMin * 60,
            caloriesKcal: w.calories > 0 ? Math.round(w.calories) : undefined,
            avgHr: w.avgHr >= 40 && w.avgHr <= 220 ? Math.round(w.avgHr) : undefined,
            workoutType: w.type || 'strength',
            fingerprint: fp,
          });
        }
      }

      if (candidates.length === 0 && typeof window !== 'undefined') {
        const rawCsv = localStorage.getItem('hevy_raw_csv_cache') || '';
        const csvLogs = rawCsv ? parseCsvToDbLogs(rawCsv) : [];
        const grouped = new Map<
          string,
          { date: string; title: string; performedAt: string; sets: number; volumeKg: number }
        >();

        for (const row of csvLogs) {
          const date = String(row.performed_at || '').slice(0, 10);
          if (!date || date < cutoffIso) continue;
          const title = (row.workout_title || 'Entrenamiento de fuerza').trim();
          const key = `${date}|${title.toLowerCase()}`;
          const prev = grouped.get(key) || {
            date,
            title,
            performedAt: String(row.performed_at),
            sets: 0,
            volumeKg: 0,
          };
          prev.sets += 1;
          prev.volumeKg += (Number(row.weight_kg) || 0) * (Number(row.reps) || 0);
          grouped.set(key, prev);
        }

        for (const item of grouped.values()) {
          const durationMin = Math.max(20, Math.min(90, item.sets * 3));
          const fp = buildGoogleHealthFingerprint(item.date, item.title, durationMin);
          if (syncedMap[fp] || seenFp.has(fp)) continue;
          seenFp.add(fp);

          const parsedEnd = new Date(item.performedAt);
          const endDate = Number.isFinite(parsedEnd.getTime())
            ? parsedEnd
            : new Date(`${item.date}T19:00:00Z`);
          const startDate = new Date(endDate.getTime() - durationMin * 60_000);

          candidates.push({
            title: item.title,
            startTimeIso: startDate.toISOString(),
            endTimeIso: endDate.toISOString(),
            utcOffsetSeconds: -endDate.getTimezoneOffset() * 60,
            durationSeconds: durationMin * 60,
            volumeKg: Math.round(item.volumeKg),
            workoutType: 'strength',
            fingerprint: fp,
          });
        }
      }

      const batch = candidates.slice(0, 15);
      if (batch.length === 0) {
        setGhNotice({
          ok: true,
          text: 'No hay sesiones recientes pendientes de enviar en los últimos 14 días.',
        });
        return;
      }

      const result = await syncWorkoutsToGoogleHealthClient(batch, { auto: false });
      if (result.reconnectRequired) {
        setGhStatus((prev) => ({ ...prev, connected: false }));
      }
      if (result.syncedCount > 0) {
        setGhStatus((prev) => ({
          ...prev,
          lastSyncAt: new Date().toISOString(),
          syncedCount: prev.syncedCount + result.syncedCount,
        }));
      }

      if (result.syncedCount > 0 && result.failedCount === 0) {
        setGhNotice({
          ok: true,
          text: `${result.syncedCount} ${result.syncedCount === 1 ? 'sesión enviada' : 'sesiones enviadas'} correctamente a Google Health.`,
        });
      } else if (result.syncedCount > 0) {
        setGhNotice({
          ok: true,
          text: `${result.syncedCount} enviadas y ${result.failedCount} con error (${result.error || 'revisa tu conexión'}).`,
        });
      } else {
        setGhNotice({
          ok: false,
          text: result.error || 'No se pudieron enviar las sesiones a Google Health.',
        });
      }
    } finally {
      setGhBusy(false);
    }
  };

  const handleGenerateWebhook = async () => {
    setWebhookBusy(true);
    setWebhookNotice(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/apple-health/token', {
        method: 'POST',
        headers,
        body: JSON.stringify({ action: 'generate' }),
      });
      const json = await res.json();
      if (json.tableMissing) {
        setWebhookStatus((prev) => ({ ...prev, tableMissing: true }));
        setWebhookNotice({
          ok: false,
          text: json.error || 'Ejecuta primero supabase_bevel_schema.sql en Supabase SQL Editor.',
        });
        return;
      }
      if (!res.ok || !json.ok || !json.token) {
        throw new Error(json.error || 'No se pudo generar el token automático.');
      }
      setGeneratedToken(json.token);
      setWebhookStatus((prev) => ({ ...prev, configured: true, tableMissing: false }));
      setWebhookNotice({
        ok: true,
        text: 'Enlace y token generados. Cópialos ahora en tu Atajo de iPhone o Health Auto Export.',
      });
    } catch (err) {
      setWebhookNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Error generando el token automático.',
      });
    } finally {
      setWebhookBusy(false);
    }
  };

  const handleRevokeWebhook = async () => {
    setWebhookBusy(true);
    setWebhookNotice(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/apple-health/token', {
        method: 'POST',
        headers,
        body: JSON.stringify({ action: 'revoke' }),
      });
      const json = await res.json();
      if (!res.ok || json.ok === false) {
        throw new Error(json.error || 'No se pudo revocar el enlace.');
      }
      setGeneratedToken(null);
      setWebhookStatus({ configured: false, lastSyncAt: null, tableMissing: false });
      setWebhookNotice({ ok: true, text: 'Enlace automático revocado.' });
    } catch (err) {
      setWebhookNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Error revocando token.',
      });
    } finally {
      setWebhookBusy(false);
    }
  };

  const handleCopyText = async (value: string, which: 'url' | 'auth') => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(which);
      setTimeout(() => setCopiedField(null), 1800);
    } catch {
      // fallback silently
    }
  };

  const handleAppleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setAppleBusy(true);
    setAppleMessage(null);
    try {
      const result = await importAppleHealthFile(file, days, profile);
      onApplyImportedDays(result.days, {
        appleHealthLastImport: new Date().toISOString(),
        appleHealthDaysCount: result.daysImported,
      });

      // Propagar sueño, HRV, recuperación y actividades de Apple Health a toda la app
      const existingSnap = loadGarminWellnessSnapshot();
      mergeAppleHealthIntoWellnessSnapshot(existingSnap, result.days);
      onWellnessUpdated?.();

      setAppleMessage({
        ok: true,
        text: `Apple Health sincronizado en toda la app: ${result.daysImported} días (${result.hrvRecords} reg. HRV, ${result.sleepNights} noches, ${result.workoutsImported} entrenos).`,
      });
    } catch (err) {
      setAppleMessage({
        ok: false,
        text: err instanceof Error ? err.message : 'Error al procesar archivo de Apple Health',
      });
    } finally {
      setAppleBusy(false);
      e.target.value = '';
    }
  };

  const handleGarminFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setGarminFileBusy(true);
    setGarminFileMessage(null);
    try {
      const result = await importGarminExportFile(file, days, profile);
      onApplyImportedDays(result.days, {
        garminLastSync: new Date().toISOString(),
        garminDaysCount: result.daysImported,
      });
      setGarminFileMessage({
        ok: true,
        text: `Archivo Garmin procesado: ${result.daysImported} días y ${result.workoutsImported} actividades.`,
      });
    } catch (err) {
      setGarminFileMessage({
        ok: false,
        text: err instanceof Error ? err.message : 'Error al leer archivo Garmin CSV/JSON',
      });
    } finally {
      setGarminFileBusy(false);
      e.target.value = '';
    }
  };

  const handleBridgeResync = async () => {
    setBridgeBusy(true);
    setBridgeMessage(null);
    try {
      const count = await onResyncWorkouts();
      setBridgeMessage(
        count > 0
          ? `${count} sesiones de fuerza de IronSync sincronizadas con Strain.`
          : 'No se encontraron nuevas sesiones en workout_logs para fusionar.',
      );
    } finally {
      setBridgeBusy(false);
    }
  };

  const handleSaveProfile = (e: React.FormEvent) => {
    e.preventDefault();
    const nextMaxHr = Math.max(120, Math.min(220, Number(maxHrDraft) || profile.maxHr));
    const nextGoalHours = Math.max(4, Math.min(12, Number(sleepGoalDraft) || 8));
    onUpdateProfile({
      ...profile,
      maxHr: Math.round(nextMaxHr),
      sleepGoalMin: Math.round(nextGoalHours * 60),
    });
    setProfileSavedToast(true);
    setTimeout(() => setProfileSavedToast(false), 2200);
  };

  const isGarminConnected = Boolean(accountStatus?.authenticated);

  return (
    <div className="space-y-4">
      {/* Estado Multi-usuario & Supabase RLS */}
      <div className="saas-card p-4 sm:p-5 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5 text-emerald-500" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-sm font-semibold text-foreground">
                  Aislamiento Multi-usuario (Supabase Auth + RLS)
                </h3>
                <span
                  className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${
                    currentUser
                      ? 'bg-emerald-500/10 text-emerald-500 border-emerald-500/20'
                      : 'bg-amber-500/10 text-amber-500 border-amber-500/20'
                  }`}
                >
                  {currentUser ? 'Sesión Autenticada' : 'Modo Local'}
                </span>
              </div>
              <p className="text-xs text-muted-foreground mt-0.5">
                {currentUser
                  ? `Tus métricas biométricas se guardan aisladas para ${currentUser.display_name || currentUser.username || currentUser.id.slice(0, 8)} mediante políticas RLS por usuario.`
                  : 'Inicia sesión con Supabase Auth para sincronizar tus datos biométricos entre dispositivos con aislamiento por usuario.'}
              </p>
            </div>
          </div>

          {!currentUser ? (
            <button
              type="button"
              onClick={onOpenAuth}
              className="saas-btn bg-primary text-primary-foreground px-3.5 py-2 text-xs font-semibold flex items-center gap-1.5 min-h-[42px] shrink-0"
            >
              <UserCheck className="w-4 h-4" /> Iniciar Sesión
            </button>
          ) : (
            <div className="flex items-center gap-1.5 text-xs text-emerald-500 font-medium shrink-0">
              <Cloud className="w-4 h-4" />
              <span>{cloudSynced ? 'Cloud RLS activo' : 'Solo caché local'}</span>
            </div>
          )}
        </div>

        {tableMissing && (
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300 flex items-start gap-2">
            <Database className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              La tabla aditiva <code className="font-mono font-semibold">public.bevel_user_state</code> aún no está aplicada en tu proyecto Supabase. Tus datos siguen guardados por usuario en almacenamiento local sin tocar ninguna tabla de producción.
            </span>
          </div>
        )}
      </div>

      {/* Grid de Fuentes Unificadas: Garmin Connect + Apple Health */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Garmin Connect único de la app */}
        <div className="saas-card p-4 sm:p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-sky-500/10 border border-sky-500/20 flex items-center justify-center">
                <Watch className="w-4.5 h-4.5 text-sky-500" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-foreground">Garmin Connect</h3>
                <p className="text-[11px] text-muted-foreground">
                  Usa tu misma conexión de Garmin para HRV, sueño, Body Battery, FC reposo y actividades
                </p>
              </div>
            </div>
            <span
              className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border shrink-0 ${
                isGarminConnected
                  ? 'bg-emerald-500/10 text-emerald-500 border-emerald-500/20'
                  : 'bg-muted text-muted-foreground border-border'
              }`}
            >
              {isGarminConnected
                ? accountStatus?.displayName || 'Conectado'
                : 'Sin vincular'}
            </span>
          </div>

          <div className="rounded-xl border border-border/70 bg-muted/25 p-3.5 space-y-3">
            <p className="text-xs text-muted-foreground leading-relaxed">
              {isGarminConnected
                ? 'Tu sesión única de Garmin Connect está activa. Al sincronizar se actualizan a la vez el resumen biométrico, los entrenamientos multideporte y tu historial semanal.'
                : 'Conecta tu cuenta de Garmin Connect una sola vez arriba o aquí para alimentar automáticamente sueño, HRV, recuperación y actividades en toda la app.'}
            </p>

            <div className="flex flex-wrap gap-2">
              {isGarminConnected ? (
                <>
                  <button
                    type="button"
                    disabled={isSyncingGarmin}
                    onClick={onSyncGarminUnified}
                    className="saas-btn bg-primary text-primary-foreground px-3.5 py-2 text-xs font-semibold min-h-[42px] flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isSyncingGarmin ? 'animate-spin' : ''}`} />
                    {isSyncingGarmin ? 'Sincronizando Garmin...' : 'Sincronizar Garmin'}
                  </button>
                  <button
                    type="button"
                    onClick={onOpenGarminAuth}
                    className="saas-btn bg-muted/60 hover:bg-muted border border-border px-3 py-2 text-xs font-medium min-h-[42px]"
                  >
                    Gestionar cuenta
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={onOpenGarminAuth}
                  className="saas-btn bg-primary text-primary-foreground px-4 py-2 text-xs font-semibold min-h-[42px] flex items-center gap-1.5"
                >
                  <Watch className="w-3.5 h-3.5" />
                  Conectar Garmin Connect
                </button>
              )}
            </div>
          </div>

          {sourcesMeta.garminLastSync && (
            <p className="text-[11px] text-muted-foreground">
              Última sincronización: {new Date(sourcesMeta.garminLastSync).toLocaleString('es-ES')}
              {sourcesMeta.garminDaysCount > 0 ? ` (${sourcesMeta.garminDaysCount} días)` : ''}
            </p>
          )}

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

          {/* Importación opcional Garmin CSV / JSON */}
          <div className="pt-3 border-t border-border/70 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <p className="text-xs font-medium text-foreground">Importar archivo Garmin (.csv / .json)</p>
              <p className="text-[11px] text-muted-foreground">Opcional si exportas manualmente desde Garmin Connect</p>
            </div>
            <input
              ref={garminFileInputRef}
              type="file"
              accept=".csv,.json,text/csv,application/json"
              className="hidden"
              onChange={handleGarminFileChange}
            />
            <button
              type="button"
              disabled={garminFileBusy}
              onClick={() => garminFileInputRef.current?.click()}
              className="saas-btn bg-muted/50 hover:bg-muted border border-border px-3 py-2 text-xs font-medium min-h-[42px] flex items-center gap-1.5 shrink-0"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              {garminFileBusy ? 'Procesando...' : 'Subir CSV / JSON'}
            </button>
          </div>
          {garminFileMessage && (
            <p className={`text-xs ${garminFileMessage.ok ? 'text-emerald-500' : 'text-destructive'}`}>
              {garminFileMessage.text}
            </p>
          )}
        </div>

        {/* Apple Health Import unificado para sueño y recuperación */}
        <div className="saas-card p-4 sm:p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-rose-500/10 border border-rose-500/20 flex items-center justify-center">
                <Apple className="w-4.5 h-4.5 text-rose-500" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-foreground">
                  Apple Health (Sueño y Recuperación)
                </h3>
                <p className="text-[11px] text-muted-foreground">
                  Soporta <code className="font-mono">export.xml</code> nativo de iOS y Health Auto Export (.json)
                </p>
              </div>
            </div>
            {sourcesMeta.appleHealthLastImport && (
              <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-500 border border-emerald-500/20">
                Sincronizado
              </span>
            )}
          </div>

          {/* Sincronización Automática desde iPhone (Webhook) */}
          <div className="rounded-xl border border-border/70 bg-muted/25 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-1.5">
                <Link2 className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                <span className="text-xs font-semibold text-foreground">
                  Sincronización Automática desde iPhone (Webhook)
                </span>
              </div>
              <span
                className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${
                  webhookStatus.configured
                    ? 'bg-emerald-500/10 text-emerald-500 border-emerald-500/20'
                    : 'bg-muted text-muted-foreground border-border'
                }`}
              >
                {webhookStatus.configured ? 'Webhook activo' : 'Sin configurar'}
              </span>
            </div>

            <p className="text-[11px] text-muted-foreground leading-relaxed">
              Conecta la app gratuita <strong>Atajos (Shortcuts)</strong> de iPhone o{' '}
              <strong>Health Auto Export</strong> para que cada mañana suba sueño, HRV y FC reposo automáticamente sin exportar archivos.
            </p>

            {!currentUser ? (
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                <button
                  type="button"
                  onClick={onOpenAuth}
                  className="saas-btn bg-primary text-primary-foreground px-3 py-2 text-xs font-semibold min-h-[42px] inline-flex items-center gap-1.5"
                >
                  <UserCheck className="w-3.5 h-3.5" />
                  Iniciar Sesión para generar enlace
                </button>
                {onOpenAppleHealthGuide && (
                  <button
                    type="button"
                    onClick={onOpenAppleHealthGuide}
                    className="saas-btn bg-card hover:bg-muted border border-border px-3 py-2 text-xs font-medium min-h-[42px] inline-flex items-center gap-1.5"
                  >
                    <BookOpen className="w-3.5 h-3.5 text-blue-600" />
                    Cómo configurarlo en iPhone (Guía)
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={webhookBusy}
                    onClick={handleGenerateWebhook}
                    className="saas-btn bg-foreground text-background px-3 py-2 text-xs font-semibold min-h-[42px] inline-flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <KeyRound className="w-3.5 h-3.5" />
                    {webhookStatus.configured ? 'Regenerar token' : 'Generar enlace automático'}
                  </button>

                  {webhookStatus.configured && (
                    <button
                      type="button"
                      disabled={webhookBusy}
                      onClick={handleRevokeWebhook}
                      className="saas-btn bg-muted/60 hover:bg-destructive/15 text-muted-foreground hover:text-destructive border border-border px-3 py-2 text-xs font-medium min-h-[42px]"
                    >
                      Revocar
                    </button>
                  )}

                  {onOpenAppleHealthGuide && (
                    <button
                      type="button"
                      onClick={onOpenAppleHealthGuide}
                      className="saas-btn bg-card hover:bg-muted border border-border px-3 py-2 text-xs font-medium min-h-[42px] inline-flex items-center gap-1.5"
                    >
                      <BookOpen className="w-3.5 h-3.5 text-blue-600" />
                      Cómo configurarlo en iPhone (Guía)
                    </button>
                  )}
                </div>

                {webhookStatus.lastSyncAt && (
                  <p className="text-[11px] text-muted-foreground">
                    Último envío automático: {new Date(webhookStatus.lastSyncAt).toLocaleString('es-ES')}
                  </p>
                )}

                {generatedToken && (
                  <div className="rounded-lg border border-border bg-card p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                        1. URL del Webhook (POST)
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          handleCopyText(
                            `${typeof window !== 'undefined' ? window.location.origin : ''}/api/apple-health/webhook`,
                            'url',
                          )
                        }
                        className="text-[11px] font-semibold text-blue-600 inline-flex items-center gap-1"
                      >
                        {copiedField === 'url' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                        {copiedField === 'url' ? 'Copiado' : 'Copiar URL'}
                      </button>
                    </div>
                    <code className="block text-[11px] font-mono text-foreground break-all bg-muted/50 px-2 py-1.5 rounded">
                      {`${typeof window !== 'undefined' ? window.location.origin : ''}/api/apple-health/webhook`}
                    </code>

                    <div className="flex items-center justify-between gap-2 pt-1">
                      <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                        2. Cabecera Authorization
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopyText(`Bearer ${generatedToken}`, 'auth')}
                        className="text-[11px] font-semibold text-blue-600 inline-flex items-center gap-1"
                      >
                        {copiedField === 'auth' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                        {copiedField === 'auth' ? 'Copiado' : 'Copiar Bearer'}
                      </button>
                    </div>
                    <code className="block text-[11px] font-mono text-foreground break-all bg-muted/50 px-2 py-1.5 rounded">
                      {`Bearer ${generatedToken}`}
                    </code>
                  </div>
                )}

                {webhookStatus.tableMissing && !webhookNotice && (
                  <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-700 dark:text-amber-300">
                    Para activar el webhook automático en producción, ejecuta{' '}
                    <code className="font-mono font-semibold">supabase_bevel_schema.sql</code> en el SQL Editor de Supabase.
                  </div>
                )}

                {webhookNotice && (
                  <div
                    className={`rounded-lg px-3 py-2 text-xs border ${
                      webhookNotice.ok
                        ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20'
                        : 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/25'
                    }`}
                  >
                    {webhookNotice.text}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-dashed border-border bg-muted/25 p-4 text-center space-y-2.5">
            <Upload className="w-6 h-6 text-muted-foreground mx-auto" />
            <div className="space-y-1">
              <p className="text-xs font-medium text-foreground">
                Importa tus datos de sueño y recuperación de Apple Salud
              </p>
              <p className="text-[11px] text-muted-foreground max-w-sm mx-auto">
                En iPhone: <strong>Salud → Tu perfil → Exportar todos los datos</strong> (<code className="font-mono">export.xml</code>) o exporta en <code className="font-mono">.json</code> desde Health Auto Export. Alimenta Sueño, HRV, FC reposo, SpO2, Recuperación, Strain y Entrenador en toda la app.
              </p>
            </div>
            <input
              ref={appleInputRef}
              type="file"
              accept=".xml,.json,text/xml,application/xml,application/json"
              className="hidden"
              onChange={handleAppleFileChange}
            />
            <button
              type="button"
              disabled={appleBusy}
              onClick={() => appleInputRef.current?.click()}
              className="saas-btn bg-primary text-primary-foreground px-4 py-2 text-xs font-semibold min-h-[42px] inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <Upload className="w-3.5 h-3.5" />
              {appleBusy ? 'Analizando XML/JSON...' : 'Importar Apple Health (.xml / .json)'}
            </button>
          </div>

          {sourcesMeta.appleHealthLastImport && (
            <p className="text-[11px] text-muted-foreground">
              Última importación: {new Date(sourcesMeta.appleHealthLastImport).toLocaleString('es-ES')}
              {sourcesMeta.appleHealthDaysCount > 0
                ? ` (${sourcesMeta.appleHealthDaysCount} días)`
                : ''}
            </p>
          )}

          {appleMessage && (
            <div
              className={`rounded-lg px-3 py-2 text-xs border ${
                appleMessage.ok
                  ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20'
                  : 'bg-destructive/10 text-destructive border-destructive/20'
              }`}
            >
              {appleMessage.text}
            </div>
          )}
        </div>
      </div>

      {/* Google Health: envío automático de entrenos desde IronSync */}
      <div className="saas-card p-4 sm:p-5 space-y-4">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center shrink-0">
              <HeartPulse className="w-4.5 h-4.5 text-emerald-500" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-foreground">
                Google Health (Envío Automático)
              </h3>
              <p className="text-[11px] text-muted-foreground">
                Envía tus entrenamientos de fuerza automáticamente a Google Health / Health Connect
              </p>
            </div>
          </div>

          <span
            className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border shrink-0 ${
              ghStatus.connected
                ? 'bg-emerald-500/10 text-emerald-500 border-emerald-500/20'
                : ghStatus.configured
                  ? 'bg-muted text-muted-foreground border-border'
                  : 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/25'
            }`}
          >
            {ghStatus.loading
              ? 'Comprobando...'
              : ghStatus.connected
                ? 'Conectado'
                : ghStatus.configured
                  ? 'Sin vincular'
                  : 'Pendiente de claves'}
          </span>
        </div>

        <div className="rounded-xl border border-border/70 bg-muted/25 p-3.5 space-y-3">
          {!ghStatus.connected ? (
            <>
              <p className="text-xs text-muted-foreground leading-relaxed">
                Conecta tu cuenta de Google para que, cada vez que termines un entreno en vivo en IronSync, la sesión (duración, tipo <code className="font-mono">WEIGHTLIFTING</code> y gasto calórico estimado) se registre automáticamente en Google Health.
              </p>

              {!ghStatus.configured && (
                <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-700 dark:text-amber-300 flex items-start gap-2">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>
                    Faltan <code className="font-mono font-semibold">GOOGLE_HEALTH_CLIENT_ID</code> y{' '}
                    <code className="font-mono font-semibold">GOOGLE_HEALTH_CLIENT_SECRET</code> en el entorno de Vercel.
                  </span>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={!ghStatus.configured || ghStatus.loading}
                  onClick={() => {
                    window.location.href = '/api/google-health/auth';
                  }}
                  className="saas-btn bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2 text-xs font-semibold min-h-[42px] inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  <HeartPulse className="w-3.5 h-3.5" />
                  Conectar Google Health
                </button>
              </div>
            </>
          ) : (
            <div className="space-y-3">
              <label className="min-h-[42px] flex items-center gap-2.5 cursor-pointer select-none rounded-lg border border-border/70 bg-card px-3 py-2">
                <input
                  type="checkbox"
                  checked={ghStatus.autoSync}
                  disabled={ghBusy}
                  onChange={(e) => handleToggleGoogleHealthAutoSync(e.target.checked)}
                  className="w-4 h-4 accent-emerald-600 rounded shrink-0"
                />
                <span className="text-xs font-medium text-foreground">
                  Enviar automáticamente al finalizar cada entreno en vivo
                </span>
              </label>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={ghBusy}
                    onClick={handlePushRecentToGoogleHealth}
                    className="saas-btn bg-primary text-primary-foreground px-3.5 py-2 text-xs font-semibold min-h-[42px] inline-flex items-center gap-1.5 disabled:opacity-50"
                  >
                    {ghBusy ? (
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <UploadCloud className="w-3.5 h-3.5" />
                    )}
                    Enviar sesiones recientes
                  </button>

                  <button
                    type="button"
                    disabled={ghBusy}
                    onClick={handleDisconnectGoogleHealth}
                    className="saas-btn bg-muted/60 hover:bg-destructive/15 text-muted-foreground hover:text-destructive border border-border px-3 py-2 text-xs font-medium min-h-[42px] inline-flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <Unlink className="w-3.5 h-3.5" />
                    Desconectar
                  </button>
                </div>

                <div className="text-[11px] text-muted-foreground tabular-nums">
                  <span>{ghStatus.syncedCount} sesiones enviadas</span>
                  {ghStatus.lastSyncAt && (
                    <span>
                      {' '}
                      · Último envío: {new Date(ghStatus.lastSyncAt).toLocaleString('es-ES')}
                    </span>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        {ghNotice && (
          <div
            className={`rounded-lg px-3 py-2 text-xs border flex items-center gap-2 ${
              ghNotice.ok
                ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20'
                : 'bg-destructive/10 text-destructive border-destructive/20'
            }`}
          >
            {ghNotice.ok ? (
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            )}
            <span>{ghNotice.text}</span>
          </div>
        )}
      </div>

      {/* Puente IronSync workout_logs -> Strain + Calibración */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="saas-card p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center">
                <Dumbbell className="w-4.5 h-4.5 text-amber-500" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-foreground">Puente IronSync → Strain</h3>
                <p className="text-[11px] text-muted-foreground">
                  Lectura directa de <code className="font-mono">workout_logs</code> sin alterar producción
                </p>
              </div>
            </div>
            <span className="text-xs font-semibold tabular-nums px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-500 border border-amber-500/20">
              {workoutBridgeCount} sesiones
            </span>
          </div>

          <p className="text-xs text-muted-foreground">
            Cada entreno registrado en IronSync (o en tu historial importado) aporta carga muscular y cardiovascular automáticamente al índice Strain del día, evitando duplicados con sesiones de fuerza ya recibidas desde Garmin o Apple Health.
          </p>

          <div className="flex items-center justify-between gap-2 pt-1">
            <span className="text-[11px] text-muted-foreground">
              {sourcesMeta.ironsyncLastMerge
                ? `Sincronizado: ${new Date(sourcesMeta.ironsyncLastMerge).toLocaleTimeString('es-ES')}`
                : 'Sincronización automática activa'}
            </span>
            <button
              type="button"
              disabled={bridgeBusy}
              onClick={handleBridgeResync}
              className="saas-btn bg-muted/50 hover:bg-muted border border-border px-3 py-2 text-xs font-medium min-h-[42px] flex items-center gap-1.5"
            >
              <Activity className={`w-3.5 h-3.5 ${bridgeBusy ? 'animate-pulse' : ''}`} />
              Recalcular desde workout_logs
            </button>
          </div>
          {bridgeMessage && <p className="text-xs text-emerald-500">{bridgeMessage}</p>}
        </div>

        <div className="saas-card p-4 sm:p-5 space-y-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-violet-500/10 border border-violet-500/20 flex items-center justify-center">
              <SlidersHorizontal className="w-4.5 h-4.5 text-violet-500" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-foreground">Calibración Fisiológica</h3>
              <p className="text-[11px] text-muted-foreground">Ajusta tu FC máxima y objetivo de sueño</p>
            </div>
          </div>

          <form onSubmit={handleSaveProfile} className="grid grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="text-[11px] text-muted-foreground block">FC Máxima (bpm)</span>
              <input
                type="number"
                min={120}
                max={220}
                value={maxHrDraft}
                onChange={(e) => setMaxHrDraft(e.target.value)}
                className="w-full min-h-[42px] px-3 rounded-lg bg-muted/40 border border-border text-base sm:text-xs text-foreground tabular-nums"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-muted-foreground block">Objetivo sueño (h)</span>
              <input
                type="number"
                min={4}
                max={12}
                step={0.5}
                value={sleepGoalDraft}
                onChange={(e) => setSleepGoalDraft(e.target.value)}
                className="w-full min-h-[42px] px-3 rounded-lg bg-muted/40 border border-border text-base sm:text-xs text-foreground tabular-nums"
              />
            </label>

            <div className="col-span-2 flex flex-wrap items-center justify-between gap-2 pt-1">
              <button
                type="submit"
                className="saas-btn bg-primary text-primary-foreground px-3.5 py-2 text-xs font-semibold min-h-[42px] flex items-center gap-1.5"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                {profileSavedToast ? 'Perfil guardado' : 'Aplicar y recalcular'}
              </button>

              {days.length > 0 && (
                <button
                  type="button"
                  onClick={onClearAllBiometricData}
                  className="saas-btn bg-muted/40 hover:bg-destructive/15 text-muted-foreground hover:text-destructive border border-border px-3 py-2 text-xs font-medium min-h-[42px] flex items-center gap-1.5"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Limpiar datos biométricos
                </button>
              )}
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
