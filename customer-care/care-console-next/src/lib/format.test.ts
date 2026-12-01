import { describe, expect, it } from 'vitest';
import { lockWord } from '../pages/customer/LiveStatus';
import { dateInDays, fmtMi, fmtPct, fmtUsd, words } from './format';

describe('format', () => {
  it('uses the same words and units as classic', () => {
    expect(words('IN_PROGRESS')).toBe('In progress');
    expect(fmtPct(80)).toBe('80 %');
    expect(fmtMi(18452)).toBe('18,452 mi');
    expect(fmtUsd(1250)).toBe('$1,250');
    expect(fmtPct(undefined)).toBe('—');
  });

  it('names the lock state Locked, Unlocked or Unknown', () => {
    expect(lockWord({ locked: true })).toBe('Locked');
    expect(lockWord({ locked: false })).toBe('Unlocked');
    expect(lockWord({ error: 'Vehicle status unavailable (timeout)' })).toBe('Unknown');
    expect(lockWord(null)).toBe('Unknown');
  });

  it('dateInDays gives a local calendar date', () => {
    expect(dateInDays(7, new Date(2026, 10, 28))).toBe('2026-12-05');
  });
});
