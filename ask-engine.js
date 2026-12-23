/* ask-engine.js — answers plain-language tax questions on the homepage, using only this site's own data.
 * No AI and no network: every answer is a lookup or a calculation, so it can be checked.
 *   ask(q, {tds, compliance, today}) → {kind, title, rows:[{l,v,n,total}], note, basis, links:[{t,u}], follow:[q]}
 * Data: tds-data.js, compliance-data.js, SECTION_MAP (from the published section-comparison PDF).
 * newRegimeTax() is also the only copy of the homepage Smart Tax Check calculation; it must stay in
 * step with INCOME-TAX-CALCULATOR-FY2526-FY2627.html (NR, rebN, srN, mrN).
 * Classic <script> in the browser; require()'d by Vitest.
 */
var NEW_REGIME_SLABS = [
  { to: 400000, r: 0 }, { to: 800000, r: .05 }, { to: 1200000, r: .10 }, { to: 1600000, r: .15 },
  { to: 2000000, r: .20 }, { to: 2400000, r: .25 }, { to: Infinity, r: .30 }
];

function newRegimeSlabTax(x) {
  var t = 0, prev = 0;
  NEW_REGIME_SLABS.forEach(function (s) { t += Math.round(Math.max(0, Math.min(x, s.to) - prev) * s.r); prev = s.to; });
  return t;
}

/* Resident individual, normal-rate income only. s.115BAC(1A) of the 1961 Act / s.202 of the 2025 Act. */
function newRegimeTax(gross, salaried) {
  gross = Math.max(0, Math.round(gross || 0));
  var sd = salaried ? Math.min(gross, 75000) : 0, ti = gross - sd, prev = 0, slab = 0, parts = [];
  NEW_REGIME_SLABS.forEach(function (s) {
    var used = Math.max(0, Math.min(ti, s.to) - prev), tax = Math.round(used * s.r);
    parts.push({ used: used, width: s.to === Infinity ? null : s.to - prev, tax: tax });
    slab += tax; prev = s.to;
  });
  var reb = 0;                                     /* s.87A / s.156: rebate + marginal relief */
  if (ti <= 1200000) reb = Math.min(slab, 60000);
  else if (slab > ti - 1200000) reb = slab - (ti - 1200000);
  var net = slab - reb;
  /* Surcharge 10% > ₹50 L, 15% > ₹1 Cr, 25% > ₹2 Cr, with marginal relief at each threshold */
  var srRate = ti > 2e7 ? .25 : ti > 1e7 ? .15 : ti > 5e6 ? .10 : 0, srGross = 0, srRelief = 0, T = 0;
  if (srRate) {
    T = ti > 2e7 ? 2e7 : ti > 1e7 ? 1e7 : 5e6;
    var thrRate = T === 2e7 ? .15 : T === 1e7 ? .10 : 0, thrSlab = newRegimeSlabTax(T);
    srGross = net * srRate;
    srRelief = Math.max(0, net + srGross - (thrSlab + thrSlab * thrRate + (ti - T)));
  }
  var sur = Math.round(srGross - srRelief);
  var cess = Math.round((net + sur) * .04), total = net + sur + cess;
  return { gross: gross, sd: sd, ti: ti, slab: slab, reb: reb, cess: cess, total: total, parts: parts, mr: ti > 1200000 && reb > 0,
           sur: sur, srRate: srRate, srGross: Math.round(srGross), srRelief: Math.round(srRelief), srT: T };
}

/* [particular, 1961 Act, 2025 Act] — text of /articles/Section-Comparison-Income-Tax-Act-1961-vs-2025.pdf */
var SECTION_MAP = [
  ['Heads of income', '14', '13'],
  ['Income from house property', '22', '20'],
  ['Deductions from income from house property', '24', '22'],
  ['Profits and gains of business or profession', '28', '26'],
  ['Deduction for depreciation', '32', '33'],
  ['Expenses or payments not deductible in certain circumstances', '40A', '36'],
  ['Certain deductions to be only on actual payment', '43B', '37'],
  ['Presumptive basis of taxation for certain residents', '44AD/44ADA/44AE', '58'],
  ['Maintenance of books of account', '44AA', '62'],
  ['Tax audit', '44AB', '63'],
  ['Capital gains', '45', '67'],
  ['Transactions not regarded as transfer', '47', '70'],
  ['Mode of computation of capital gains', '48', '72'],
  ['Cost with reference to certain modes of acquisition', '49', '73'],
  ['Profit on sale of property used for residence', '54', '82'],
  ['Capital gain not to be charged on investment in certain bonds', '54EC', '85'],
  ['Capital gain not to be charged on investment in a residential house', '54F', '86'],
  ['Income from other sources', '56', '92'],
  ['Total income', '66', '101'],
  ['Deduction for life insurance premia, deferred annuity, provident fund contributions etc.', '80C', '123'],
  ['Deduction in respect of health insurance premia', '80D', '126'],
  ['Rebate of income-tax in case of certain individuals', '87A', '156'],
  ['Mode of taking or accepting certain loans, deposits and specified sum', '269SS', '185'],
  ['Mode of undertaking transactions', '269ST', '186'],
  ['Mode of repayment of certain loans or deposits', '269T', '188'],
  ['Tax on short-term capital gains in certain cases', '111A', '196'],
  ['Tax on long-term capital gains', '112', '197'],
  ['Tax on long-term capital gains in certain cases', '112A', '198'],
  ['New tax regime for individuals, Hindu undivided family and others', '115BAC', '202'],
  ['Return of income', '139', '263'],
  ['Permanent account number', '139A', '264'],
  ['Self-assessment', '140A', '266'],
  ['Tax on updated return', '140B', '267'],
  ['Assessment', '143', '270'],
  ['Best judgment assessment', '144', '271'],
  ['Income escaping assessment', '147', '279'],
  ['Notice of demand', '156', '289'],
  ['Collection of tax at source', '206C', '394'],
  ['Fee for default in furnishing return of income', '234F', '428']
];

var ASK_URL = {
  calc: '/INCOME-TAX-CALCULATOR-FY2526-FY2627.html', tds: '/TDS-SECTION-CODE.html', cal: '/Compliance_Calendar_2027.html',
  challan: '/INCOME-TAX-CHALLAN-TO-EXCEL.html', iea: '/FORM-10-IEA-REFERENCE.html',
  prompts: '/CA-Prompt-Library.html', hub: '/KNOWLEDGE-HUB.html', contact: '/contact.html'
};

/* Which tool to offer when the question is about a job, not a figure */
var ASK_TOOLS = [
  { re: /challan|itns|\bbsr\b|\bcin\b/i, t: 'Challan PDF to Excel', d: 'Turn income tax and TDS challan PDFs into one Excel sheet.', u: ASK_URL.challan },
  { re: /10\s*-?\s*iea|switch.*regime|regime.*switch|opt(ing)?[ -]?out/i, t: 'Form 10-IEA reference', d: 'Find out whether the form is needed when changing regime.', u: ASK_URL.iea },
  { re: /prompt|chatgpt|claude|gemini|draft|notice/i, t: 'CA prompt library', d: 'Ready prompts for notices, drafting and working papers.', u: ASK_URL.prompts },
  { re: /article|circular|knowledge|\blinks?\b|learn/i, t: 'Knowledge hub', d: 'GST and income tax reading, sorted by author.', u: ASK_URL.hub },
  { re: /old\s*regime|new\s*regime|regime|hra|80c|capital gain|ltcg|stcg|deduction|advance tax/i, t: 'Income tax calculator', d: 'Compare both regimes with deductions, capital gains and advance tax.', u: ASK_URL.calc },
  { re: /tds|tcs|section code/i, t: 'TDS and TCS section codes', d: 'Rates, limits and forms under both Acts.', u: ASK_URL.tds },
  { re: /due|deadline|last date|calendar|\bagm\b|\b(adt|aoc|mgt)\s*-?\s*\d/i, t: 'Compliance calendar', d: 'Every due date for January to December 2027, with reminders.', u: ASK_URL.cal }
];

/* Words people use → rows of the TDS table, for payments to residents */
var TDS_WORDS = [
  { re: /director/i, codes: ['1028'] },
  { re: /technical|call cent|royalt/i, codes: ['1026'] },
  { re: /professional|consult|doctor|lawyer|advocate|architect|audit fee/i, codes: ['1027'] },
  { re: /machin|plant|equipment/i, codes: ['1008'] },
  { re: /\brent|landlord|lease/i, codes: ['1009', '1008', '1007'] },
  { re: /contract|sub-?contract|labour|transporter|advertis/i, codes: ['1023', '1024'] },
  { re: /insurance comm/i, codes: ['1005'] },
  { re: /commission|brokerage/i, codes: ['1006'] },
  { re: /property|flat|land\b/i, codes: ['1010'] },
  { re: /dividend/i, codes: ['1029'] },
  { re: /interest/i, codes: ['1022', '1021', '1020'] },
  { re: /goods|purchase/i, codes: ['1031'] },
  { re: /crypto|virtual digital|\bvda\b|bitcoin/i, codes: ['1037', '1038'] },
  { re: /perquisite|benefit|gift/i, codes: ['1033', '1034'] },
  { re: /mutual fund/i, codes: ['1013'] }
];

/* Rows where rate × amount is safe to show. single = limit for one payment, year = limit for the tax year,
 * excess = tax only on the amount above the limit. Everything else shows the rate and limit without a figure. */
var TDS_CALC = {
  '1006': { year: 20000 }, '1023': { single: 30000, year: 100000 }, '1024': { single: 30000, year: 100000 },
  '1026': { year: 50000 }, '1027': { year: 50000 }, '1028': { year: 0 }, '1031': { year: 5000000, excess: true }
};

function askInr(n) { return '₹' + Math.round(n).toLocaleString('en-IN'); }

function askShort(n) {
  if (n >= 1e7) return '₹' + (+(n / 1e7).toFixed(2)) + ' crore';
  if (n >= 1e5) return '₹' + (+(n / 1e5).toFixed(2)) + ' lakh';
  return askInr(n);
}

/* First money amount in the text, or null. Needs a unit, a ₹/Rs sign, a comma, or 5+ digits, so section
 * numbers, years and TDS codes are never read as amounts. */
function parseAskAmount(q) {
  var re = /(₹|\brs\.?|\binr)?\s*(\d[\d,]*(?:\.\d+)?)\s*(crores?|cr|lakhs?|lacs?|lpa|l|thousand|k)?(?![\w%(-])/gi, m;
  while ((m = re.exec(q))) {
    if (m.index > 0 && !m[1] && /[A-Za-z0-9-]/.test(q[m.index - 1] || '') && !/^\s/.test(m[0])) continue;
    var raw = m[2], n = parseFloat(raw.replace(/,/g, '')), u = (m[3] || '').toLowerCase();
    if (/^\s*%|^\s*per\s?cent/i.test(q.slice(re.lastIndex))) continue;
    if (/^c/.test(u)) n *= 1e7; else if (/^l/.test(u)) n *= 1e5; else if (/^(k|t)/.test(u)) n *= 1e3;
    else if (!m[1] && raw.indexOf(',') < 0 && n < 10000) continue;
    if (n > 0 && n < 1e12) return n;
  }
  return null;
}

function secKey(s) { return String(s || '').toUpperCase().replace(/[^A-Z0-9()]/g, ''); }
function secBase(s) { return secKey(s).replace(/\(.*$/, ''); }

/* Section numbers in the text: "194J", "194-IA", "sec 80c", "206C(1G)", "section 156" */
function parseSections(q) {
  var out = [], m, re = /\b(sections?|secs?\.?|s\.|u\/s)?\s*(\d{1,3})(?:\s?-?\s?([A-Z]{1,4}))?((?:\s?\([0-9A-Za-z]{1,4}\))*)(?![\w%,.]*\d|\w|%)/gi;
  while ((m = re.exec(q))) {
    var letters = (m[3] || '').toUpperCase(), cued = !!m[1];
    if (/^(L|K|CR|LAC|LAKH|LPA|TH|ST|ND|RD|TO|OF|ON|IN|IS|AS|AT|BY|OR|AND|FOR|THE|VS)$/.test(letters)) { if (!cued) continue; letters = ''; }
    if (!letters && !cued && !/^(19[2-6]|39[2-4])$/.test(m[2])) {
      if (!/^\s*\d{2,3}\s*$/.test(q)) continue;
    }
    if (letters && !cued && !/^(1|2|4|5|8)/.test(m[2])) continue;
    if (/^(2|3|9|1)$/.test(m[2]) && letters) continue;          /* GSTR 2B, 3B, 9C */
    out.push(m[2] + letters + (m[4] || '').replace(/\s/g, ''));
  }
  return out;
}

function mapSection(sec) {
  var k = secBase(sec);
  return {
    old: SECTION_MAP.filter(function (r) { return r[1].split('/').some(function (x) { return secKey(x) === k; }); }),
    now: SECTION_MAP.filter(function (r) { return secKey(r[2]) === k; })
  };
}

function tdsBySection(rows, sec) {
  var k = secKey(sec), full = rows.filter(function (r) { return secKey(r[7]) === k || secKey(r[9]) === k; });
  if (full.length || k.indexOf('(') > -1) return full;
  return rows.filter(function (r) { return secBase(r[7]) === k || secBase(r[9]) === k; });
}

function answerTds(rows, title, amount) {
  var single = rows.length === 1 ? rows[0] : null, out = [], note = '', r;
  if (single || (amount && rows.length <= 3)) {
    rows.slice(0, 3).forEach(function (r) {
      var c = TDS_CALC[r[0]], rate = /^([\d.]+)%$/.exec(r[5]);
      if (!single) out.push({ l: r[1], v: r[5], n: 'Limit ' + r[6] });
      if (amount && c && rate) {
        var one = c.single && amount > c.single, over = amount > c.year || one;
        var base = c.excess ? Math.max(0, amount - c.year) : amount, tax = over ? Math.round(base * parseFloat(rate[1]) / 100) : 0;
        if (single) {
          out.push({ l: 'Payment', v: askInr(amount) });
          if (c.excess && over) out.push({ l: 'Less: limit for the year', v: '− ' + askInr(c.year) });
          out.push({ l: 'Rate', v: r[5] });
        }
        out.push({ l: single ? r[10] + ' to deduct' : r[10] + ' at ' + r[5], v: askInr(tax), total: true });
        if (over) note = c.excess ? 'Applies only if the buyer meets the turnover condition. Tax is on the value above the limit.' : 'Calculated on the amount before GST, if GST is shown separately. No PAN: a higher rate applies.';
        else note = 'This payment is within the limit' + (c.single ? 's (₹30,000 for one payment, ₹1,00,000 for the year)' : ' of ' + askInr(c.year)) + '. Deduct once the total for the year goes above it.';
      }
    });
  }
  if (single) {
    r = single;
    out.push({ l: 'Nature of payment', v: r[1], text: true });
    if (!amount || !TDS_CALC[r[0]]) out.push({ l: 'Rate', v: r[5] });
    out.push({ l: 'Limit', v: r[6], text: true });
    out.push({ l: '1961 Act', v: 'Section ' + (r[7] || r[9]), text: true });
    out.push({ l: '2025 Act', v: 'Section ' + r[3], text: true });
    out.push({ l: 'Payment code', v: r[0] });
    if (r[4]) out.push({ l: 'Form', v: r[4] });
    if (r[13]) out.push({ l: 'Rate without PAN', v: r[13] });
  } else if (!out.length) {
    rows.slice(0, 6).forEach(function (r) { out.push({ l: r[1], v: r[5], n: 'Limit ' + r[6] + ', code ' + r[0] }); });
    if (rows.length > 6) note = 'Showing 6 of ' + rows.length + ' entries.';
  }
  var first = rows[0];
  return {
    kind: 'tds', title: title, rows: out, note: note,
    basis: 'Tax Year 2026-27. ' + (single ? 'Section ' + first[3] + ' of the Income-tax Act, 2025.' : 'Rates as listed in the TDS and TCS section codes table.'),
    links: [{ t: single ? 'Open code ' + first[0] : 'Open the full table', u: ASK_URL.tds + (single ? '?code=' + first[0] : '#' + encodeURIComponent(first[9] || first[7])) }]
  };
}

function answerTax(amount, salaried, said) {
  var r = newRegimeTax(amount, salaried), rows = [];
  rows.push({ l: salaried ? 'Gross salary' : 'Total income', v: askInr(r.gross) });
  if (r.sd) { rows.push({ l: 'Less: standard deduction', v: '− ' + askInr(r.sd) }); rows.push({ l: 'Taxable income', v: askInr(r.ti), sub: true }); }
  var prev = 0;
  r.parts.forEach(function (p, i) {
    var s = NEW_REGIME_SLABS[i];
    if (p.used > 0 && s.r > 0) rows.push({ l: askInr(p.used) + ' at ' + Math.round(s.r * 100) + '%', v: askInr(p.tax), n: s.to === Infinity ? 'above ' + askShort(prev) : askShort(prev) + ' to ' + askShort(s.to) });
    prev = s.to;
  });
  if (r.reb) rows.push({ l: r.mr ? 'Less: marginal relief on rebate' : 'Less: rebate, section 87A (156)', v: '− ' + askInr(r.reb) });
  if (r.sur) rows.push({ l: 'Surcharge at ' + Math.round(r.srRate * 100) + '%' + (r.srRelief ? ', after marginal relief' : ''), v: askInr(r.sur) });
  if (r.cess) rows.push({ l: 'Health and education cess at 4%', v: askInr(r.cess) });
  rows.push({ l: 'Tax payable', v: askInr(r.total), total: true });
  var a = askShort(r.gross).replace('₹', '');
  return {
    kind: 'tax', title: 'Tax on ' + askShort(r.gross) + (salaried ? ' salary' : ' income'), rows: rows,
    note: r.total ? 'That is ' + (r.total / r.gross * 100).toFixed(2) + '% of the income, or ' + askInr(r.total / 12) + ' a month.' : 'The rebate covers the full tax because taxable income is within ₹12 lakh.',
    basis: 'New (default) regime, resident individual, income at normal rates only. Section 115BAC(1A) of the 1961 Act for FY 2025-26; section 202 of the 2025 Act for Tax Year 2026-27.',
    links: [{ t: 'Compare with the old regime', u: ASK_URL.calc + '#' + (salaried ? 'salary=' : 'income=') + r.gross }],
    follow: [salaried ? 'Tax on ' + a + ' business income' : 'Tax on ' + a + ' salary'], assumed: !said
  };
}

function answerGst(amount, rate, inclusive) {
  var base = inclusive ? amount * 100 / (100 + rate) : amount, tax = base * rate / 100;
  var f = function (n) { return '₹' + n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };
  return {
    kind: 'gst', title: 'GST at ' + rate + '% on ' + askShort(amount),
    rows: [{ l: 'Taxable value', v: f(base) }, { l: 'CGST at ' + rate / 2 + '%', v: f(tax / 2) }, { l: 'SGST at ' + rate / 2 + '%', v: f(tax / 2) },
           { l: 'Invoice value', v: f(base + tax), total: true }],
    note: 'For a supply between states, charge IGST of ' + f(tax) + ' instead of CGST and SGST.',
    basis: 'Uses the ' + rate + '% you typed. Confirm the rate for your HSN or SAC.' + (inclusive ? ' The amount was read as including GST.' : ' The amount was read as excluding GST.'),
    links: [], follow: ['GST at ' + rate + '% on ' + amount.toLocaleString('en-IN') + (inclusive ? '' : ' inclusive')]
  };
}

var DUE_STOP = /^(when|what|whats|which|is|are|the|a|an|of|for|to|my|next|due|dates?|deadlines?|last|day|file|filing|pay|payment|upcoming|this|week|month|coming|by|in|on|do|i|we|have|must|should|need|and|return|returns|show|me|list|all)$/;

/* Compliance rows from today on whose name or category contains every meaningful word of the question */
function findDue(q, data, today) {
  var s = q.toLowerCase().replace(/gstr?\s*-?\s*(\d{1,2})(?:\s*-?\s*([abc]))?\b/g, 'gstr$1$2').replace(/(cmp|pmt|adt|aoc|mgt)\s*-?\s*0?(\d+)/g, '$1$2')
    .replace(/income[- ]tax return/g, 'itr').replace(/provident fund/g, 'pf').replace(/[^a-z0-9 ]+/g, ' ');
  var toks = s.split(/\s+/).filter(function (t) { return t && !DUE_STOP.test(t); });
  var iso = typeof today === 'string' ? today : today.getFullYear() + '-' + String(today.getMonth() + 1).padStart(2, '0') + '-' + String(today.getDate()).padStart(2, '0');
  var up = data.filter(function (r) { return !r._agmBase && r.d >= iso; }).sort(function (a, b) { return a.d < b.d ? -1 : a.d > b.d ? 1 : a.id - b.id; });
  if (/\breturns?\b/i.test(q) && toks.length && /^(tds|tcs)$/.test(toks[0])) toks.push('return');
  else if (/\bpay(ment)?\b/i.test(q) && toks.length && /^(tds|tcs)$/.test(toks[0])) toks.push('payment');
  var auditOnly = /\baudit\b/i.test(q) && !/non.?audit/i.test(q);   /* "tax audit" must not list the non-audit ITR dates */
  var hit = up.filter(function (r) {
    if (auditOnly && /non.?audit/i.test(r.n)) return false;
    var name = ' ' + (r.n + ' ' + r.c).toLowerCase().replace(/(gstr|cmp|pmt|adt|aoc|mgt)[\s-]*0?(\d)/g, '$1$2').replace(/(gstr\d+)\s+([abc])\b/g, '$1$2').replace(/[^a-z0-9]+/g, ' ') + ' ';
    return toks.every(function (t) { return name.indexOf(' ' + t + ' ') > -1 || (!/\d/.test(t) && t.length > 3 && name.indexOf(' ' + t) > -1); });
  });
  return { toks: toks, rows: hit, iso: iso };
}

function answerDue(q, data, today, force) {
  if (!data) return null;
  var f = findDue(q, data, today);
  if (!f.toks.length && !force) return null;
  if (!f.rows.length) return null;
  var M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var n = f.toks.length ? 3 : 6;
  return {
    kind: 'due', title: f.toks.length ? 'Next: ' + f.rows[0].n : 'Coming up next',
    rows: f.rows.slice(0, n).map(function (r) {
      var p = r.d.split('-'), days = Math.round((Date.UTC(p[0], p[1] - 1, p[2]) - Date.UTC(f.iso.slice(0, 4), f.iso.slice(5, 7) - 1, f.iso.slice(8, 10))) / 864e5);
      return { l: r.n, n: r.p, v: +p[2] + ' ' + M[p[1] - 1] + ' ' + p[0], w: days === 0 ? 'today' : days === 1 ? 'tomorrow' : 'in ' + days + ' days' };
    }),
    note: '', basis: 'Statutory due dates from the compliance calendar. Check for a CBDT, CBIC or MCA extension before relying on them.',
    links: [{ t: 'Open the compliance calendar', u: ASK_URL.cal }]
  };
}

function answerSection(sec) {
  var m = mapSection(sec), k = secBase(sec), rows = [];
  if (!m.old.length && !m.now.length) return null;
  m.old.forEach(function (r) { rows.push({ l: r[0], n: 'Section ' + k + ' of the 1961 Act', v: 'Section ' + r[2] + ' of the 2025 Act', text: true }); });
  m.now.forEach(function (r) { rows.push({ l: r[0], n: 'Section ' + k + ' of the 2025 Act', v: 'was section ' + r[1] + ' of the 1961 Act', text: true }); });
  return {
    kind: 'section', title: 'Section ' + k + (m.old.length && m.now.length ? ' means two things' : ''), rows: rows,
    note: m.old.length && m.now.length ? 'The number was reused, so check which Act the notice or order refers to.' : '',
    basis: 'From the published section comparison. The 2025 Act applies from 1 April 2026; earlier years stay under the 1961 Act.',
    links: [{ t: 'See the full comparison', a: '/articles/Section-Comparison-Income-Tax-Act-1961-vs-2025.pdf', at: 'Section Comparison of Income Tax Act, 1961 vs Income Tax Act, 2025' }]
  };
}

function ask(q, ctx) {
  ctx = ctx || {};
  q = String(q || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  if (!q) return null;
  var tds = ctx.tds || [], amount = parseAskAmount(q), secs = parseSections(q), i, a, rows;
  var saysTds = /\b(tds|tcs)\b|deduct(ed|ing)? (tax )?at source|withhold/i.test(q);
  var saysDue = /\b(due|deadline|last date|when|upcoming|next)\b/i.test(q);

  /* 0. Years and payees the data does not cover: say so instead of answering for the wrong case */
  var yr = /\b(a\.?y\.?|f\.?y\.?|t\.?y\.?|year)?\s*(20\d\d)\s*-\s*(?:20)?(\d\d)\b/i.exec(q);
  if (yr && (amount || secs.length || saysTds) && !saysDue) {
    var start = +yr[2] - (/^a/i.test(yr[1] || '') ? 1 : 0), okYear = start === 2026 || (start === 2025 && !saysTds && !secs.length);
    if (!okYear) return { kind: 'none', title: 'That year isn’t covered here', rows: [], note: 'Tax is worked out for FY 2025-26 and Tax Year 2026-27, and TDS rates are for Tax Year 2026-27 only. Other years had different rates.', basis: '', links: [{ t: 'Send your question', u: ASK_URL.contact }] };
  }
  var tdsTool = { kind: 'tools', title: 'Look this up in the full table', rows: [], note: '', basis: '', links: [{ t: 'TDS and TCS section codes', d: 'Rates, limits and forms under both Acts, including payments to non-residents.', u: ASK_URL.tds }] };
  if (saysTds && /\bnri\b|non.?resident|foreign/i.test(q)) return tdsTool;

  /* 1. Dates: "GSTR-3B due date", "what is due next" */
  if (saysDue && !amount && (a = answerDue(q, ctx.compliance, ctx.today || new Date(), true))) return a;

  /* 2. A TDS payment code, then a section number */
  var code = /\b(10\d\d)\b/.exec(q);
  if (code && !amount && (rows = tds.filter(function (r) { return r[0] === code[1]; })).length) return answerTds(rows, 'Payment code ' + code[1], null);
  for (i = 0; i < secs.length; i++) {
    rows = tdsBySection(tds, secs[i]);
    if (rows.length) return answerTds(rows, 'Section ' + secs[i].toUpperCase(), amount);
    if (/^39[2-4]$/.test(secBase(secs[i]))) return tdsTool;
    if ((a = answerSection(secs[i]))) return a;
  }

  /* 3. TDS by kind of payment */
  if (saysTds) {
    for (i = 0; i < TDS_WORDS.length; i++) if (TDS_WORDS[i].re.test(q)) {
      rows = TDS_WORDS[i].codes.map(function (c) { return tds.filter(function (r) { return r[0] === c; })[0]; }).filter(Boolean);
      if (rows.length) return answerTds(rows, 'TDS on ' + q.match(TDS_WORDS[i].re)[0].toLowerCase().replace(/^rent$/, 'rent') + ({ professional: ' fees', technical: ' fees', director: '’s fees', contract: 's' }[q.match(TDS_WORDS[i].re)[0].toLowerCase()] || ''), amount);
    }
  }

  /* 4. GST on an amount, only at a rate the user gives */
  var rate = /(\d{1,2}(?:\.\d{1,2})?)\s*(?:%|per\s?cent)/i.exec(q);
  if (/\bgst\b/i.test(q) && amount && rate) return answerGst(amount, parseFloat(rate[1]), /inclu|including|with gst/i.test(q));

  /* 5. Income tax, only for the case the calculation covers */
  var outside = /old\s*regime|capital gain|ltcg|stcg|\bhuf\b|company|\bfirm\b|\bllp\b|\bnri\b|non.?resident|lotter|crypto|shares|80[cd]|\bhra\b|senior/i.test(q);
  if (amount && !saysTds && !outside && !/\bgst\b|loan|\bemi\b/i.test(q) && (/tax|income|salary|salaried|ctc|earn|lpa|profit|pension/i.test(q) || /^[₹\s\d,.a-z]{2,20}$/i.test(q))) {
    var sal = /salar|\bctc\b|lpa|pension/i.test(q), biz = /business|profession|freelanc|profit/i.test(q);
    return answerTax(amount, sal, sal || biz);
  }

  /* 6. A form or due-date name on its own: "GSTR-1", "advance tax" */
  if (!amount && !saysTds && q.split(' ').length <= 4 && !/2b|recon/i.test(q) && (a = answerDue(q, ctx.compliance, ctx.today || new Date()))) return a;

  /* 7. Nothing exact: point to the right tool, and say so */
  var hits = ASK_TOOLS.filter(function (t) { return t.re.test(q); }).slice(0, 3);
  var needRate = /\bgst\b/i.test(q) && amount && !rate;
  if (needRate) return { kind: 'help', title: 'Add the GST rate', rows: [], note: 'The rate depends on the HSN or SAC, so it isn’t guessed here.', basis: '', links: [], follow: ['GST at 18% on ' + amount.toLocaleString('en-IN'), 'GST at 5% on ' + amount.toLocaleString('en-IN')] };
  if (hits.length) return { kind: 'tools', title: hits.length > 1 ? 'These tools cover that' : 'This tool covers that', rows: [], note: '', basis: '', links: hits.map(function (h) { return { t: h.t, d: h.d, u: h.u }; }) };
  return { kind: 'none', title: 'No answer for that here yet', rows: [], note: 'This box works out tax, TDS, GST and due dates, and finds section numbers. For advice on your own case, write to CA Mayur Sondagar.', basis: '', links: [{ t: 'Send your question', u: ASK_URL.contact }], follow: ['Tax on 15 lakh salary', '194J', 'What is due next?'] };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { ask: ask, newRegimeTax: newRegimeTax, newRegimeSlabTax: newRegimeSlabTax, NEW_REGIME_SLABS: NEW_REGIME_SLABS, parseAskAmount: parseAskAmount,
    parseSections: parseSections, mapSection: mapSection, SECTION_MAP: SECTION_MAP, TDS_CALC: TDS_CALC, TDS_WORDS: TDS_WORDS };
}
