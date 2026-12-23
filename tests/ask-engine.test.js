/** Tests for ask-engine.js — homepage ask box and the New Regime calculation. */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { ask, newRegimeTax, parseAskAmount, parseSections, TDS_CALC, TDS_WORDS } = require('../ask-engine.js');
const { TDS_DATA } = require('../tds-data.js');
const { COMPLIANCE_DATA, COMPLIANCE_DEC_2026 } = require('../compliance-data.js');
const q = (s, today = '2026-12-22') => ask(s, { tds: TDS_DATA, compliance: COMPLIANCE_DEC_2026.concat(COMPLIANCE_DATA), today });
const total = (a) => a.rows.find((r) => r.total).v;

describe('newRegimeTax', () => {
  it.each([
    [400000, false, 0], [1200000, false, 0], [1275000, true, 0],
    [1210000, false, 10400],      // marginal relief: 10,000 + 4% cess
    [1500000, true, 97500], [2000000, false, 208000], [5000000, false, 1123200],
  ])('income %i salaried=%s → %i', (inc, sal, tax) => expect(newRegimeTax(inc, sal).total).toBe(tax));
  it('never lets surcharge exceed the income above the threshold', () => {
    const a = newRegimeTax(5000000, false), b = newRegimeTax(5001000, false);
    expect(b.slab - b.reb + b.sur - (a.slab - a.reb)).toBeLessThanOrEqual(1000);
  });
});

describe('parseAskAmount', () => {
  it.each([
    ['tax on 18 lakh', 1800000], ['18L', 1800000], ['1.5 cr income', 15000000], ['₹50,000 fees', 50000], ['Rs 5000', 5000], ['50k', 50000], ['1275000', 1275000],
    ['194J', null], ['section 156', null], ['FY 2026-27', null], ['code 1027', null], ['GST at 18%', null], ['GSTR-3B', null],
  ])('%s → %s', (s, n) => expect(parseAskAmount(s)).toBe(n));
});

describe('parseSections', () => {
  it.each([
    ['194J', ['194J']], ['tds 194-IA', ['194IA']], ['206C(1G)', ['206C(1G)']], ['section 156', ['156']], ['80C limit', ['80C']],
    ['GSTR 2B', []], ['GSTR-3B', []], ['18 lakh', []], ['tax on 15 lakh', []],
  ])('%s', (s, out) => expect(parseSections(s)).toEqual(out));
});

describe('ask', () => {
  it('shows the working for salary income', () => {
    const a = q('Tax on 18 lakh salary');
    expect(a.kind).toBe('tax'); expect(total(a)).toBe('₹1,50,800');
  });
  it('works out TDS above the limit and nothing within it', () => {
    expect(total(q('TDS on 2 lakh professional fees'))).toBe('₹20,000');
    expect(total(q('TDS on 40000 professional fees'))).toBe('₹0');
    expect(total(q('tds on 60 lakh purchase of goods'))).toBe('₹1,000');
  });
  it('keeps 194-I(a) and 194-IA apart', () => {
    expect(q('194-IA').rows.some((r) => /immovable property/.test(r.v))).toBe(true);
    expect(q('194-I(a)').rows.some((r) => /Rent on machinery/.test(r.v))).toBe(true);
  });
  it('gives both meanings of section 156', () => {
    const a = q('section 156');
    expect(a.rows).toHaveLength(2); expect(a.title).toMatch(/two things/);
  });
  it('finds due dates from the calendar', () => {
    expect(q('GSTR-3B due date').rows[0].v).toBe('20 Jan 2027');
    expect(q('what is due next?').rows[0].w).toBe('in 3 days');
    expect(q('GSTR 9 due date').rows.map((r) => r.v)).toEqual(['31 Dec 2026', '31 Dec 2027']);
    expect(q('GSTR-1 due date').rows[0].v).toBe('11 Jan 2027');
    expect(q('tax audit due date').rows[0].v).toBe('30 Sep 2027');
    expect(q('ADT-1', '2027-02-02').links[0].u).toBe('/Compliance_Calendar_2027.html');
    expect(q('what is due next?').links[0].u).toBe('/Compliance_Calendar_2027.html');
  });
  it('splits GST only at the rate given', () => {
    expect(total(q('GST at 18% on 50,000'))).toBe('₹59,000.00');
    expect(q('gst on 50000').kind).toBe('help');
  });
  it.each(['old regime tax on 15 lakh', 'capital gain tax on 10 lakh', 'company tax on 50 lakh', 'nri tax on 20 lakh',
    'tax on 15 lakh for AY 2025-26', 'tds on professional fees for non-resident', 'TDS on 2 lakh professional fees FY 2025-26', 'hello'])('does not guess: %s', (s) => {
    const a = q(s); expect(['tools', 'none']).toContain(a.kind); expect(a.rows).toHaveLength(0);
  });
  it('returns null for an empty question', () => expect(q('  ')).toBeNull());
});

describe('TDS_CALC stays in step with tds-data.js', () => {
  const row = (c) => TDS_DATA.find((r) => r[0] === c);
  it.each(Object.keys(TDS_CALC))('code %s has a plain rate and the same limit', (c) => {
    const r = row(c); expect(r[5]).toMatch(/^[\d.]+%$/);
    const nums = (r[6].match(/[\d,]{4,}/g) || []).map((n) => +n.replace(/,/g, ''));
    const want = [TDS_CALC[c].single, TDS_CALC[c].year].filter(Boolean);
    expect(nums).toEqual(want);
  });
  it('every keyword points at real rows', () => TDS_WORDS.forEach((w) => w.codes.forEach((c) => expect(row(c)).toBeTruthy())));
});
