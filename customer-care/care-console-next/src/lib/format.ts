// Formatting. One locale (en-US), so that a human and a test read the same text in classic and next.
const num = new Intl.NumberFormat('en-US');
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const dateTime = new Intl.DateTimeFormat('en-US', { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const dateUtc = new Intl.DateTimeFormat('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' });

const isNum = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

export const fmtNum = (n: unknown) => (isNum(n) ? num.format(n) : '—');
export const fmtUsd = (n: unknown) => (isNum(n) ? usd.format(n) : '—');
export const fmtPct = (n: unknown) => (isNum(n) ? `${n} %` : '—');
export const fmtMi = (n: unknown) => (isNum(n) ? `${num.format(n)} mi` : '—');

export function fmtDateTime(iso?: string | null): string {
  if (!iso) return '—';
  const x = new Date(iso);
  return Number.isNaN(x.getTime()) ? String(iso) : dateTime.format(x);
}

/** A calendar date "YYYY-MM-DD" without a time zone shift, or the local date of a timestamp. */
export function fmtDate(value?: string | null): string {
  if (!value) return '—';
  if (value.length > 10) {
    const t = new Date(value);
    if (!Number.isNaN(t.getTime())) return new Intl.DateTimeFormat('en-US', { year: 'numeric', month: 'short', day: 'numeric' }).format(t);
  }
  const x = new Date(`${value.slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(x.getTime()) ? value : dateUtc.format(x);
}

/** "YYYY-MM-DD" of today + n days, local time. */
export function dateInDays(n: number, now = new Date()): string {
  const x = new Date(now);
  x.setDate(x.getDate() + n);
  const p = (v: number) => String(v).padStart(2, '0');
  return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}`;
}

/** Words for a code: IN_PROGRESS → "In progress". */
export const words = (code?: string | null) => (code ? code.charAt(0) + code.slice(1).toLowerCase().replace(/_/g, ' ') : '—');

export type Tone = 'good' | 'caution' | 'danger' | 'info' | 'plain';

const TONES: Record<string, Tone> = {
  QUEUED: 'plain',
  SENDING: 'info',
  PENDING: 'info',
  SUCCEEDED: 'good',
  FAILED: 'danger',
  REQUESTED: 'info',
  CONFIRMED: 'good',
  DECLINED: 'danger',
  NEW: 'info',
  OPEN: 'info',
  IN_PROGRESS: 'caution',
  CLOSED: 'plain',
  RESOLVED: 'good',
  INFO: 'info',
  WARN: 'caution',
  CRITICAL: 'danger',
  ONLINE: 'good',
  OFFLINE: 'danger',
  OK: 'good',
};

export const toneOf = (code?: string | null): Tone => (code && TONES[code]) || 'plain';

export const initials = (name = '') =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join('');
