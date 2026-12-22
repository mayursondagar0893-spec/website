/* gst-recon.js — GSTR-2B vs purchase register matching, used by GST-2B-RECONCILIATION.html.
 * Works on arrays of rows (SheetJS sheet_to_json with header:1), so it needs no library and runs in tests.
 *   parse2B({sheetName: rows}) → {docs, amended, period, gstin, sheets}
 *   detectRegister(rows) → {headerRow, map};  parseRegister(rows, headerRow, map) → {docs, skipped}
 *   reconcile(twoB, books, {tol}) → [{id, status, b, g, why:[…]}]
 * Rule: only an identical document number is ever "matched". Anything looser is "review" and stays there
 * until a person accepts it. The engine reports differences; it does not decide ITC eligibility.
 * Classic <script> in the browser; require()'d by Vitest.
 */
var RECON_FIELDS = [
  { k: 'gstin',   t: 'Supplier GSTIN',  req: true,  re: [/gstin|gst\s*(no|number|in)|ctin/] },
  { k: 'name',    t: 'Supplier name',   req: false, re: [/(party|supplier|vendor|trade|legal|ledger).*name|^particulars$|^(party|supplier|vendor)$|name of/, /name/] },
  { k: 'no',      t: 'Invoice number',  req: true,  re: [/(supplier|vendor|party).*(inv|bill|doc|ref).*(no|num|#)/, /(inv|bill|note|doc)[a-z]*[\s.]*(no|num|#)/, /(ref|vch|voucher).*(no|num)/] },
  { k: 'date',    t: 'Invoice date',    req: false, re: [/(inv|bill|note|doc)[a-z]*[\s.]*(date|dt)/, /^date$|date/] },
  { k: 'taxable', t: 'Taxable value',   req: true,  re: [/taxable|assessable/, /basic|net amount|purchase value/] },
  { k: 'igst',    t: 'IGST',            req: false, re: [/igst|integrated/] },
  { k: 'cgst',    t: 'CGST',            req: false, re: [/cgst|central/] },
  { k: 'sgst',    t: 'SGST / UTGST',    req: false, re: [/sgst|utgst|state/] },
  { k: 'cess',    t: 'Cess',            req: false, re: [/cess/] },
  { k: 'type',    t: 'Document type',   req: false, re: [/(doc|vch|voucher|note|inv)[a-z]*[\s.]*type|^type$/] },
  { k: 'rcm',     t: 'Reverse charge',  req: false, re: [/reverse|rcm/] }
];

function rcText(v) { return v == null ? '' : String(v).replace(/\s+/g, ' ').trim(); }

function rcNum(v) {
  if (typeof v === 'number') return isFinite(v) ? v : 0;
  var s = rcText(v), neg = /^\(.*\)$|^-|\bcr\.?$/i.test(s), n = parseFloat(s.replace(/[^0-9.]/g, ''));
  return isNaN(n) ? 0 : neg ? -n : n;
}

function rcRound(n) { return Math.round((n + Number.EPSILON) * 100) / 100; }

/* → 'YYYY-MM-DD' or ''. Accepts Excel serials, dd/mm/yyyy, dd-mm-yy, dd-MMM-yy, yyyy-mm-dd (Indian day-first order) */
function rcDate(v) {
  var d, m, p = function (n) { return String(n).padStart(2, '0'); };
  if (v instanceof Date) return isNaN(v) ? '' : v.getFullYear() + '-' + p(v.getMonth() + 1) + '-' + p(v.getDate());
  if (typeof v === 'number' && v > 20000 && v < 80000) { d = new Date(Math.round((Math.floor(v) - 25569) * 864e5)); return d.toISOString().slice(0, 10); }
  var s = rcText(v);
  if ((m = /^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})/.exec(s))) return m[1] + '-' + p(m[2]) + '-' + p(m[3]);
  if ((m = /^(\d{1,2})[-\/. ]([A-Za-z]{3})[a-z]*[-\/. ,]*(\d{2,4})/.exec(s))) {
    var i = 'janfebmaraprmayjunjulaugsepoctnovdec'.indexOf(m[2].toLowerCase());
    return i < 0 || i % 3 ? '' : (m[3].length === 2 ? '20' + m[3] : m[3]) + '-' + p(i / 3 + 1) + '-' + p(m[1]);
  }
  if ((m = /^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{2,4})/.exec(s)) && +m[2] <= 12 && +m[1] <= 31) return (m[3].length === 2 ? '20' + m[3] : m[3]) + '-' + p(m[2]) + '-' + p(m[1]);
  return '';
}

function rcGstin(v) { return rcText(v).toUpperCase().replace(/[^0-9A-Z]/g, ''); }

/* Format + check digit (base-36, factors 1,2 alternating) */
function validGstin(g) {
  if (!/^\d{2}[A-Z0-9]{10}[0-9A-Z][0-9A-Z][0-9A-Z]$/.test(g)) return false;
  var A = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ', sum = 0;
  for (var i = 0; i < 14; i++) { var x = A.indexOf(g[i]) * (i % 2 ? 2 : 1); sum += Math.floor(x / 36) + x % 36; }
  return A[(36 - sum % 36) % 36] === g[14];
}

/* 'inv/001/26-27' → 'INV0012627' : same document typed with different punctuation or case */
function normInvoice(v) { return rcText(v).toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^0+(?=.)/, ''); }

/* The serial part only: financial-year tokens, prefixes and leading zeros removed. 'INV/001/26-27' → '1' */
function coreInvoice(v) {
  var s = rcText(v).toUpperCase().replace(/\b(20)?(\d\d)\s*[-\/]\s*(20)?(\d\d)\b/g, function (t, a, y1, b, y2) { return +y2 === +y1 + 1 && +y1 >= 17 && +y1 <= 40 ? ' ' : t; });
  var g = (s.match(/\d+/g) || []).filter(function (x) { return !/^20(1[7-9]|[234]\d)$/.test(x) || s.match(/\d+/g).length === 1; });
  return g.length ? g[g.length - 1].replace(/^0+(?=\d)/, '') : '';
}

function rcTax(d) { return rcRound(d.igst + d.cgst + d.sgst + d.cess); }

/* One document can span several rows (one per rate): add them up */
function rcMerge(docs) {
  var by = {}, out = [];
  docs.forEach(function (d) {
    var k = d.gstin + '|' + normInvoice(d.no) + '|' + d.kind, e = by[k];
    if (!e) { by[k] = d; d.lines = 1; out.push(d); return; }
    ['taxable', 'igst', 'cgst', 'sgst', 'cess'].forEach(function (f) { e[f] = rcRound(e[f] + d[f]); });
    e.lines++;
  });
  return out;
}

/* ── GSTR-2B Excel from the GST portal ── */
var RC_2B_SHEETS = [
  { re: /^b2b$/i, kind: 'INV' }, { re: /^b2ba$/i, kind: 'INV', am: true },
  { re: /^(b2b[-\s]*)?cdnr$/i, kind: 'NOTE' }, { re: /^(b2b[-\s]*)?cdnra$/i, kind: 'NOTE', am: true }
];

/* Portal sheets have a two-row header under a title block: join the two rows into one label per column */
function rc2BHeader(rows) {
  for (var i = 0; i < Math.min(rows.length, 15); i++) {
    var r = rows[i] || [];
    if (!r.some(function (c) { return /gstin of supplier/i.test(rcText(c)); })) continue;
    var nx = rows[i + 1] || [], two = nx.some(function (c) { return /number|central tax|integrated tax/i.test(rcText(c)); }) && !nx.some(function (c) { return validGstin(rcGstin(c)); });
    var n = Math.max(r.length, nx.length), lab = [], grp = '';
    for (var j = 0; j < n; j++) {
      if (rcText(r[j])) grp = rcText(r[j]);
      lab.push((two && rcText(nx[j]) ? grp + ' ' + rcText(nx[j]) : rcText(r[j])).toLowerCase());
    }
    return { row: i + (two ? 2 : 1), lab: lab };
  }
  return null;
}

function parse2B(sheets) {
  var docs = [], amended = [], used = [], period = '', gstin = '';
  Object.keys(sheets).forEach(function (name) {
    var rows = sheets[name] || [], spec = RC_2B_SHEETS.filter(function (s) { return s.re.test(name.trim()); })[0];
    if (/read\s*me/i.test(name)) rows.slice(0, 12).forEach(function (r) {
      (r || []).forEach(function (c, i) {
        var next = (r.slice(i + 1).filter(function (x) { return rcText(x); })[0]);
        if (/tax period/i.test(rcText(c)) && next) period = rcText(next);
        if (/^gstin$/i.test(rcText(c)) && next) gstin = rcGstin(next);
      });
    });
    if (!spec) return;
    var h = rc2BHeader(rows); if (!h) return;
    used.push(name.trim());
    var last = function (re, not) { for (var i = h.lab.length - 1; i >= 0; i--) if (re.test(h.lab[i]) && !(not && not.test(h.lab[i]))) return i; return -1; };
    var c = {
      gstin: last(/gstin of supplier/), name: last(/trade|legal name/), no: last(/(invoice|note|document) (number|no)/), date: last(/(invoice|note|document) date/),
      nt: last(/note type/), rcm: last(/reverse charge/), taxable: last(/taxable value/), igst: last(/integrated tax/), cgst: last(/central tax/),
      sgst: last(/state\/?\s*ut tax|state tax/), cess: last(/cess/), itc: last(/itc availab/), why: last(/^reason|reason$/), filed: last(/filing date/)
    };
    var at = function (r, i) { return i < 0 ? '' : r[i]; };
    rows.slice(h.row).forEach(function (r) {
      var g = rcGstin(at(r || [], c.gstin)); if (g.length !== 15 || !rcText(at(r, c.no))) return;
      var kind = spec.kind === 'NOTE' ? (/debit/i.test(rcText(at(r, c.nt))) ? 'DN' : 'CN') : 'INV';
      var num = function (i) { return Math.abs(rcNum(at(r, i))); };
      (spec.am ? amended : docs).push({
        gstin: g, name: rcText(at(r, c.name)), no: rcText(at(r, c.no)), date: rcDate(at(r, c.date)), kind: kind, rcm: /^y/i.test(rcText(at(r, c.rcm))),
        taxable: num(c.taxable), igst: num(c.igst), cgst: num(c.cgst), sgst: num(c.sgst), cess: num(c.cess),
        itc: c.itc < 0 ? '' : /^n/i.test(rcText(at(r, c.itc))) ? 'No' : 'Yes', itcWhy: rcText(at(r, c.why)), filed: rcDate(at(r, c.filed)), sheet: name.trim()
      });
    });
  });
  return { docs: rcMerge(docs), amended: rcMerge(amended), period: period, gstin: gstin, sheets: used };
}

/* ── Purchase register: any layout, columns guessed from the header and confirmed by the user ── */
function detectRegister(rows) {
  var best = { headerRow: 0, map: {}, score: -1 };
  rows.slice(0, 25).forEach(function (r, i) {
    var map = {}, taken = {}, lab = (r || []).map(function (c) { return rcText(c).toLowerCase(); });
    if (lab.filter(Boolean).length < 3) return;
    RECON_FIELDS.forEach(function (f) {
      for (var p = 0; p < f.re.length && map[f.k] === undefined; p++) for (var j = 0; j < lab.length; j++) {
        if (taken[j] || !lab[j] || !f.re[p].test(lab[j])) continue;
        if (f.k === 'name' && /gstin|file/.test(lab[j])) continue;
        if (/^(igst|cgst|sgst|cess)$/.test(f.k) && /rate|%|ledger/.test(lab[j])) continue;
        map[f.k] = j; taken[j] = 1; break;
      }
    });
    var score = Object.keys(map).length + (map.gstin !== undefined ? 3 : 0) + (map.no !== undefined ? 2 : 0);
    if (score > best.score) best = { headerRow: i, map: map, score: score };
  });
  return { headerRow: best.headerRow, map: best.map };
}

/* In a buyer's books both "Credit Note" (the supplier's paper) and "Debit Note" (own voucher for a purchase return)
 * reduce purchases, so both are compared with the supplier's credit notes. A supplier's debit note is booked as a
 * purchase, so 2B debit notes are compared with invoices (rcSide). */
function rcSide(d) { return d.kind === 'CN' ? 'CN' : 'INV'; }

function parseRegister(rows, headerRow, map) {
  var docs = [], skipped = [];
  rows.slice(headerRow + 1).forEach(function (r, i) {
    r = r || [];
    var at = function (k) { return map[k] === undefined || map[k] === '' ? '' : r[map[k]]; };
    if (!r.some(function (c) { return rcText(c); })) return;
    var g = rcGstin(at('gstin')), no = rcText(at('no')), line = headerRow + i + 2;
    if (g.length !== 15 || !no) {
      if (!/total/i.test(r.map(rcText).join(' ')) && (rcNum(at('taxable')) || no || g)) skipped.push({ line: line, why: !no ? 'No invoice number' : g ? 'GSTIN is not 15 characters' : 'No GSTIN', text: rcText(at('name')) || no });
      return;
    }
    var v = {}, neg = false;
    ['taxable', 'igst', 'cgst', 'sgst', 'cess'].forEach(function (k) { v[k] = rcNum(at(k)); if (v[k] < 0) neg = true; });
    var t = rcText(at('type')).toLowerCase(), kind = neg || /credit|debit|return|^[cd]n?$|cdn/.test(t) ? 'CN' : 'INV';
    docs.push({
      gstin: g, name: rcText(at('name')), no: no, date: rcDate(at('date')), kind: kind, rcm: /^(y|true|1|rcm|reverse)/i.test(rcText(at('rcm'))),
      taxable: Math.abs(v.taxable), igst: Math.abs(v.igst), cgst: Math.abs(v.cgst), sgst: Math.abs(v.sgst), cess: Math.abs(v.cess), line: line
    });
  });
  return { docs: rcMerge(docs), skipped: skipped };
}

/* ── Matching ── */
function rcCompare(b, g, tol) {
  var why = [], off = function (x, y) { return Math.abs(x - y) > tol + 1e-9; };
  var bt = rcTax(b), gt = rcTax(g);
  if (off(bt, gt) || off(b.taxable, g.taxable)) {
    if (g.taxable > 0 && !off(b.taxable, 2 * g.taxable) && !off(bt, 2 * gt)) why.push('Books show twice the 2B amount: check for a double entry');
    else {
      if (off(b.taxable, g.taxable)) why.push('Taxable value differs');
      if (off(bt, gt)) why.push('Tax differs');
    }
  } else if (off(b.igst, g.igst) || off(b.cgst, g.cgst) || off(b.sgst, g.sgst) || off(b.cess, g.cess)) why.push('Same total, different tax heads (IGST or CGST and SGST)');
  return why;
}

function rcNotes(b, g) {
  var n = [];
  if (b && g && b.date && g.date && b.date !== g.date) n.push('Invoice date differs');
  if (b && g && b.rcm !== g.rcm && g.rcm) n.push('2B marks this as reverse charge');
  if (g && g.itc === 'No') n.push('2B says ITC not available' + (g.itcWhy ? ': ' + g.itcWhy : ''));
  if (b && !validGstin(b.gstin)) n.push('GSTIN in books fails the check digit');
  return n;
}

function rcGap(a, b) { return a && b ? Math.abs(Date.parse(a) - Date.parse(b)) / 864e5 : null; }

function reconcile(twoB, books, opt) {
  var tol = opt && opt.tol != null ? +opt.tol : 1, out = [], gs = twoB.map(function (d) { return { d: d }; }), bs = books.map(function (d) { return { d: d }; });
  var pair = function (b, g, status, why) { b.used = g.used = true; out.push({ status: status, b: b.d, g: g.d, why: why.concat(rcNotes(b.d, g.d)) }); };
  var index = function (key) { var m = {}; gs.forEach(function (g) { if (!g.used) { var k = key(g.d); if (k) (m[k] = m[k] || []).push(g); } }); return m; };
  var pass = function (key, test, why) {                 /* pairs only when exactly one candidate fits */
    var m = index(key), claims = [];
    bs.forEach(function (b) {
      if (b.used) return; var k = key(b.d); if (!k) return;
      var c = (m[k] || []).filter(function (g) { return !g.used && test(b.d, g.d); });
      if (c.length === 1) claims.push([b, c[0]]);
    });
    claims.forEach(function (p) { if (claims.filter(function (q) { return q[1] === p[1]; }).length === 1) pair(p[0], p[1], 'review', why(p[0].d, p[1].d)); });
  };
  var same = function (b, g) { return !rcCompare(b, g, tol).length; };

  /* 1. Same supplier, same document number */
  var exact = index(function (d) { return d.gstin + '|' + normInvoice(d.no) + '|' + rcSide(d); });
  bs.forEach(function (b) {
    var g = (exact[b.d.gstin + '|' + normInvoice(b.d.no) + '|' + rcSide(b.d)] || [])[0];
    if (!g || g.used) return;
    var why = rcCompare(b.d, g.d, tol); pair(b, g, why.length ? 'mismatch' : 'matched', why);
  });
  /* 2. Same supplier and amounts, number differs only by prefix, year or zeros */
  pass(function (d) { var c = coreInvoice(d.no); return c && d.gstin + '|' + c + '|' + rcSide(d); }, same, function () { return ['Number written differently, amounts agree']; });
  /* 3. Same supplier and amounts, invoice dates within 3 days, different number */
  pass(function (d) { return d.gstin + '|' + rcSide(d); }, function (b, g) { var n = rcGap(b.date, g.date); return rcTax(b) > 0 && n !== null && n <= 3 && same(b, g); }, function () { return ['Different number, but amounts and date agree']; });
  /* 4. Same number and amounts, other GSTIN (usually another branch of the supplier, or a typing error) */
  pass(function (d) { return normInvoice(d.no) + '|' + rcSide(d); }, function (b, g) { return b.gstin !== g.gstin && rcTax(b) > 0 && normInvoice(b.no).length > 2 && same(b, g); },
    function (b, g) { return [b.gstin.slice(2, 12) === g.gstin.slice(2, 12) ? 'Same PAN, different state GSTIN' : 'GSTIN differs, number and amounts agree']; });

  bs.forEach(function (b) { if (!b.used) out.push({ status: 'books', b: b.d, g: null, why: rcNotes(b.d, null) }); });
  gs.forEach(function (g) { if (!g.used) out.push({ status: '2b', b: null, g: g.d, why: rcNotes(null, g.d) }); });
  out.forEach(function (r, i) { r.id = i + 1; });
  return out;
}

/* Totals exclude reverse-charge documents (tax on those is paid by the recipient, not claimed through the supplier).
 * Credit notes reduce the total. */
function rcSign(d) { return d.kind === 'CN' ? -1 : 1; }
function reconTotals(rows) {
  var t = { books: 0, twoB: 0, count: { matched: 0, mismatch: 0, review: 0, books: 0, '2b': 0 }, tax: { matched: 0, mismatch: 0, review: 0, books: 0, '2b': 0 }, rcm: 0 };
  rows.forEach(function (r) {
    t.count[r.status]++;
    if ((r.g || r.b).rcm || (r.b && r.b.rcm)) { t.rcm++; return; }
    var b = r.b ? rcSign(r.b) * rcTax(r.b) : 0, g = r.g ? rcSign(r.g) * rcTax(r.g) : 0;
    t.books += b; t.twoB += g; t.tax[r.status] += r.b ? b : g;
  });
  t.books = rcRound(t.books); t.twoB = rcRound(t.twoB); t.diff = rcRound(t.books - t.twoB);
  Object.keys(t.tax).forEach(function (k) { t.tax[k] = rcRound(t.tax[k]); });
  return t;
}

function reconSuppliers(rows) {
  var by = {};
  rows.forEach(function (r) {
    var d = r.b || r.g, s = by[d.gstin] || (by[d.gstin] = { gstin: d.gstin, name: '', books: 0, twoB: 0, open: 0, rows: [] });
    s.name = s.name || (r.g && r.g.name) || (r.b && r.b.name) || '';
    if (!d.rcm) { if (r.b) s.books += rcSign(r.b) * rcTax(r.b); if (r.g) s.twoB += rcSign(r.g) * rcTax(r.g); }
    if (r.status !== 'matched') s.open++;
    s.rows.push(r);
  });
  return Object.keys(by).map(function (k) { var s = by[k]; s.books = rcRound(s.books); s.twoB = rcRound(s.twoB); s.diff = rcRound(s.books - s.twoB); return s; })
    .sort(function (a, b) { return Math.abs(b.diff) - Math.abs(a.diff) || b.open - a.open; });
}

function rcShowDate(d) { return d ? d.slice(8, 10) + '-' + d.slice(5, 7) + '-' + d.slice(0, 4) : 'no date'; }

/* Message to a supplier about invoices missing from 2B or carrying other values. '' when there is nothing to ask. */
function supplierMessage(s, period) {
  var f = function (n) { return '₹' + n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };
  var miss = s.rows.filter(function (r) { return r.status === 'books' && !r.b.rcm; }), diff = s.rows.filter(function (r) { return r.status === 'mismatch'; });
  if (!miss.length && !diff.length) return '';
  var line = function (d) { return d.no + ', ' + rcShowDate(d.date) + ', taxable ' + f(d.taxable) + ', tax ' + f(rcTax(d)); };
  var L = ['Dear ' + (s.name || 'Sir/Madam') + ',', '', 'We compared our purchase records with GSTR-2B' + (period ? ' for ' + period : '') + ' (your GSTIN ' + s.gstin + ').'];
  if (miss.length) { L.push('', 'These documents are in our books but not in GSTR-2B:'); miss.forEach(function (r, i) { L.push((i + 1) + '. ' + line(r.b)); }); }
  if (diff.length) { L.push('', 'These documents show different values:'); diff.forEach(function (r, i) { L.push((i + 1) + '. ' + line(r.b) + ' (GSTR-2B: taxable ' + f(r.g.taxable) + ', tax ' + f(rcTax(r.g)) + ')'); }); }
  L.push('', 'Please check whether they were reported in your GSTR-1 or IFF, and tell us the filing date or the correction you will make.', '', 'Thank you.');
  return L.join('\n');
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { RECON_FIELDS: RECON_FIELDS, rcDate: rcDate, rcNum: rcNum, validGstin: validGstin, normInvoice: normInvoice, coreInvoice: coreInvoice, parse2B: parse2B,
    detectRegister: detectRegister, parseRegister: parseRegister, reconcile: reconcile, reconTotals: reconTotals, reconSuppliers: reconSuppliers, supplierMessage: supplierMessage };
}
