// Formatting for the Care Console. One locale (en-US) so that tests read the same text everywhere.

const num = new Intl.NumberFormat('en-US');
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const dt = new Intl.DateTimeFormat('en-US', { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const d = new Intl.DateTimeFormat('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' });

export const fmtNum = (n) => (typeof n === 'number' ? num.format(n) : '—');
export const fmtUsd = (n) => (typeof n === 'number' ? usd.format(n) : '—');
export const fmtPct = (n) => (typeof n === 'number' ? `${n} %` : '—');
export const fmtMi = (n) => (typeof n === 'number' ? `${num.format(n)} mi` : '—');

export function fmtDateTime(iso) {
  if (!iso) return '—';
  const x = new Date(iso);
  return Number.isNaN(x.getTime()) ? String(iso) : dt.format(x);
}

/** A calendar date "YYYY-MM-DD" (no time zone shift). */
export function fmtDate(isoDate) {
  if (!isoDate) return '—';
  if (String(isoDate).length > 10) {
    // A timestamp: show the local calendar date.
    const t = new Date(isoDate);
    if (!Number.isNaN(t.getTime())) return new Intl.DateTimeFormat('en-US', { year: 'numeric', month: 'short', day: 'numeric' }).format(t);
  }
  const x = new Date(`${String(isoDate).slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(x.getTime()) ? String(isoDate) : d.format(x);
}

/** "YYYY-MM-DD" of today + n days, local time. */
export function dateInDays(n) {
  const x = new Date();
  x.setDate(x.getDate() + n);
  const p = (v) => String(v).padStart(2, '0');
  return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}`;
}

export const TONE = {
  // command and request states
  QUEUED: 'neutral',
  PENDING: 'info',
  SUCCEEDED: 'ok',
  FAILED: 'bad',
  REQUESTED: 'info',
  CONFIRMED: 'ok',
  DECLINED: 'bad',
  // CRM case states
  NEW: 'info',
  OPEN: 'info',
  IN_PROGRESS: 'warn',
  CLOSED: 'neutral',
  RESOLVED: 'ok',
  // alert severities
  INFO: 'info',
  WARN: 'warn',
  CRITICAL: 'bad',
  // connectivity
  ONLINE: 'ok',
  OFFLINE: 'bad',
};

export const tone = (value) => TONE[value] || 'neutral';

/** Words for a code, for example IN_PROGRESS → "In progress". */
export const words = (code) => (code ? String(code).charAt(0) + String(code).slice(1).toLowerCase().replace(/_/g, ' ') : '—');
