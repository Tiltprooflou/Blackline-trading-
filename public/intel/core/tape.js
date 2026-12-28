// Price data in one shape, whatever the source: { source, dates, m: { YM: bars, ... } }.
// A bar is { t, d, min, o, h, l, c, v, dl } where d is the trade date, min is New York
// minute of day at the bar's OPEN and dl is signed volume (null when the source has none).
import { rng, roundTo, fromEt, addDays, et } from './util.js';
import { DESKS, DESK_KEYS } from './instruments.js';
import { prevTradeDates } from './calendar.js';

export const BAR_MIN = 5;
const OPEN = 1080, N = 276; // 18:00 to 17:00 New York
// Relative volatility and volume through the day: quiet Asia, London pick-up, New York open peak.
function shape(min) {
  const bump = (c, w, h) => h * Math.exp(-(((min - c) / w) ** 2));
  const late = min >= 1080 ? min - 1440 : min;
  return 0.42 + (late < 0 ? 0.14 * Math.exp(-(((late + 230) / 80) ** 2)) : 0) + bump(190, 70, 0.38) + bump(510, 25, 0.35) + bump(590, 45, 1.6) + bump(700, 90, 0.35) + bump(930, 45, 0.6);
}

// The control tape. Every price step has zero expected value whatever came before it, so NO strategy can
// have an edge here: one that looks profitable is luck or a bug. `trend` above zero plants a persistent
// drift on purpose, as the positive control: it checks that validation can see an edge when one exists.
export function simulate({ seed = 7, date, days = 45, trend = 0 } = {}) {
  const r = rng(seed), dates = prevTradeDates(date, days), m = {}, st = {};
  for (const k of DESK_KEYS) { m[k] = []; st[k] = { x: DESKS[k].start, cum: 0 }; }
  let regime = 1, drift = 0, gDrift = 0;
  for (const d of dates) {
    regime = Math.exp(0.9 * Math.log(regime) + 0.16 * r.g());
    const eve = addDays(d, -1), t0 = fromEt(eve, OPEN);
    for (let i = 0; i < N; i++) {
      const min = (OPEN + i * BAR_MIN) % 1440, sh = shape(min) * regime;
      if (r.u() < 0.03) drift = r.g() * trend;
      if (r.u() < 0.03) gDrift = r.g() * trend;
      const acc = {};
      for (const k of DESK_KEYS) acc[k] = { o: st[k].x, h: st[k].x, l: st[k].x, dl: 0, v: 0 };
      for (let s = 0; s < 5; s++) {
        const f = r.g() + drift, fat = r.u() < 0.01 ? 2.6 : 1;
        for (const k of DESK_KEYS) {
          const D = DESKS[k], e = r.g() + (k === 'GC' ? gDrift : 0);
          const z = (D.beta * f + D.idio * e) / Math.hypot(D.beta, D.idio), step = 0.8 * D.barVol * sh * fat * z * 0.4472;
          st[k].x *= 1 + step;
          const a = acc[k]; a.h = Math.max(a.h, st[k].x); a.l = Math.min(a.l, st[k].x);
          const v = D.volScale * 210 * sh * (0.5 + Math.abs(z) * 0.45 + r.u() * 0.5);
          a.v += v; a.dl += v * Math.max(-0.9, Math.min(0.9, 0.34 * z + 0.28 * r.g()));
        }
      }
      for (const k of DESK_KEYS) {
        const D = DESKS[k], a = acc[k], q = (v) => roundTo(v, D.tick);
        m[k].push({ t: t0 + i * BAR_MIN * 6e4, d, min, o: q(a.o), h: q(Math.max(a.h, a.o)), l: q(Math.min(a.l, a.o)), c: q(st[k].x), v: Math.round(a.v), dl: Math.round(a.dl) });
      }
    }
  }
  return { source: 'sim', label: `Simulated tape, seed ${seed}${trend ? ', planted trend' : ''}`, real: false, seed, dates, m };
}

// Your own bars. Accepts TradingView exports and any CSV with time, open, high, low, close and optional
// volume. Times may be Unix seconds, milliseconds or ISO text with an offset. Bars must be 5 minutes.
export function parseCsv(text) {
  const lines = text.replace(/\r/g, '').split('\n').filter((x) => x.trim());
  if (lines.length < 2) throw new Error('The file has no rows.');
  const sep = lines[0].includes('\t') ? '\t' : lines[0].includes(';') ? ';' : ',';
  const head = lines[0].split(sep).map((x) => x.trim().replace(/^"|"$/g, '').toLowerCase());
  const col = (...n) => head.findIndex((h) => n.includes(h));
  const c = { t: col('time', 'date', 'datetime', 'timestamp'), o: col('open'), h: col('high'), l: col('low'), c: col('close', 'last'), v: col('volume', 'vol'), dl: col('delta', 'net delta') };
  for (const k of ['t', 'o', 'h', 'l', 'c']) if (c[k] < 0) throw new Error(`Column missing: ${{ t: 'time', o: 'open', h: 'high', l: 'low', c: 'close' }[k]}.`);
  const out = []; let bad = 0;
  for (const line of lines.slice(1)) {
    const f = line.split(sep).map((x) => x.trim().replace(/^"|"$/g, '')), raw = f[c.t];
    const t = /^\d+(\.\d+)?$/.test(raw) ? (+raw > 1e11 ? +raw : +raw * 1000) : Date.parse(raw);
    const b = { t, o: +f[c.o], h: +f[c.h], l: +f[c.l], c: +f[c.c], v: c.v >= 0 ? +f[c.v] || 0 : 0, dl: c.dl >= 0 && f[c.dl] !== '' ? +f[c.dl] : null };
    if (![b.t, b.o, b.h, b.l, b.c].every(Number.isFinite) || b.h < Math.max(b.o, b.c, b.l) || b.l > Math.min(b.o, b.c)) { bad++; continue; }
    out.push(b);
  }
  out.sort((a, b) => a.t - b.t);
  const bars = out.filter((b, i) => !i || b.t !== out[i - 1].t);
  if (bars.length < 300) throw new Error(`Only ${bars.length} usable bars. Load at least 300, about two sessions.`);
  const gaps = bars.slice(1).map((b, i) => b.t - bars[i].t).sort((a, b) => a - b), step = gaps[gaps.length >> 1] / 6e4;
  if (step !== BAR_MIN) throw new Error(`These look like ${step}-minute bars. Export the 5-minute chart.`);
  stamp(bars);
  return { bars, bad, from: bars[0].d, to: bars.at(-1).d, volume: c.v >= 0, delta: c.dl >= 0 };
}
// Adds the New York minute and the trade date. A trade date starts at 18:00 the evening before.
export function stamp(bars) { for (const b of bars) { const e = et(b.t); b.min = e.min; b.d = e.min >= OPEN ? next(e.date) : e.date; } return bars; }
const next = (d) => { let x = addDays(d, 1); while ([0, 6].includes(new Date(x + 'T12:00:00Z').getUTCDay())) x = addDays(x, 1); return x; };
export function fromFiles(map, label = 'Your bars') {
  const m = {}; for (const k of DESK_KEYS) m[k] = map[k]?.bars || []; if (!Object.values(m).some((x) => x.length)) throw new Error('No bars were loaded.');
  const dates = [...new Set(Object.values(m).flat().map((b) => b.d))].sort();
  return { source: 'file', label, real: true, dates, m };
}

// Index of the last bar that has CLOSED by `min` on trade date `d`; the only bars a snapshot may see.
export function indexAt(bars, d, min) {
  const order = (x) => (x >= OPEN ? x - 1440 : x), cut = order(min);
  let lo = 0, hi = bars.length - 1, ans = -1;
  while (lo <= hi) { const k = (lo + hi) >> 1, b = bars[k]; if (b.d < d || (b.d === d && order(b.min) + BAR_MIN <= cut)) { ans = k; lo = k + 1; } else hi = k - 1; }
  return ans >= 0 && bars[ans].d === d ? ans : -1;
}
