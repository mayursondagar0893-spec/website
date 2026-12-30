/**
 * Tests for compliance-data.js — shared calendar-year 2027 due-date rows
 * (used by Compliance_Calendar_2027.html and the homepage "Due next" card).
 */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { COMPLIANCE_DATA, AGM_RULES, COMPLIANCE_DEC_2026, upcomingDeadlines, isoDate, daysUntil } = require('../compliance-data.js');

const CATEGORIES = ['GST', 'TDS/TCS', 'PF/ESIC', 'Income Tax', 'Company Law', 'Other'];

describe('COMPLIANCE_DATA — shape', () => {
  it('has the 143 rows for 2027', () => {
    expect(COMPLIANCE_DATA.length).toBe(143);
  });

  it('has unique ids', () => {
    const ids = COMPLIANCE_DATA.map(r => r.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('every row has a real ISO date, name, period and known category', () => {
    COMPLIANCE_DATA.forEach(r => {
      expect(r.d).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(Number.isNaN(Date.parse(r.d + 'T00:00:00Z'))).toBe(false);
      expect(new Date(r.d + 'T00:00:00Z').toISOString().slice(0, 10)).toBe(r.d);
      expect(r.n.trim().length).toBeGreaterThan(0);
      expect(typeof r.p).toBe('string');
      expect(CATEGORIES).toContain(r.c);
    });
  });

  it('every date falls in calendar year 2027', () => {
    COMPLIANCE_DATA.forEach(r => {
      expect(r.d >= '2027-01-01' && r.d <= '2027-12-31').toBe(true);
    });
  });
});

describe('upcomingDeadlines', () => {
  it('returns the next rows on/after today, soonest first', () => {
    const rows = upcomingDeadlines(COMPLIANCE_DATA, '2027-11-06', 3);
    expect(rows.map(r => r.d)).toEqual(['2027-11-07', '2027-11-10', '2027-11-11']);
    expect(rows[0].n).toBe('TDS/TCS Payment');
  });

  it('includes a deadline that falls on today', () => {
    expect(upcomingDeadlines(COMPLIANCE_DATA, '2027-11-07', 1)[0].d).toBe('2027-11-07');
  });

  it('accepts a Date and uses local calendar date', () => {
    const rows = upcomingDeadlines(COMPLIANCE_DATA, new Date(2027, 10, 6, 23, 59), 1);
    expect(rows[0].d).toBe('2027-11-07');
  });

  it('breaks same-day ties by id', () => {
    const rows = upcomingDeadlines(COMPLIANCE_DATA, '2027-11-13', 2);
    expect(rows.every(r => r.d === '2027-11-13')).toBe(true);
    expect(rows[0].id).toBeLessThan(rows[1].id);
  });

  it('has no guessed ROC dates — AGM-based forms live in AGM_RULES', () => {
    // Only exception: AOC-4 for FY 2025-26, a fixed date given by MCA General Circular 07/2026
    const fixed = COMPLIANCE_DATA.filter(r => /^(AGM|ADT-1|AOC-4)/.test(r.n));
    expect(fixed.map(r => [r.d, r.n, r.p])).toEqual([
      ['2027-01-31', 'AOC-4 – Financial Statements', 'FY 2025-26 (last date without additional fee)'],
    ]);
    expect(COMPLIANCE_DEC_2026.some(r => /^AOC-4/.test(r.n))).toBe(false);
    expect(AGM_RULES.map(r => r.days)).toEqual([0, 15, 30, 60]);
  });

  it('shows the remaining December 2026 rows first on the homepage card', () => {
    const rows = upcomingDeadlines(COMPLIANCE_DEC_2026.concat(COMPLIANCE_DATA), '2026-12-31', 3);
    expect(rows.map(r => r.d)).toEqual(['2026-12-31', '2026-12-31', '2027-01-07']);
  });

  it('returns [] after the last 2027 date', () => {
    expect(upcomingDeadlines(COMPLIANCE_DATA, '2028-01-01', 3)).toEqual([]);
  });

  it('does not reorder the shared data array', () => {
    const before = COMPLIANCE_DATA.map(r => r.id).join();
    upcomingDeadlines(COMPLIANCE_DATA, '2027-06-01', 5);
    expect(COMPLIANCE_DATA.map(r => r.id).join()).toBe(before);
  });
});

describe('isoDate / daysUntil', () => {
  it('formats a local date as YYYY-MM-DD', () => {
    expect(isoDate(new Date(2026, 0, 5))).toBe('2026-01-05');
  });

  it('counts whole days, 0 for today', () => {
    expect(daysUntil('2026-11-06', '2026-11-06')).toBe(0);
    expect(daysUntil('2026-11-07', '2026-11-06')).toBe(1);
    expect(daysUntil('2027-03-31', '2026-11-06')).toBe(145);
  });
});
