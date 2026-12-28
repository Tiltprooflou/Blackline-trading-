// Deterministic market features. snapshot(tape, desk, i) may read bars 0..i and nothing later.
import { clamp, mean, sd, rankPct } from './util.js';
import { DESKS, px } from './instruments.js';
import { sessionAt } from './calendar.js';

const ord = (x) => (x >= 1080 ? x - 1440 : x);
export function aggregate(bars, k) { // k five-minute bars per bucket, aligned to the clock
  const out = []; let key = null, b = null;
  for (const x of bars) {
    const q = x.d + ':' + Math.floor((ord(x.min) + 1440) / (k * 5));
    if (q !== key) { key = q; b = { t: x.t, d: x.d, min: x.min, o: x.o, h: x.h, l: x.l, c: x.c, v: x.v, n: 1 }; out.push(b); }
    else { b.h = Math.max(b.h, x.h); b.l = Math.min(b.l, x.l); b.c = x.c; b.v += x.v; b.n++; }
  }
  return out;
}
export function atr(b, n = 14) { const s = b.slice(-n - 1); let t = 0; for (let i = 1; i < s.length; i++) t += Math.max(s[i].h, s[i - 1].c) - Math.min(s[i].l, s[i - 1].c); return s.length > 1 ? t / (s.length - 1) : 0; }

// Confirmed fractal pivots: a pivot is known only k bars after it prints.
export function swings(b, k = 2) {
  const out = [];
  for (let i = k; i < b.length - k; i++) {
    let hi = true, lo = true;
    for (let j = 1; j <= k; j++) { if (b[i].h <= b[i - j].h || b[i].h < b[i + j].h) hi = false; if (b[i].l >= b[i - j].l || b[i].l > b[i + j].l) lo = false; }
    if (hi) out.push({ i, p: b[i].h, k: 'H', min: b[i].min }); if (lo) out.push({ i, p: b[i].l, k: 'L', min: b[i].min });
  }
  return out;
}
// Trend from closes through the latest confirmed swing. `flip` marks a change of character.
export function structure(b, k = 2) {
  const s = swings(b, k); let dir = 0, ev = null, H = null, L = null, p = 0, prot = null; const hs = [], ls = [];
  for (let i = 0; i < b.length; i++) {
    while (p < s.length && s[p].i + k <= i) { const w = s[p++]; if (w.k === 'H') { H = { ...w, used: false }; hs.push(w); } else { L = { ...w, used: false }; ls.push(w); } }
    if (H && !H.used && b[i].c > H.p) { ev = { dir: 1, flip: dir === -1, level: H.p, ago: b.length - 1 - i }; dir = 1; H.used = true; prot = L; }
    if (L && !L.used && b[i].c < L.p) { ev = { dir: -1, flip: dir === 1, level: L.p, ago: b.length - 1 - i }; dir = -1; L.used = true; prot = H; }
  }
  return { dir, ev, protect: prot?.p ?? null, hs: hs.slice(-4), ls: ls.slice(-4), H: H?.p ?? null, L: L?.p ?? null };
}
// Three-bar gaps that are still open, plus those a close has inverted.
export function gaps(b, a, min) {
  const out = [];
  for (let i = 2; i < b.length; i++) {
    const up = b[i].l - b[i - 2].h, dn = b[i - 2].l - b[i].h, side = up > 0 ? 1 : dn > 0 ? -1 : 0; if (!side) continue;
    const size = Math.max(up, dn); if (size < min * a) continue;
    const lo = side > 0 ? b[i - 2].h : b[i].h, hi = side > 0 ? b[i].l : b[i - 2].l, body = Math.abs(b[i - 1].c - b[i - 1].o) / Math.max(1e-9, b[i - 1].h - b[i - 1].l);
    let inv = null, touch = 0, dead = false;
    for (let j = i + 1; j < b.length; j++) {
      if (inv === null) { if (side > 0 ? b[j].c < lo : b[j].c > hi) inv = j; else if (side > 0 ? b[j].l <= hi : b[j].h >= lo) touch++; }
      else if (side > 0 ? b[j].c > hi : b[j].c < lo) { dead = true; break; }
    }
    if (!dead) out.push({ side, lo, hi, size, body, ago: b.length - 1 - i, touch, inv: inv === null ? null : b.length - 1 - inv });
  }
  return out;
}
function profile(b, tick) { // volume by price, spread evenly over each bar's range
  if (b.length < 6) return null;
  const lo = Math.min(...b.map((x) => x.l)), hi = Math.max(...b.map((x) => x.h)), n = 40, w = Math.max(tick, (hi - lo) / n), v = new Float64Array(n + 1);
  for (const x of b) { const a = Math.floor((x.l - lo) / w), z = Math.min(n, Math.floor((x.h - lo) / w)); for (let q = a; q <= z; q++) v[q] += (x.v || 1) / (z - a + 1); }
  let poc = 0; for (let q = 1; q <= n; q++) if (v[q] > v[poc]) poc = q;
  const tot = v.reduce((x, y) => x + y, 0); let a = poc, z = poc, got = v[poc];
  while (got < 0.7 * tot && (a > 0 || z < n)) { const dn = a > 0 ? v[a - 1] : -1, up = z < n ? v[z + 1] : -1; if (up >= dn) got += v[++z]; else got += v[--a]; }
  return { poc: lo + (poc + 0.5) * w, val: lo + a * w, vah: lo + (z + 1) * w };
}
const range = (b) => (b.length ? { h: Math.max(...b.map((x) => x.h)), l: Math.min(...b.map((x) => x.l)) } : null);

// Bars grouped by trade date once per tape, so walk-forward tests stay fast.
const idx = new WeakMap();
function days(bars) { let m = idx.get(bars); if (!m) { m = new Map(); bars.forEach((b, i) => { const e = m.get(b.d); if (e) e[1] = i; else m.set(b.d, [i, i]); }); idx.set(bars, m); } return m; }

const rng_ = new WeakMap();
function adr(bars, map, keys, di) { // average range of the ten dates before this one
  let c = rng_.get(bars); if (!c) rng_.set(bars, (c = new Map())); const out = [];
  for (let q = Math.max(0, di - 10); q < di; q++) { const k = keys[q]; if (!c.has(k)) { const [a, z] = map.get(k); let h = -Infinity, l = Infinity; for (let j = a; j <= z; j++) { h = Math.max(h, bars[j].h); l = Math.min(l, bars[j].l); } c.set(k, h - l); } out.push(c.get(k)); }
  return out.length ? mean(out) : null;
}
export function snapshot(tape, key, i) {
  const D = DESKS[key], all = tape.m[key], cur = all[i], map = days(all), start = map.get(cur.d)[0];
  const w = all.slice(Math.max(0, i - 299), i + 1), day = all.slice(start, i + 1);
  const keys = [...map.keys()], di = keys.indexOf(cur.d), pr = di > 0 ? map.get(keys[di - 1]) : null, prev = pr ? all.slice(pr[0], pr[1] + 1) : [];
  const A = atr(w) || D.tick, m15 = aggregate(w, 3), m60 = aggregate(w, 12), A15 = atr(m15) || A;
  const win = (a, z) => day.filter((b) => ord(b.min) >= a && ord(b.min) < z);
  const or = win(570, 585), asia = range(win(-360, 120)), london = range(win(120, 480)), pd = range(prev), dr = range(day), orr = or.length === 3 ? range(or) : null, eve = range(win(-360, -300));
  let pv = 0, vv = 0, p2 = 0, cvd = 0; const cv = [];
  for (const b of day) { const tp = (b.h + b.l + b.c) / 3, q = b.v || 1; pv += tp * q; vv += q; p2 += tp * tp * q; cvd += b.dl ?? 0; cv.push(cvd); }
  const vwap = pv / vv, vsd = Math.sqrt(Math.max(0, p2 / vv - vwap * vwap)) || A;
  // Volume against the same five minutes on the previous twenty dates.
  const same = [], sameA = []; for (let q = di - 1; q >= 0 && same.length < 20; q--) { const [s, e] = map.get(keys[q]); let j = Math.min(e, s + (i - start)); while (j > s && ord(all[j].min) > ord(cur.min)) j--; while (j < e && ord(all[j].min) < ord(cur.min)) j++; if (all[j].min === cur.min) { same.push(all[j].v); if (j > 14) sameA.push(atr(all.slice(j - 14, j + 1))); } }
  const volZ = same.length > 4 && cur.v ? (cur.v - mean(same)) / (sd(same) || 1) : null;
  const r = w.slice(-24), net = Math.abs(r.at(-1).c - r[0].o), path = r.reduce((s, b) => s + (b.h - b.l), 0) || 1, er = net / path * 2.2;
  // Volatility is ranked against the same clock time on earlier dates, or every open would look volatile.
  let trs = sameA; if (trs.length < 6) { trs = []; for (let q = 14; q < w.length; q += 3) trs.push(atr(w.slice(Math.max(0, q - 14), q + 1))); }
  const atrPct = rankPct(trs, A), cl = w.slice(-20).map((b) => b.c), widths = []; for (let q = 20; q <= w.length; q += 2) widths.push(sd(w.slice(q - 20, q).map((b) => b.c)));
  const squeeze = rankPct(widths, sd(cl)), s5 = structure(w), s15 = structure(m15), s60 = structure(m60, 1);
  const label = er > 0.62 ? (r.at(-1).c > r[0].o ? 'trend up' : 'trend down') : atrPct > 0.85 ? 'volatile rotation' : squeeze < 0.25 ? 'compression' : 'balanced';
  // Named liquidity: resting orders are likely beyond these prices.
  const pools = [], add = (side, p, name, w0) => p && pools.push({ side, p, name, w: w0 });
  if (pd) { add('buy', pd.h, 'previous day high', 1); add('sell', pd.l, 'previous day low', 1); }
  if (asia && ord(cur.min) >= 120) { add('buy', asia.h, 'Asia high', 0.8); add('sell', asia.l, 'Asia low', 0.8); }
  if (london && ord(cur.min) >= 480) { add('buy', london.h, 'London high', 0.8); add('sell', london.l, 'London low', 0.8); }
  if (orr) { add('buy', orr.h, 'opening range high', 0.6); add('sell', orr.l, 'opening range low', 0.6); }
  if (eve && ord(cur.min) >= -290 && ord(cur.min) < 120) { add('buy', eve.h, 'first-hour high', 0.6); add('sell', eve.l, 'first-hour low', 0.6); }
  const sw = swings(w.slice(-90), 2);
  for (const k of ['H', 'L']) { const q = sw.filter((x) => x.k === k); for (let a = 1; a < q.length; a++) for (let b = 0; b < a; b++) if (Math.abs(q[a].p - q[b].p) < 0.12 * A && q[a].i - q[b].i > 4) { add(k === 'H' ? 'buy' : 'sell', k === 'H' ? Math.max(q[a].p, q[b].p) : Math.min(q[a].p, q[b].p), k === 'H' ? 'equal highs' : 'equal lows', 0.7); b = a; } }
  // A sweep trades through a pool and closes back inside; the pool must have existed before the sweep bar.
  const sweeps = [], tail = w.slice(-13);
  for (const p of pools) for (let j = 1; j < tail.length; j++) {
    const b = tail[j], before = tail[j - 1], over = p.side === 'buy' ? b.h - p.p : p.p - b.l; if (over <= 0) continue;
    if (p.side === 'buy' ? before.c >= p.p : before.c <= p.p) continue;
    let q = j; while (q < tail.length && (p.side === 'buy' ? tail[q].c >= p.p : tail[q].c <= p.p)) q++;
    if (q >= tail.length) break;
    const seg = tail.slice(j, q + 1), ext = p.side === 'buy' ? Math.max(...seg.map((x) => x.h)) : Math.min(...seg.map((x) => x.l)), after = tail.slice(q + 1);
    const held = after.every((x) => (p.side === 'buy' ? x.h <= ext : x.l >= ext));
    sweeps.push({ ...p, ext, depth: Math.abs(ext - p.p), outside: q - j, ago: tail.length - 1 - q, held, bar: tail[q], wick: p.side === 'buy' ? (b.h - Math.max(b.o, b.c)) / Math.max(D.tick, b.h - b.l) : (Math.min(b.o, b.c) - b.l) / Math.max(D.tick, b.h - b.l) }); break;
  }
  const l6 = w.slice(-6), flow = cur.dl === null ? null : { d1: cur.dl / (cur.v || 1), d6: l6.reduce((s, b) => s + b.dl, 0) / (l6.reduce((s, b) => s + b.v, 0) || 1), cvd, cv };
  const prevP = profile(prev, D.tick), curP = profile(day, D.tick);
  return {
    key, i, t: cur.t + 3e5, date: cur.d, min: (cur.min + 5) % 1440, session: sessionAt((cur.min + 5) % 1440), px: cur.c, tick: D.tick, A, A15, w, day, m15, cur,
    pd, pc: prev.at(-1)?.c ?? null, asia, london, orr, dr, eve, vwap, vsd, volZ, er, atrPct, squeeze, regime: label, s5, s15, s60, pools, sweeps, flow,
    g5: gaps(w.slice(-60), A, D.k.gapMin), g15: gaps(m15.slice(-48), A15, D.k.gapMin), prevP, curP, adr: adr(all, map, keys, di), posDay: dr ? clamp((cur.c - dr.l) / Math.max(D.tick, dr.h - dr.l)) : 0.5,
    zVwap: (cur.c - vwap) / vsd, days: di, hasVol: !!cur.v, real: tape.real,
  };
}
export const fmtPx = (s, v) => px(DESKS[s.key], v);
