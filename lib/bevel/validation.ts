import type { BevelUserProfile, DailyMetrics } from './types';

const POISON_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function sanitizeText(value: unknown, maxLen = 120, allowNewlines = false): string {
  const str = String(value ?? '');
  // eslint-disable-next-line no-control-regex
  const pattern = allowNewlines ? /[\u0000-\u0009\u000B-\u001F\u007F]/g : /[\u0000-\u001F\u007F]/g;
  return str.replace(pattern, '').trim().slice(0, maxLen);
}

export function clampNum(value: unknown, min: number, max: number, fallback: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

export function safeJsonParse<T>(raw: string): T {
  return JSON.parse(raw, (key, value) => {
    if (POISON_KEYS.has(key)) return undefined;
    return value;
  }) as T;
}

export function validateProfile(raw: unknown, fallback: BevelUserProfile): BevelUserProfile {
  if (!raw || typeof raw !== 'object') return fallback;
  const obj = raw as Record<string, unknown>;
  return {
    name: sanitizeText(obj.name ?? fallback.name, 48) || fallback.name,
    age: Math.round(clampNum(obj.age, 12, 110, fallback.age)),
    maxHr: Math.round(clampNum(obj.maxHr, 130, 225, fallback.maxHr)),
    sleepGoalMin: Math.round(clampNum(obj.sleepGoalMin, 240, 720, fallback.sleepGoalMin)),
  };
}

export function validateDays(raw: unknown): DailyMetrics[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const valid = raw.filter(
    (d): d is DailyMetrics =>
      Boolean(d) &&
      typeof d === 'object' &&
      typeof (d as DailyMetrics).date === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test((d as DailyMetrics).date) &&
      Boolean((d as DailyMetrics).vitals) &&
      Boolean((d as DailyMetrics).sleep) &&
      Array.isArray((d as DailyMetrics).intraday) &&
      !(
        Array.isArray((d as DailyMetrics).sources) &&
        (d as unknown as { sources: string[] }).sources.includes('demo')
      )
  );
  return valid.length > 0 ? valid.slice(-365) : null;
}
