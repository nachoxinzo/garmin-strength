'use client';

let cachedSilenceUrl: string | null = null;
let sharedSilentAudio: HTMLAudioElement | null = null;

function formatMmSs(totalSeconds: number): string {
  const safe = Math.max(0, Math.ceil(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/**
 * Genera un pequeño WAV PCM de 1 segundo en silencio absoluto para activar Media Session
 * sin emitir ruido ni descargar archivos externos.
 */
function getSilentWavBlobUrl(): string | null {
  if (typeof window === 'undefined' || typeof Blob === 'undefined') return null;
  if (cachedSilenceUrl) return cachedSilenceUrl;

  const sampleRate = 8000;
  const numSamples = sampleRate; // 1 segundo
  const dataSize = numSamples * 2; // 16-bit mono
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeString(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(36, 'data');
  view.setUint32(40, dataSize, true);

  const blob = new Blob([buffer], { type: 'audio/wav' });
  cachedSilenceUrl = URL.createObjectURL(blob);
  return cachedSilenceUrl;
}

function applyMediaMetadata(
  exerciseName: string,
  remainingSeconds: number,
  totalSeconds: number
): void {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;

  try {
    const safeTotal = Math.max(1, Math.round(totalSeconds));
    const safeRemaining = Math.max(0, Math.min(safeTotal, Math.ceil(remainingSeconds)));
    const elapsed = Math.max(0, Math.min(safeTotal, safeTotal - safeRemaining));

    if (typeof MediaMetadata !== 'undefined') {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: `Descanso · ${formatMmSs(safeRemaining)}`,
        artist: exerciseName || 'Entrenamiento en curso',
        album: 'IronSync · Entreno en Vivo',
        artwork: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
        ],
      });
    }

    navigator.mediaSession.playbackState = 'playing';

    if (typeof navigator.mediaSession.setPositionState === 'function') {
      navigator.mediaSession.setPositionState({
        duration: safeTotal,
        playbackRate: 1,
        position: elapsed,
      });
    }
  } catch {
    // Ignorar errores de navegadores con soporte parcial de MediaSession
  }
}

export function startLockScreenMediaSession(
  exerciseName: string,
  remainingSeconds: number,
  totalSeconds: number,
  onSkipRest: () => void
): void {
  if (typeof window === 'undefined') return;

  try {
    const url = getSilentWavBlobUrl();
    if (url) {
      if (!sharedSilentAudio) {
        const audio = new Audio(url);
        audio.loop = true;
        audio.setAttribute('playsinline', 'true');
        audio.volume = 0.001;
        sharedSilentAudio = audio;
      }
      void sharedSilentAudio.play().catch(() => {
        // Silenciar errores si el navegador restringe autoplay
      });
    }
  } catch {
    // ignore
  }

  applyMediaMetadata(exerciseName, remainingSeconds, totalSeconds);

  if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
    try {
      navigator.mediaSession.setActionHandler('nexttrack', () => {
        onSkipRest();
      });
      navigator.mediaSession.setActionHandler('stop', () => {
        onSkipRest();
      });
    } catch {
      // ignore unsupported action handlers
    }
  }
}

export function updateLockScreenMediaSession(
  exerciseName: string,
  remainingSeconds: number,
  totalSeconds: number
): void {
  applyMediaMetadata(exerciseName, remainingSeconds, totalSeconds);
}

export function stopLockScreenMediaSession(): void {
  if (sharedSilentAudio) {
    try {
      sharedSilentAudio.pause();
      sharedSilentAudio.currentTime = 0;
    } catch {
      // ignore
    }
  }

  if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
    try {
      navigator.mediaSession.playbackState = 'none';
      navigator.mediaSession.setActionHandler('nexttrack', null);
      navigator.mediaSession.setActionHandler('stop', null);
    } catch {
      // ignore
    }
  }
}

export function getNotificationPermissionState(): NotificationPermission | 'unsupported' {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') {
    return 'unsupported';
  }
  return Notification.permission;
}

export async function requestRestNotificationPermission(): Promise<
  NotificationPermission | 'unsupported'
> {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') {
    return 'unsupported';
  }
  if (Notification.permission === 'granted' || Notification.permission === 'denied') {
    return Notification.permission;
  }
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export async function showOrUpdateRestNotification(params: {
  exerciseName: string;
  remainingSeconds: number;
  totalSeconds: number;
  finished?: boolean;
}): Promise<void> {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') return;
  if (Notification.permission !== 'granted') return;

  const { exerciseName, remainingSeconds, finished } = params;
  const title = finished
    ? 'IronSync: Descanso completado'
    : `Descanso · ${formatMmSs(remainingSeconds)}`;
  const body = finished
    ? `Listo para volver con ${exerciseName}.`
    : `${exerciseName} · Siguiente serie en marcha`;

  const swOptions = {
    body,
    tag: 'ironsync-rest-timer',
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    renotify: Boolean(finished),
    silent: !finished,
    data: { url: '/' },
  } as NotificationOptions;

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.ready;
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(title, swOptions);
        return;
      }
    }
  } catch {
    // Fallback abajo si SW falla
  }

  if (finished || document.hidden) {
    try {
      new Notification(title, {
        body,
        tag: 'ironsync-rest-timer',
        icon: '/icon-192.png',
      });
    } catch {
      // ignore
    }
  }
}

export async function clearRestNotifications(): Promise<void> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  try {
    const reg = await navigator.serviceWorker.ready;
    if (reg && typeof reg.getNotifications === 'function') {
      const list = await reg.getNotifications({ tag: 'ironsync-rest-timer' });
      list.forEach((n) => n.close());
    }
  } catch {
    // ignore
  }
}
