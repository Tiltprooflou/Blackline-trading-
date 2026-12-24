// Synthetic price engine: a random walk with drifting trends, rounded to each
// market's tick. Replace this module with a real or replayed data feed later;
// the rest of the app only reads `mk[m].last` and `mk[m].bars`.
import { MARKETS, dayKey } from './contracts.js';
import { kvGet, kvSet } from './db.js';
import { createBook } from './book.js';

export const BAR = 5000; // base bar: 5 seconds
export const TICK = 250; // engine step: 4 times a second
const HISTORY = 1440; // two hours of 5-second bars

let seed = (Date.now() % 2147483646) + 1;
export const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
export const gauss = () => {
  const u = rnd() || 1e-9, v = rnd();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
};

export const mk = {};
const round = (m, v) => +(Math.round(v / MARKETS[m].tick) * MARKETS[m].tick).toFixed(2);

function step(m, k, t) {
  const d = MARKETS[m];
  if (rnd() < 0.004) k.dr = gauss() * d.vol * 0.06;
  k.x += k.x * (k.dr + d.vol * gauss()) + (d.p - k.x) * 0.00003;
  k.last = round(m, k.x);
  const bt = Math.floor(t / BAR) * BAR;
  let b = k.bars[k.bars.length - 1];
  if (!b || b.t !== bt) {
    b = { t: bt, o: k.last, h: k.last, l: k.last, c: k.last, v: 0 };
    k.bars.push(b);
    if (k.bars.length > HISTORY + 400) k.bars.splice(0, k.bars.length - HISTORY);
  }
  b.h = Math.max(b.h, k.last);
  b.l = Math.min(b.l, k.last);
  b.c = k.last;
  let vol = 1 + Math.floor(rnd() * rnd() * 40);
  if (k.book) { // live: the prints on the tape add up to the bar's volume
    k.prints = k.book.step(Math.round(k.last / d.tick), vol, t);
    vol = k.prints.reduce((s, p) => s + p[1], 0);
  }
  b.v += vol;
}

export function initMarkets() {
  const saved = JSON.parse(kvGet('prices') || '{}');
  const now = Date.now(), per = BAR / TICK;
  for (const m in MARKETS) {
    const start = saved[m]?.last ?? MARKETS[m].p;
    const k = { x: start, last: start, dr: 0, bars: [] };
    for (let i = 0; i < HISTORY; i++) {
      const t = now - (HISTORY - i) * BAR;
      for (let j = 0; j < per; j++) step(m, k, t + j * TICK);
    }
    // Shift the generated history so it ends exactly at the saved price:
    // open positions keep their P&L across a server restart.
    const shift = start - k.last;
    for (const b of k.bars) for (const f of ['o', 'h', 'l', 'c']) b[f] = round(m, b[f] + shift);
    k.x += shift;
    k.last = start;
    k.day = saved[m]?.day === dayKey() ? saved[m].day : dayKey();
    k.ref = saved[m]?.day === dayKey() ? saved[m].ref : start; // "today" change counts from first start of the day
    k.book = createBook(m, Math.round(k.last / MARKETS[m].tick), rnd);
    mk[m] = k;
  }
}

export function stepAll() {
  const now = Date.now(), dk = dayKey(now);
  for (const m in mk) {
    const k = mk[m];
    step(m, k, now);
    if (k.day !== dk) { k.day = dk; k.ref = k.last; } // daily change resets at 00:00 UTC
  }
}

export function persistPrices() {
  const o = {};
  for (const m in mk) o[m] = { last: mk[m].last, ref: mk[m].ref, day: mk[m].day };
  kvSet('prices', JSON.stringify(o));
}

export const tickMessage = () => {
  const q = {};
  for (const m in mk) {
    const k = mk[m], b = k.bars[k.bars.length - 1];
    q[m] = [k.last, k.ref, b.t, b.o, b.h, b.l, b.c, b.v];
  }
  return JSON.stringify({ k: 't', t: Date.now(), q });
};

// Order flow: `flowSnapshot` is the last five minutes, sent once when someone opens a
// market on the Flow page; `flowMessage` is the current book and the newest prints.
export const flowSnapshot = (m) => JSON.stringify({ k: 'fs', m, tick: MARKETS[m].tick, cols: mk[m].book.hist, trades: mk[m].book.trades });
export const flowMessage = (m) => {
  const { book, prints } = mk[m];
  return JSON.stringify({ k: 'f', m, t: Date.now(), b: book.last, lo: book.lo, s: book.sizes(), tr: prints || [] });
};
