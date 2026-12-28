// PineLab runtime: executes compiled Pine on supplied 1-minute data.
// Strict on purpose: array bounds, table bounds, missing history, unknown
// fields and division of semantics that differ from TradingView all throw.
const NYF = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' });
const offC = new Map(), UTCZ = new Set(['UTC', 'Etc/UTC', 'GMT']);
export function nyOff(t) { const k = Math.floor(t / 3600000); let v = offC.get(k); if (v === undefined) { const h = k * 3600000; const p = Object.fromEntries(NYF.formatToParts(h).map(x => [x.type, +x.value])); v = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - h; offC.set(k, v); } return v; }
export const nyParts = t => { const d = new Date(t + nyOff(t)); return { y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(), m: d.getUTCMinutes(), s: d.getUTCSeconds(), dow: d.getUTCDay() }; };
const local = (t, tz) => { if (tz === undefined || tz === 'America/New_York') return new Date(t + nyOff(t)); if (UTCZ.has(tz)) return new Date(t); throw new Error('timezone ' + tz); };
const isNa = x => x === null || x === undefined || (typeof x === 'number' && Number.isNaN(x));
export const TF = s => s === '' ? 0 : /^\d+$/.test(s) ? +s : s === 'D' || s === '1D' ? 1440 : (() => { throw new Error('timeframe ' + s); })();

// Aggregates 1-minute columns into session-aligned bars (CME session, 18:00 ET).
export function aggregate(m1, mins) {
  if (mins === 1) { m1.i0 ??= m1.t.map((_, i) => i); m1.i1 ??= m1.i0.map(i => i + 1); return m1; }
  m1.cache ??= {}; if (m1.cache[mins]) return m1.cache[mins];
  const o = { t: [], o: [], h: [], l: [], c: [], v: [], i0: [], i1: [] }; let key = null; const ms = mins * 60000;
  for (let i = 0; i < m1.t.length; i++) {
    const lt = m1.t[i] + nyOff(m1.t[i]); const ses = Math.floor((lt - 64800000) / 86400000) * 86400000 + 64800000; const k = ses + Math.floor((lt - ses) / ms) * ms;
    if (k !== key) { key = k; o.t.push(k - nyOff(m1.t[i])); o.o.push(m1.o[i]); o.h.push(m1.h[i]); o.l.push(m1.l[i]); o.c.push(m1.c[i]); o.v.push(m1.v[i]); o.i0.push(i); o.i1.push(i + 1); }
    else { const j = o.t.length - 1; if (m1.h[i] > o.h[j]) o.h[j] = m1.h[i]; if (m1.l[i] < o.l[j]) o.l[j] = m1.l[i]; o.c[j] = m1.c[i]; o.v[j] += m1.v[i]; o.i1[j] = i + 1; }
  }
  return m1.cache[mins] = o;
}
// The patterns TradingView documents: # and 0 digits, one comma rule, decimals, a trailing %.
export const numFmt = f => ['format.mintick', 'format.percent', 'format.volume'].includes(f) || /^[#0,]*[#0](\.[#0]+)?%?$/.test(f);
export function fmtNum(x, f, tick) {
  if (isNa(x)) return 'NaN'; if (typeof x === 'boolean') return String(x);
  if (f === undefined) return String(+(+x).toFixed(10)); if (f === 'format.mintick') { const d = (String(tick).split('.')[1] ?? '').length; return (Math.round(x / tick) * tick).toFixed(d); }
  if (!numFmt(f)) throw new Error(`RE10050 incorrect format used in str.tostring(): "${f}"`);
  const parts = f.split(';'); let p = parts[0]; if (parts.length > 1) { if (x < 0) { p = parts[1]; x = -x; const r = one(x, p.replace(/^[+-]/, '')); return (p[0] === '-' ? '-' : '') + r; } if (x === 0 && parts[2] !== undefined) return parts[2]; }
  const sg = /^\+/.test(p) ? '+' : ''; return sg + one(x, p.replace(/^\+/, ''));
  function one(v, q) { const m = /^([#0,]*)(?:\.([#0]*))?(.*)$/.exec(q); const fd = m[2] ?? ''; const min = (fd.match(/0/g) ?? []).length; let s = Math.abs(v).toFixed(fd.length); if (fd.length) { let [a, b] = s.split('.'); while (b.length > min && b.endsWith('0')) b = b.slice(0, -1); s = b ? a + '.' + b : a; } return (v < 0 && +s !== 0 ? '-' : '') + s + m[3]; }
}

export function run(compiled, opt) {
  // opt: { data:{sym:{m1,root,tick,ptv,desc}}, symbol, tf, inputs, realtime:{from,steps}, onBar, checkEq }
  const sym = opt.data[opt.symbol]; const chartMin = TF(opt.tf ?? '5'); const inputs = opt.inputs ?? {}; const usedInputs = new Set();
  const R = { inputs: [], alerts: [], conds: [], plots: {}, labels: 0, naEq: new Map(), loops: 0, maxLoops: 0, tables: [], errors: [], orders: [], bars: 0, live: { label: new Set(), line: new Set(), box: new Set() }, maxLive: { label: 0, line: 0, box: 0 }, maxText: 0 };
  let id = 0, loop = 0, rt = false, confirmed = true, tickNo = 0, lastBar = 0, curC = null;
  const fail = (m, k) => { const l = compiled.siteLines[k]; throw new Error(`${m}${l ? ` (line ${l})` : ''} at bar ${curC?.bar}`); };
  const mkCtx = (name, tf) => { const s = opt.data[name]; const b = aggregate(s.m1, tf); return { name, s, tf, b, bar: 0, n: b.t.length }; };
  const chart = mkCtx(opt.symbol, chartMin); if (opt.from) chart.from = opt.from;
  const broker = { pos: 0, avg: 0, entryBar: -1, pend: [], exits: [], qty: 1, trades: [] };
  const V = {
    open: c => c.b.o[c.bar], high: c => c.b.h[c.bar], low: c => c.b.l[c.bar], close: c => c.b.c[c.bar], volume: c => c.b.v[c.bar], time: c => c.b.t[c.bar], time_close: c => c.b.t[c.bar] + c.tf * 60000, bar_index: c => c.bar - (c.from ?? 0),
    hl2: c => (c.b.h[c.bar] + c.b.l[c.bar]) / 2, last_bar_index: c => c.n - 1,
    'syminfo.mintick': c => c.s.tick, 'syminfo.root': c => c.s.root, 'syminfo.pointvalue': c => c.s.ptv, 'syminfo.tickerid': c => c.name, 'syminfo.ticker': c => c.name.split(':').pop(), 'syminfo.description': c => c.s.desc ?? c.name,
    'timeframe.period': c => String(c.tf), 'timeframe.isintraday': c => c.tf < 1440, 'barstate.isconfirmed': () => confirmed, 'barstate.islast': c => c.bar >= c.n - 1 || rt, 'barstate.isnew': () => tickNo === 0, 'barstate.isrealtime': () => rt, 'barstate.ishistory': () => !rt, 'barstate.isfirst': c => c.bar === (c.from ?? 0),
    'strategy.position_size': () => broker.pos * broker.qty, 'strategy.opentrades': () => broker.pos ? 1 : 0,
  };
  const CONSTNS = /^(color|size|label|line|text|position|xloc|yloc|extend|format|location|shape|plot|display|barmerge|alert|strategy|font|table|order|currency|scale|hline|session)\./;
  const HEX = { 'color.white': '#FFFFFF', 'color.black': '#000000' };
  const st = (s, k, f) => s[k] ??= f(); const na = NaN;
  const naSite = l => { R.naEq.set(l, (R.naEq.get(l) ?? 0) + 1); };
  const EQ = (a, b, l) => { if (isNa(a) || isNa(b)) { naSite(l); return false; } return a === b; };
  const F = (o, n, l) => { if (o === null || o === undefined || (typeof o === 'number')) throw new Error(`field '${n}' read on na object (line ${l}) at bar ${curC?.bar}`); return o[n]; };
  const W = (o, n, l) => { if (o === null || o === undefined || typeof o === 'number') throw new Error(`field '${n}' written on na object (line ${l}) at bar ${curC?.bar}`); return o; };
  const REC = (s, k, bar, v) => { (s[k] ??= { a: [], b0: bar }).a[bar - s[k].b0] = v; };
  const DEF = [NaN, false, null];
  const H = (h, bar, off, d, l) => { if (isNa(off)) return DEF[d]; if (off < 0) throw new Error(`negative history offset (line ${l})`); if (!h) return DEF[d]; const i = bar - off - h.b0; if (i < 0) return DEF[d]; const v = h.a[i]; if (v === undefined) throw new Error(`history gap: value was not computed ${off} bars back (line ${l}) at bar ${bar}`); return v; };
  const HX = (s, k, bar, v, off, d) => { REC(s, k, bar, v); return H(s[k], bar, off, d); };
  const L = () => { loop++; if (loop > 5e6) throw new Error('loop budget exceeded'); return true; };
  const NEW = (t, o) => o;
  const arrChk = (a, k) => { if (!Array.isArray(a)) fail('array method on na', k); return a; };
  const inp = (kind, c, s, k, a) => {
    let rec = s[k]; if (!rec) { const key = a.title || `${a.group}/${a.inline}`; let v = a.defval; if (key in inputs) { v = inputs[key]; usedInputs.add(key); if (a.options && !a.options.includes(v)) throw new Error(`input '${key}' has no option '${v}'`); if (a.minval !== undefined && v < a.minval) throw new Error(`input '${key}' below minval`); if (a.maxval !== undefined && v > a.maxval) throw new Error(`input '${key}' above maxval`); }
      if (a.options && !a.options.includes(a.defval)) throw new Error(`input '${key}' default not in options`); rec = s[k] = { v }; if (a.title && R.inputs.some(x => x.title === a.title && x.group === a.group)) throw new Error(`duplicate input title '${a.title}'`); R.inputs.push({ kind, ...a }); }
    return rec.v; };
  const CAP = { label: 'max_labels_count', line: 'max_lines_count', box: 'max_boxes_count' };
  const track = (kind, o) => { const cap = R.decl?.[CAP[kind]] ?? 50; if (objs[kind].size >= cap) { const old = objs[kind].keys().next().value; objs[kind].delete(old); R.live[kind].delete(old); } R.live[kind].add(o.id); R.maxLive[kind] = Math.max(R.maxLive[kind], R.live[kind].size); objs[kind].set(o.id, o); return o; };
  const objs = { label: new Map(), line: new Map(), box: new Map() }; R.objs = objs;
  const del = kind => (c, s, k, o) => { if (isNa(o)) return; if (!R.live[kind].delete(o.id)) { /* already collected */ } objs[kind].delete(o.id); };
  const srcOk = (x, k) => { if (Array.isArray(x)) fail('array where number expected', k); return x; };
  const B = {
    vp: {},
    v(c, n) { const f = V[n]; if (f) return f(c); if (HEX[n]) return HEX[n]; if (CONSTNS.test(n)) return n; throw new Error('unsupported variable ' + n); },
    h(c, n, i) { if (i < 0) throw new Error('negative offset'); const b = c.bar - i; if (b < (c.from ?? 0)) return NaN; const k = c.bar; c.bar = b; const v = V[n](c); c.bar = k; return v; },
    arr(n, v) { return new Array(n).fill(v); },
    na: (c, s, k, x) => isNa(x), nz: (c, s, k, x, r = 0) => isNa(x) ? r : x, int: (c, s, k, x) => isNa(x) ? NaN : Math.trunc(x), float: (c, s, k, x) => x,
    math_abs: (c, s, k, x) => Math.abs(x), math_max: (c, s, k, ...a) => Math.max(...a), math_min: (c, s, k, ...a) => Math.min(...a), math_floor: (c, s, k, x) => Math.floor(x), math_ceil: (c, s, k, x) => Math.ceil(x), math_sqrt: (c, s, k, x) => Math.sqrt(x), math_exp: (c, s, k, x) => Math.exp(x), math_round: (c, s, k, x, p) => p === undefined ? Math.round(x) : Math.round(x * 10 ** p) / 10 ** p,
    math_sum: (c, s, k, x, n) => { const q = st(s, k, () => ({ a: [] })); if (!isNa(x)) q.a.push(x); if (q.a.length > n) q.a.shift(); return q.a.length < n ? NaN : q.a.reduce((p, y) => p + y, 0); },
    ta_sma: (c, s, k, x, n) => { const q = st(s, k, () => ({ a: [] })); q.a.push(x); if (q.a.length > n) q.a.shift(); return q.a.length < n ? NaN : q.a.reduce((p, y) => p + y, 0) / n; },
    ta_stdev: (c, s, k, x, n) => { const q = st(s, k, () => ({ a: [] })); q.a.push(x); if (q.a.length > n) q.a.shift(); if (q.a.length < n) return NaN; const m = q.a.reduce((p, y) => p + y, 0) / n; return Math.sqrt(q.a.reduce((p, y) => p + (y - m) ** 2, 0) / n); },
    ta_ema: (c, s, k, x, n) => { const q = st(s, k, () => ({ v: NaN, a: [] })); if (isNa(x)) return q.v; if (isNa(q.v)) { q.a.push(x); if (q.a.length >= n) { q.v = q.a.reduce((p, y) => p + y, 0) / n; q.a = []; } } else q.v += 2 / (n + 1) * (x - q.v); return q.v; },
    ta_rma: (c, s, k, x, n) => { const q = st(s, k, () => ({ v: NaN, a: [] })); if (isNa(x)) return q.v; if (isNa(q.v)) { q.a.push(x); if (q.a.length >= n) { q.v = q.a.reduce((p, y) => p + y, 0) / n; q.a = []; } } else q.v += (x - q.v) / n; return q.v; },
    ta_atr: (c, s, k, n) => { const b = c.b, i = c.bar; const pc = i > (c.from ?? 0) ? b.c[i - 1] : NaN; const tr = isNa(pc) ? b.h[i] - b.l[i] : Math.max(b.h[i] - b.l[i], Math.abs(b.h[i] - pc), Math.abs(b.l[i] - pc)); return B.ta_rma(c, s, k, tr, n); },
    ta_cum: (c, s, k, x) => { const q = st(s, k, () => ({ v: 0 })); if (!isNa(x)) q.v += x; return q.v; },
    ta_highest: (c, s, k, x, n) => { const q = st(s, k, () => ({ a: [] })); q.a.push(srcOk(x, k)); if (q.a.length > n) q.a.shift(); return q.a.length < n ? NaN : Math.max(...q.a.map(y => isNa(y) ? -Infinity : y)); },
    ta_lowest: (c, s, k, x, n) => { const q = st(s, k, () => ({ a: [] })); q.a.push(srcOk(x, k)); if (q.a.length > n) q.a.shift(); return q.a.length < n ? NaN : Math.min(...q.a.map(y => isNa(y) ? Infinity : y)); },
    ta_barssince: (c, s, k, x) => { const q = st(s, k, () => ({ v: NaN })); q.v = x ? 0 : q.v + 1; return q.v; },
    ta_pivothigh: (c, s, k, a, b2, d) => piv(c, s, k, a, b2, d, 1), ta_pivotlow: (c, s, k, a, b2, d) => piv(c, s, k, a, b2, d, -1),
    hour: (c, s, k, t, tz) => local(t, tz).getUTCHours(), minute: (c, s, k, t, tz) => local(t, tz).getUTCMinutes(), dayofmonth: (c, s, k, t, tz) => local(t, tz).getUTCDate(),
    weekofyear: (c, s, k, t, tz) => { const d = local(t, tz); const u = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())); const dn = u.getUTCDay() || 7; u.setUTCDate(u.getUTCDate() + 4 - dn); return Math.ceil(((u - Date.UTC(u.getUTCFullYear(), 0, 1)) / 86400000 + 1) / 7); },
    timestamp: (c, s, k, d) => { const u = Date.parse(d + 'Z'); return u; },
    timeframe_in_seconds: (c, s, k, t) => (t === undefined ? c.tf : TF(t)) * 60, syminfo_ticker: (c, s, k, x) => x.split(':').pop(),
    runtime_error: (c, s, k, m) => { throw new Error('runtime.error: ' + m); },
    str_tostring: (c, s, k, x, f) => typeof x === 'string' ? x : fmtNum(x, f, c.s.tick),
    str_format_time: (c, s, k, t, f, tz) => { const d = local(t, tz); const p = (x, n = 2) => String(x).padStart(n, '0'); return f.replace(/yyyy|yy|MM|dd|HH|mm|ss/g, z => ({ yyyy: p(d.getUTCFullYear(), 4), yy: p(d.getUTCFullYear() % 100), MM: p(d.getUTCMonth() + 1), dd: p(d.getUTCDate()), HH: p(d.getUTCHours()), mm: p(d.getUTCMinutes()), ss: p(d.getUTCSeconds()) })[z]); },
    str_length: (c, s, k, x) => x.length, str_lower: (c, s, k, x) => x.toLowerCase(), str_upper: (c, s, k, x) => x.toUpperCase(), str_repeat: (c, s, k, x, n, sep = '') => Array(n).fill(x).join(sep), str_replace: (c, s, k, x, a, b, n = 0) => { const q = x.split(a); return n + 1 < q.length ? q.slice(0, n + 1).join(a) + b + q.slice(n + 1).join(a) : x; }, str_replace_all: (c, s, k, x, a, b) => x.split(a).join(b), str_startswith: (c, s, k, a, b) => a.startsWith(b), str_split: (c, s, k, x, sep) => x.split(sep), str_substring: (c, s, k, x, a, b) => { if (a < 0 || (b !== undefined && b < a)) fail('substring range', k); return x.substring(a, b); }, str_trim: (c, s, k, x) => x.trim(), str_tonumber: (c, s, k, x) => { const v = x.trim() === '' ? NaN : Number(x); return v; }, str_contains: (c, s, k, x, y) => x.includes(y),
    array_get: (c, s, k, a, i) => { arrChk(a, k); if (!(i >= 0 && i < a.length)) fail(`array.get index ${i} of ${a.length}`, k); return a[i]; }, array_set: (c, s, k, a, i, v) => { arrChk(a, k); if (!(i >= 0 && i < a.length)) fail(`array.set index ${i} of ${a.length}`, k); a[i] = v; },
    array_join: (c, s, k, a, sep = '') => arrChk(a, k).map(x => isNa(x) ? 'NaN' : String(x)).join(sep),
    array_push: (c, s, k, a, v) => { arrChk(a, k).push(v); }, array_unshift: (c, s, k, a, v) => { arrChk(a, k).unshift(v); }, array_pop: (c, s, k, a) => { if (!arrChk(a, k).length) fail('pop on empty array', k); return a.pop(); }, array_shift: (c, s, k, a) => { if (!arrChk(a, k).length) fail('shift on empty array', k); return a.shift(); }, array_first: (c, s, k, a) => { if (!arrChk(a, k).length) fail('first on empty array', k); return a[0]; }, array_last: (c, s, k, a) => { if (!arrChk(a, k).length) fail('last on empty array', k); return a[a.length - 1]; },
    array_remove: (c, s, k, a, i) => { arrChk(a, k); if (!(i >= 0 && i < a.length)) fail(`array.remove index ${i} of ${a.length}`, k); return a.splice(i, 1)[0]; }, array_clear: (c, s, k, a) => { arrChk(a, k).length = 0; }, array_size: (c, s, k, a) => arrChk(a, k).length, array_sum: (c, s, k, a) => a.reduce((p, x) => p + (isNa(x) ? 0 : x), 0), array_max: (c, s, k, a, n = 0) => a.length ? [...a].sort((x, y) => y - x)[n] : NaN, array_from: (c, s, k, ...a) => a, array_sort_indices: (c, s, k, a, o) => arrChk(a, k).map((_, i) => i).sort((x, y) => (o === 'order.descending' ? -1 : 1) * (a[x] < a[y] ? -1 : a[x] > a[y] ? 1 : x - y)), array_includes: (c, s, k, a, v) => arrChk(a, k).includes(v),
    color_new: (c, s, k, x, t) => { if (isNa(x)) return x; if (t < 0 || t > 100) fail(`transparency ${t}`, k); const h = x.replace('#', '').slice(0, 6); return '#' + h + Math.round(255 * (1 - t / 100)).toString(16).padStart(2, '0').toUpperCase(); },
    alertcondition: (c, s, k, a) => { if (a.condition) R.conds.push({ bar: c.bar, title: a.title }); }, alert: (c, s, k, m, f) => { if (m.length > 4096) fail('alert message too long', k); R.alerts.push({ bar: c.bar, t: c.b.t[c.bar], msg: m, freq: f, rt, tick: tickNo, confirmed }); },
    plot: (c, s, k, a) => { const p = R.plots[k] ??= { title: a.title, style: a.style, v: [], col: [], w: a.linewidth }; p.v[c.bar] = a.series; p.col[c.bar] = a.color; return k; }, bgcolor: (c, s, k, a) => { const p = R.plots[k] ??= { title: 'bg', bg: true, col: [] }; p.col[c.bar] = a.color; },
    label_new: (c, s, k, a) => { R.labels++; R.maxText = Math.max(R.maxText, (a.text ?? '').length); if ((a.text ?? '').length > 4096) fail('label text too long', k); if (isNa(a.x) || isNa(a.y) && !String(a.yloc).includes('bar')) fail('label at na', k); return track('label', { id: ++id, bar: c.bar, ...a }); }, line_new: (c, s, k, a) => track('line', { id: ++id, bar: c.bar, ...a }), box_new: (c, s, k, a) => track('box', { id: ++id, bar: c.bar, ...a }),
    ...Object.fromEntries(['text', 'size', 'style', 'color', 'textcolor', 'tooltip', 'text_formatting'].map(f => ['label_set_' + f, (c, s, k, o, v) => { const q = isNa(o) ? null : objs.label.get(o.id); if (q) q[f] = v; }])), label_get_text: (c, s, k, o) => isNa(o) ? '' : objs.label.get(o.id)?.text ?? '',
    label_delete: del('label'), line_delete: del('line'), box_delete: del('box'),
    table_new: (c, s, k, a) => { const t = { id: ++id, ...a, cells: {}, merges: [] }; R.tables.push(t); return { tid: R.tables.length - 1 }; },
    table_cell: (c, s, k, a) => { const t = R.tables[a.table_id.tid]; if (a.column < 0 || a.column >= t.columns || a.row < 0 || a.row >= t.rows) fail(`table cell ${a.column},${a.row} outside ${t.columns}x${t.rows}`, k); for (const m of t.merges) if (a.column >= m[0] && a.column <= m[2] && a.row >= m[1] && a.row <= m[3] && !(a.column === m[0] && a.row === m[1])) { m.dirty = true; } t.cells[a.column + ',' + a.row] = a; },
    table_merge_cells: (c, s, k, a) => { const t = R.tables[a.table_id.tid]; const m = [a.start_column, a.start_row, a.end_column, a.end_row]; if (m[2] >= t.columns || m[3] >= t.rows) fail('merge outside table', k); for (const q of t.merges) { const same = q.join() === m.join(); if (!same && !(m[0] > q[2] || m[2] < q[0] || m[1] > q[3] || m[3] < q[1])) fail('overlapping merge', k); if (same) return; } t.merges.push(m); },
    table_clear: () => {},
    indicator: (c, s, k, a) => { R.decl = a; }, strategy: (c, s, k, a) => { R.decl = a; R.strategy = true; },
    strategy_entry: (c, s, k, a) => { broker.pend.push({ bar: c.bar, ...a }); }, strategy_exit: (c, s, k, a) => { broker.exits = [{ bar: c.bar, ...a }]; }, strategy_close: (c, s, k, a) => { broker.pend.push({ bar: c.bar, close: true }); }, strategy_opentrades_entry_bar_index: () => broker.entryBar,
    request_security: (c, s, k, a, fn, n) => { const none = n ? Array(n).fill(null) : null; const sy = opt.data[a.symbol]; if (!sy) { if (a.ignore_invalid_symbol) return none; throw new Error('unknown symbol ' + a.symbol); } const key = 'rs' + k; let r = reqs[key]; if (!r) { const q = mkCtx(a.symbol, TF(a.timeframe)); const s2 = {}; const out = new Array(q.n); const keep = curC; for (let i = 0; i < q.n; i++) { q.bar = i; curC = q; out[i] = fn(q, s2); } curC = keep; r = reqs[key] = { q, out, p: 0 }; }
      const on = a.lookahead === 'barmerge.lookahead_on'; const t = c.b.t[c.bar]; const te = on ? t : t + c.tf * 60000; let p = lastTc(r, c) ; const T = r.q.b.t; while (p + 1 < T.length && (on ? T[p + 1] <= t : T[p + 1] + r.q.tf * 60000 <= te)) p++; r.p = p; r.at = c.bar; if (rt && a.symbol !== chart.name && tickNo < (opt.realtime?.late ?? 0) && r.q.tf === c.tf) p--; if (p < 0 || T[p] > t) return none; return r.out[p]; },
    request_security_lower_tf: (c, s, k, a, fn, n) => { const ltf = TF(a.timeframe); const naT = () => n ? Array(n).fill(null) : null; if (ltf > c.tf) { if (a.ignore_invalid_timeframe) return naT(); throw new Error('lower tf above chart tf'); } const sy = opt.data[a.symbol]; if (!sy) return a.ignore_invalid_symbol ? naT() : fail('unknown symbol', k); const q = reqs['ltf' + a.symbol + ltf] ??= { c: mkCtx(a.symbol, ltf), p: 0 }; const T = q.c.b.t; const t0 = c.b.t[c.bar], t1 = t0 + c.tf * 60000; let i = lb(T, t0); const lim = opt.ltfFrom; const cols = Array.from({ length: n || 1 }, () => []); if (lim !== undefined && t0 < lim) return n ? cols : cols[0]; for (; i < T.length && T[i] < t1; i++) { q.c.bar = i; const v = fn(q.c, {}); if (n) v.forEach((x, j) => cols[j].push(x)); else cols[0].push(v); } return n ? cols : cols[0]; },
  };
  const lb = (T, t) => { let a = 0, b = T.length; while (a < b) { const m = (a + b) >> 1; if (T[m] < t) a = m + 1; else b = m; } return a; };
  const lastTc = (r, c) => r.at !== undefined && r.at <= c.bar ? r.p : -1;
  for (const k of ['bool', 'float', 'int', 'string', 'timeframe', 'symbol', 'time', 'color', 'source', 'text_area']) B['input_' + k] = (c, s, key, a) => inp(k, c, s, key, a);
  function piv(c, s, k, a, b2, d, dir) { let src = a, l = b2, r = d; if (d === undefined) { l = a; r = b2; src = dir > 0 ? c.b.h[c.bar] : c.b.l[c.bar]; } const q = st(s, k, () => ({ a: [] })); q.a.push(src); const n = l + r + 1; if (q.a.length > n) q.a.shift(); if (q.a.length < n) return NaN; const m = q.a[l]; for (let i = 0; i < n; i++) if (i !== l && (dir > 0 ? (i < l ? q.a[i] > m : q.a[i] >= m) : (i < l ? q.a[i] < m : q.a[i] <= m))) return NaN; return m; }
  let reqs = {};
  const mod = new Function('$B', '$EQ', '$F', '$W', '$R', '$H', '$HX', '$L', '$new', '$K', compiled.code)(B, EQ, F, W, REC, H, HX, L, NEW, (s, k) => s[k] ??= {});
  // Minimal broker: market fills at next open, stop before target inside a bar.
  function fills(i) { const b = chart.b; for (const p of broker.pend) { if (p.close) { if (broker.pos) { broker.trades.push({ in: broker.entryBar, out: i, why: 'close' }); broker.pos = 0; broker.exits = []; } } else if (!broker.pos) { broker.pos = p.direction === 'strategy.long' ? 1 : -1; broker.avg = b.o[i]; broker.entryBar = i; } } broker.pend = []; if (broker.pos && broker.exits[0]) { const e = broker.exits[0], d = broker.pos; if (!isNa(e.stop) && (d > 0 ? b.l[i] <= e.stop : b.h[i] >= e.stop)) { broker.trades.push({ in: broker.entryBar, out: i, why: 'stop' }); broker.pos = 0; broker.exits = []; } else if (e.limit !== undefined && !isNa(e.limit) && (d > 0 ? b.h[i] >= e.limit : b.l[i] <= e.limit)) { broker.trades.push({ in: broker.entryBar, out: i, why: 'limit' }); broker.pos = 0; broker.exits = []; } } }
  R.broker = broker; let G = {}; const end = Math.min(chart.n, opt.to ?? chart.n); chart.n = end;
  const rtFrom = opt.realtime?.from ?? Infinity;
  for (let i = opt.from ?? 0; i < end; i++) {
    curC = chart; chart.bar = i; if (R.strategy) fills(i);
    if (i >= rtFrom) {
      // Realtime: replay the bar tick by tick with rollback, as TradingView does.
      rt = true; const snap = structuredClone(G); const copy = o => new Map([...o].map(([k, v]) => [k, { ...v }])); const snapO = {}, snapL = {}; for (const k in objs) { snapO[k] = copy(objs[k]); snapL[k] = new Set(R.live[k]); } const b = chart.b, i0 = b.i0[i], i1 = b.i1[i], m = chart.s.m1; const full = { h: b.h[i], l: b.l[i], c: b.c[i], v: b.v[i] }; const steps = []; let hh = -Infinity, ll = Infinity, vv = 0; for (let j = i0; j < i1; j++) { for (const [px, f] of [[m.o[j], 0.25], [m.h[j], 0.25], [m.l[j], 0.25], [m.c[j], 0.25]]) { hh = Math.max(hh, px); ll = Math.min(ll, px); vv += m.v[j] * f; steps.push([hh, ll, px, vv]); } }
      steps.forEach(([h, l, c, v], z) => { tickNo = z; confirmed = z === steps.length - 1; G = z ? structuredClone(snap) : G; if (z) for (const k in objs) { objs[k] = copy(snapO[k]); R.live[k] = new Set(snapL[k]); } if (confirmed) Object.assign(b, {}); b.h[i] = confirmed ? full.h : h; b.l[i] = confirmed ? full.l : l; b.c[i] = confirmed ? full.c : c; b.v[i] = confirmed ? full.v : v; loop = 0; mod.bind(G); mod.main(chart, G); });
      tickNo = 0; confirmed = true;
    } else { loop = 0; mod.bind(G); mod.main(chart, G); }
    if (loop > R.maxLoops) R.maxLoops = loop; R.bars++;
    if (opt.onBar) opt.onBar(i, n => mod.glob(n), chart, R);
    if (i % 400 === 399) prune(G, i);
  }
  for (const k of Object.keys(inputs)) if (!usedInputs.has(k)) throw new Error(`test set unknown input '${k}'`);
  R.get = n => mod.glob(n); R.chart = chart; return R;
  // Keep only the last max_bars_back values of each history buffer (500).
  function prune(s, bar, seen = new Set()) { if (!s || typeof s !== 'object' || seen.has(s)) return; seen.add(s); for (const k in s) { const v = s[k]; if (v && typeof v === 'object') { if (/^[hx]\d+$/.test(k) && Array.isArray(v.a)) { const cut = bar - 520 - v.b0; if (cut > 0) { v.a.splice(0, cut); v.b0 += cut; } } else if (/^k\d+$/.test(k)) prune(v, bar, seen); } } }
}
