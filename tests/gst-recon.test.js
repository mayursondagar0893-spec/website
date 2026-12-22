/** Tests for gst-recon.js — GSTR-2B vs purchase register matching. */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const R = require('../gst-recon.js');
const G1 = '27AAPFU0939F1ZV', G2 = '29AAPFU0939F1ZR';
const doc = (o) => ({ gstin: G1, name: 'A', no: 'INV-1', date: '2026-11-05', kind: 'INV', rcm: false, taxable: 1000, igst: 0, cgst: 90, sgst: 90, cess: 0, ...o });
const one = (g, b, opt) => R.reconcile([doc(g)], [doc(b)], opt);

describe('helpers', () => {
  it('checks the GSTIN check digit', () => { expect(R.validGstin(G1)).toBe(true); expect(R.validGstin('27AAPFU0939F1ZW')).toBe(false); });
  it.each([['05/11/2026', '2026-11-05'], ['5-11-26', '2026-11-05'], ['05-Nov-26', '2026-11-05'], ['2026-11-05', '2026-11-05'], [46331, '2026-11-05'], ['x', '']])('rcDate %s', (a, b) => expect(R.rcDate(a)).toBe(b));
  it.each([['INV/001/26-27', '1'], ['2026-27/0045', '45'], ['ABC-2026-77', '77'], ['12-13', '13'], ['XYZ', '']])('coreInvoice %s', (a, b) => expect(R.coreInvoice(a)).toBe(b));
  it('reads bracketed and Cr amounts as negative', () => { expect(R.rcNum('(1,200.50)')).toBe(-1200.5); expect(R.rcNum('500 Cr')).toBe(-500); });
});

describe('reconcile', () => {
  it('matches the same number despite punctuation and case', () => expect(one({ no: 'INV/01' }, { no: 'inv-01' })[0].status).toBe('matched'));
  it('honours the rupee tolerance', () => {
    expect(one({}, { cgst: 90.4, sgst: 90.4 })[0].status).toBe('matched');
    expect(one({}, { cgst: 95, sgst: 95 })[0].status).toBe('mismatch');
    expect(one({}, { cgst: 95, sgst: 95 }, { tol: 10 })[0].status).toBe('matched');
  });
  it('flags a wrong tax head even when totals agree', () => { const r = one({}, { cgst: 0, sgst: 0, igst: 180 })[0]; expect(r.status).toBe('mismatch'); expect(r.why[0]).toMatch(/heads/); });
  it('spots a double entry', () => expect(one({}, { taxable: 2000, cgst: 180, sgst: 180 })[0].why[0]).toMatch(/double entry/));
  it('never auto-matches a loose number: it goes to review', () => expect(one({ no: 'INV/001/26-27' }, { no: '1' })[0].status).toBe('review'));
  it('does not pair a loose number when amounts differ', () => expect(one({ no: 'INV/001/26-27' }, { no: '1', taxable: 5000 }).map((r) => r.status).sort()).toEqual(['2b', 'books']));
  it('does not pick between two equal candidates', () => {
    const r = R.reconcile([doc({ no: 'A1' }), doc({ no: 'B1' })], [doc({ no: '1' })]);
    expect(r.every((x) => x.status !== 'review')).toBe(true);
  });
  it('sends another GSTIN of the same PAN to review', () => { const r = one({ gstin: G2, no: 'TX100' }, { no: 'TX100' })[0]; expect(r.status).toBe('review'); expect(r.why[0]).toMatch(/Same PAN/); });
  it('never pairs an invoice with a credit note', () => expect(one({ kind: 'CN' }, {})).toHaveLength(2));
  it('compares a purchase-return debit note with the supplier credit note, and a supplier debit note with a purchase', () => {
    const p = R.parseRegister([['g', 'n', 't', 'x'], [G1, 'DN5', 'Debit Note', 100]], 0, { gstin: 0, no: 1, type: 2, taxable: 3 });
    expect(p.docs[0].kind).toBe('CN');
    expect(one({ kind: 'DN' }, {})[0].status).toBe('matched');
  });
  it('uses every document exactly once', () => {
    const g = [doc({ no: '1' }), doc({ no: '2' }), doc({ no: 'X/3/26-27' }), doc({ no: '9', gstin: G2 })], b = [doc({ no: '1' }), doc({ no: '2', cgst: 1 }), doc({ no: '3' }), doc({ no: '44', taxable: 7 })];
    const r = R.reconcile(g, b);
    expect(r.filter((x) => x.g).map((x) => x.g).sort()).toEqual([...g].sort()); expect(new Set(r.filter((x) => x.b).map((x) => x.b)).size).toBe(4);
  });
});

describe('totals and messages', () => {
  it('subtracts credit notes and leaves reverse charge out', () => {
    const t = R.reconTotals(R.reconcile([doc({}), doc({ no: 'C1', kind: 'CN', cgst: 10, sgst: 10 }), doc({ no: 'R1', rcm: true })], []));
    expect(t.twoB).toBe(160); expect(t.rcm).toBe(1);
  });
  it('writes to the supplier only when there is something to ask', () => {
    expect(R.supplierMessage(R.reconSuppliers(one({}, {}))[0])).toBe('');
    expect(R.supplierMessage(R.reconSuppliers(R.reconcile([], [doc({})]))[0], 'November 2026')).toMatch(/INV-1, 05-11-2026/);
  });
});

describe('file reading', () => {
  const title = [['Goods and Services Tax  - GSTR-2B'], [], ['Taxable inward supplies received from registered persons'], []];
  it('reads the two-row portal header and adds up rate-wise rows', () => {
    const b2b = [...title,
      ['GSTIN of supplier', 'Trade/Legal name', 'Invoice Details', '', '', '', 'Place of supply', 'Supply Attract Reverse Charge', 'Taxable Value (₹)', 'Tax Amount', '', '', '', 'GSTR-1/IFF/GSTR-5 Period', 'GSTR-1/IFF/GSTR-5 Filing Date', 'ITC Availability', 'Reason'],
      ['', '', 'Invoice number', 'Invoice type', 'Invoice Date', 'Invoice Value(₹)', '', '', '', 'Integrated Tax(₹)', 'Central Tax(₹)', 'State/UT Tax(₹)', 'Cess(₹)'],
      [G1, 'ABC', 'T-9', 'Regular', '05/11/2026', 2360, 'Maharashtra', 'No', 1000, 0, 90, 90, 0, "Nov'26", '10/12/2026', 'Yes', ''],
      [G1, 'ABC', 'T-9', 'Regular', '05/11/2026', 2360, 'Maharashtra', 'No', 1000, 0, 90, 90, 0, "Nov'26", '10/12/2026', 'Yes', '']];
    const cdnr = [...title,
      ['GSTIN of supplier', 'Trade/Legal name', 'Credit note/Debit note details', '', '', '', '', 'Place of supply', 'Supply Attract Reverse Charge', 'Taxable Value (₹)', 'Tax Amount', '', '', ''],
      ['', '', 'Note number', 'Note type', 'Note Supply type', 'Note date', 'Note Value (₹)', '', '', '', 'Integrated Tax(₹)', 'Central Tax(₹)', 'State/UT Tax(₹)', 'Cess(₹)'],
      [G1, 'ABC', 'CN1', 'Credit Note', 'Regular', '20/11/2026', 118, 'Maharashtra', 'No', 100, 0, 9, 9, 0]];
    const r = R.parse2B({ 'Read me': [['Tax Period', 'November']], B2B: b2b, 'B2B-CDNR': cdnr, ISD: [['x']] });
    expect(r.docs).toHaveLength(2); expect(r.period).toBe('November');
    expect(r.docs[0]).toMatchObject({ no: 'T-9', taxable: 2000, cgst: 180, itc: 'Yes', date: '2026-11-05', lines: 2 });
    expect(r.docs[1]).toMatchObject({ no: 'CN1', kind: 'CN', taxable: 100, date: '2026-11-20' });
  });
  it('finds columns in a Tally-style register, skips totals and reports bad rows', () => {
    const rows = [['ACME LTD'], ['Purchase Register'], ['Date', 'Particulars', 'Supplier Invoice No.', 'GSTIN/UIN', 'Voucher Type', 'Taxable Value', 'CGST', 'SGST', 'IGST'],
      ['05-Nov-26', 'ABC', 'T-9', G1, 'Purchase', '2,000.00', 180, 180, ''], ['06-Nov-26', 'No GST Co', '77', '', 'Purchase', 500, '', '', ''], ['', 'Grand Total', '', '', '', 2500, 180, 180, '']];
    const d = R.detectRegister(rows); expect(d.headerRow).toBe(2);
    expect(d.map).toMatchObject({ date: 0, name: 1, no: 2, gstin: 3, taxable: 5, cgst: 6, sgst: 7, igst: 8 });
    const p = R.parseRegister(rows, d.headerRow, d.map);
    expect(p.docs).toHaveLength(1); expect(p.docs[0]).toMatchObject({ no: 'T-9', taxable: 2000, kind: 'INV' }); expect(p.skipped).toEqual([{ line: 5, why: 'No GSTIN', text: 'No GST Co' }]);
  });
});
