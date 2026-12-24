// Order-flow engine: stores the book history and the tape, and looks for patterns.
// No DOM in here, so it can be tested in Node.
//
// Prices are integer level indexes; price = index * tick.
// side: +1 = a buyer hit the ask, -1 = a seller hit the bid.
const MAX_COLS = 7200; // 30 minutes of 250 ms columns
const MAX_TRADES = 80000;

export function lowerBound(arr, t) { // first position whose .t >= t
  let a = 0, b = arr.length;
  while (a < b) { const m = (a + b) >> 1; if (arr[m].t < t) a = m + 1; else b = m; }
  return a;
}
export function quantile(values, q) {
  if (!values.length) return 0;
  const s = Float64Array.from(values).sort();
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
}

export class Store {
  constructor(tick) {
    this.tick = tick;
    this.cols = [];   // { t, bb, ba, lo, s, cvd, vwap }
    this.trades = []; // { t, i, q, side }
    this.events = []; // { t, i, side, type, info }
    this.cvd = 0; this.pv = 0; this.vol = 0;
    this.det = new Detector(this);
  }
  get last() { return this.cols[this.cols.length - 1] || null; }

  // One time step: the visible book plus the trades since the previous step.
  add(t, bb, ba, lo, s, trades = [], detect = true, exact = null) {
    const prev = this.last;
    if (prev && t < prev.t) t = prev.t;
    const tr = [];
    for (const [i, q, side, at, px] of trades) {
      const x = { t: Math.max(prev ? prev.t : -Infinity, Math.min(t, at ?? t)), i, q, side, px: px ?? i * this.tick };
      tr.push(x); this.trades.push(x);
      this.cvd += side * q; this.vol += q; this.pv += i * q;
    }
    const col = { t, bb, ba, lo, bid: exact?.bid ?? bb * this.tick, ask: exact?.ask ?? ba * this.tick, s: s instanceof Float32Array ? s : Float32Array.from(s), cvd: this.cvd, vwap: this.vol ? this.pv / this.vol : null };
    this.cols.push(col);
    if (this.cols.length > MAX_COLS + 400) this.cols.splice(0, this.cols.length - MAX_COLS);
    if (this.trades.length > MAX_TRADES + 4000) this.trades.splice(0, this.trades.length - MAX_TRADES);
    const found = detect ? this.det.run(prev, col, tr) : [];
    if (found.length) { this.events.push(...found); if (this.events.length > 500) this.events.splice(0, 100); }
    return found;
  }
  colAt(t) { // the book as it stood at time t
    const k = lowerBound(this.cols, t + 1) - 1;
    return k >= 0 ? this.cols[k] : null;
  }
  tradesIn(t0, t1) { return this.trades.slice(lowerBound(this.trades, t0), lowerBound(this.trades, t1)); }
}

export const sizeAt = (col, i) => { const k = i - col.lo; return k >= 0 && k < col.s.length ? col.s[k] : 0; };

// Share of size resting on the bid within `n` levels of the touch, 0..1.
export function imbalance(col, n = 10) {
  let b = 0, a = 0;
  for (let j = 0; j < n; j++) { b += sizeAt(col, col.bb - j); a += sizeAt(col, col.ba + j); }
  return b + a ? b / (b + a) : 0.5;
}

// Describes what just happened in the book and tape. Thresholds adapt to each
// market's own recent activity. None of this forecasts price.
export class Detector {
  constructor(store) {
    this.st = store; this.quiet = new Map(); this.hitVol = []; this.hitSpan = []; this.sizes = [];
    this.big = Infinity; this.n = 0; this.lv = new Map(); this.win = []; this.net = [];
  }
  fire(out, t, i, side, type, info, wait, key = type + side) {
    if (t - (this.quiet.get(key) ?? -Infinity) < wait) return;
    this.quiet.set(key, t);
    out.push({ t, i, side, type, info });
  }
  run(prev, col, tr) {
    const out = [], t = col.t;
    this.n++;

    // Large print: bigger than 99.8% of recent prints.
    for (const x of tr) if (x.q > this.big && this.sizes.length >= 300) this.fire(out, t, x.i, x.side, 'Large print', { q: x.q }, 3000, 'lp');
    for (const x of tr) this.sizes.push(x.q);
    if (this.sizes.length > 2500) this.sizes.splice(0, this.sizes.length - 2000);
    if (this.n % 20 === 0) this.big = quantile(this.sizes, 0.998);

    // Sweep: one side takes several levels at once with unusual volume.
    let vol = 0, span = 0;
    for (const side of [1, -1]) {
      const x = tr.filter((r) => r.side === side);
      if (!x.length) continue;
      let lo = Infinity, hi = -Infinity, q = 0;
      for (const r of x) { q += r.q; if (r.i < lo) lo = r.i; if (r.i > hi) hi = r.i; }
      const sp = hi - lo + 1;
      if (this.hitVol.length >= 100 && sp >= Math.max(3, this.spanCut) && q >= this.volCut)
        this.fire(out, t, side > 0 ? hi : lo, side, 'Sweep', { q, levels: sp }, 4000);
      vol = Math.max(vol, q); span = Math.max(span, sp);
    }
    if (tr.length) { this.hitVol.push(vol); this.hitSpan.push(span); }
    if (this.hitVol.length > 700) { this.hitVol.splice(0, 100); this.hitSpan.splice(0, 100); }
    if (this.n % 20 === 0) { this.volCut = quantile(this.hitVol, 0.95); this.spanCut = quantile(this.hitSpan, 0.97); }

    // Iceberg: a level keeps trading far more than it ever shows, and keeps refilling.
    for (const x of tr) {
      const key = x.i * 2 + (x.side > 0 ? 1 : 0);
      let l = this.lv.get(key);
      if (!l || t - l.t0 > 20000) this.lv.set(key, (l = { q: 0, max: prev ? sizeAt(prev, x.i) : 0, refills: 0, t, t0: t, i: x.i, side: x.side, touched: 0 }));
      l.q += x.q; l.t = t; l.touched += x.q;
    }
    for (const [key, l] of this.lv) {
      if (t - l.t > 20000 || (l.side > 0 ? col.bb >= l.i : col.ba <= l.i)) { this.lv.delete(key); continue; }
      const shown = sizeAt(col, l.i), before = prev ? sizeAt(prev, l.i) : 0;
      if (l.touched && shown >= before - l.touched * 0.35 && l.touched >= before * 0.25) l.refills++;
      l.touched = 0;
      l.max = Math.max(l.max, shown);
      if (l.refills >= 4 && l.max > 0 && l.q > l.max * 4) {
        this.fire(out, t, l.i, -l.side, 'Iceberg', { q: l.q, shown: l.max }, 15000, 'ice' + key);
        this.lv.delete(key);
      }
    }

    // Absorption: heavy one-sided trading over 10 s that fails to move the price.
    let d = 0;
    for (const x of tr) d += x.side * x.q;
    this.win.push({ t, d, mid: (col.bb + col.ba) / 2 });
    while (this.win[0].t < t - 10000) this.win.shift();
    if (this.n % 4 === 0) {
      const net = this.win.reduce((s, w) => s + w.d, 0), move = (col.bb + col.ba) / 2 - this.win[0].mid, side = Math.sign(net);
      if (this.net.length >= 60 && Math.abs(net) > quantile(this.net, 0.95) && move * side <= 0)
        this.fire(out, t, side > 0 ? col.ba : col.bb, -side, 'Absorption', { q: Math.abs(net) }, 15000);
      this.net.push(Math.abs(net));
      if (this.net.length > 400) this.net.shift();
    }

    // Pulled order: a large resting level near the price is cancelled, not traded.
    if (prev && col.t - prev.t < 2000) {
      const near = [];
      for (let j = 0; j < 25; j++) near.push(sizeAt(prev, prev.bb - j), sizeAt(prev, prev.ba + j));
      const typical = quantile(near.filter((x) => x > 0), 0.5);
      if (typical) for (let j = 0; j < 15; j++) for (const [i, side] of [[prev.bb - j, 1], [prev.ba + j, -1]]) {
        const was = sizeAt(prev, i), drop = was - sizeAt(col, i);
        if (was < typical * 5 || drop < was * 0.7 || (side > 0 ? col.bb < i : col.ba > i)) continue;
        const hit = tr.reduce((s, x) => s + (x.i === i ? x.q : 0), 0);
        if (hit < drop * 0.2) this.fire(out, t, i, side, 'Pulled order', { q: drop }, 6000);
      }
    }
    return out;
  }
}

// Bid x ask volume per price group and time bar.
export function footprint(trades, barMs, group) {
  const bars = new Map();
  for (const x of trades) {
    const t = Math.floor(x.t / barMs) * barMs, g = Math.floor(x.i / group);
    let b = bars.get(t);
    if (!b) bars.set(t, (b = { t, rows: new Map(), o: x.i, h: x.i, l: x.i, c: x.i, delta: 0, vol: 0, poc: g }));
    let r = b.rows.get(g);
    if (!r) b.rows.set(g, (r = { buy: 0, sell: 0 }));
    if (x.side > 0) r.buy += x.q; else r.sell += x.q;
    b.h = Math.max(b.h, x.i); b.l = Math.min(b.l, x.i); b.c = x.i;
    b.delta += x.side * x.q; b.vol += x.q;
  }
  for (const b of bars.values()) {
    let max = -1;
    for (const [g, r] of b.rows) if (r.buy + r.sell > max) { max = r.buy + r.sell; b.poc = g; }
    const floor = (b.vol / b.rows.size) * 0.5; // ignore tiny diagonals
    for (const [g, r] of b.rows) { // diagonal comparison: buyers here against sellers one row down
      const under = b.rows.get(g - 1)?.sell || 0, over = b.rows.get(g + 1)?.buy || 0;
      r.buyImb = r.buy >= floor && b.rows.has(g - 1) && r.buy >= 3 * under;
      r.sellImb = r.sell >= floor && b.rows.has(g + 1) && r.sell >= 3 * over;
    }
  }
  return [...bars.values()].sort((a, b) => a.t - b.t);
}

// ---- command line ---------------------------------------------------------------
export const FUNCTIONS = {
  FLOW: 'Order flow: liquidity heatmap, footprint and tape',
  MON: 'Monitor: every live market on one screen',
  DES: 'Company description, quote and one-year chart',
  FA: 'Annual income statement',
  MOV: 'Biggest gainers, losers and most active stocks',
  YC: 'US Treasury yield curve',
  NEWS: 'Market articles',
  HELP: 'All functions and shortcuts',
};
// "BTC", "ES FLOW", "AAPL FA", "FA AAPL" and "NEWS" all work.
export function parseCommand(text, markets) {
  const w = String(text).toUpperCase().trim().split(/\s+/).filter(Boolean);
  if (!w.length || w.length > 2) return { err: 'Type a market or ticker, then a function. For example: ES FLOW' };
  // With two words the function comes last by habit, so "MOV FA" is the stock MOV.
  let k = w.length === 2 && Object.hasOwn(FUNCTIONS, w[1]) ? 1 : w.findIndex((x) => Object.hasOwn(FUNCTIONS, x));
  let fn = k >= 0 ? w[k] : null, sym = w.find((_, j) => j !== k) || null;
  if (!fn && w.length === 2) return { err: `${w[1]} is not a function. Type HELP to see them all.` };
  const isMarket = sym && markets.includes(sym);
  if (!fn) fn = isMarket ? 'FLOW' : 'DES';
  if (fn === 'FLOW' && sym && !isMarket) return { err: `No order flow for ${sym}. Try ${markets.join(', ')}.` };
  if ((fn === 'DES' || fn === 'FA') && !sym) return { err: `${fn} needs a ticker. For example: AAPL ${fn}` };
  if (sym && !/^[A-Z0-9][A-Z0-9.\-]{0,11}$/.test(sym)) return { err: `${sym} is not a valid ticker.` };
  return { fn, sym: ['FLOW', 'DES', 'FA'].includes(fn) ? sym : null };
}
