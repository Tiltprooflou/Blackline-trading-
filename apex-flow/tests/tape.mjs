// Synthetic futures tape with a KNOWN aggressor for every contract.
// It exists to test software and estimators. It is not market data, and no
// result measured on it says anything about trading performance.
import { nyOff } from '../tools/pinelab/runtime.mjs';
export const rng = seed => { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
export const SPECS = {
  'CME_MINI:NQ1!': { root: 'NQ', tick: 0.25, ptv: 20, px: 24000, vol: 6, desc: 'E-mini Nasdaq-100 Futures', lots: 1200, rth: 570 }, 'CME_MINI:MNQ1!': { root: 'MNQ', tick: 0.25, ptv: 2, px: 24000, vol: 6, desc: 'Micro E-mini Nasdaq-100 Futures', lots: 2400, rth: 570 },
  'CME_MINI:ES1!': { root: 'ES', tick: 0.25, ptv: 50, px: 6600, vol: 1.1, desc: 'E-mini S&P 500 Futures', lots: 3000, rth: 570 }, 'CME_MINI:MES1!': { root: 'MES', tick: 0.25, ptv: 5, px: 6600, vol: 1.1, desc: 'Micro E-mini S&P 500 Futures', lots: 2000, rth: 570 },
  'CBOT_MINI:YM1!': { root: 'YM', tick: 1, ptv: 5, px: 46000, vol: 9, desc: 'E-mini Dow Futures', lots: 300, rth: 570 }, 'CBOT_MINI:MYM1!': { root: 'MYM', tick: 1, ptv: 0.5, px: 46000, vol: 9, desc: 'Micro E-mini Dow Futures', lots: 400, rth: 570 },
  'COMEX:GC1!': { root: 'GC', tick: 0.1, ptv: 100, px: 3900, vol: 0.9, desc: 'Gold Futures', lots: 500, rth: 500 }, 'COMEX:MGC1!': { root: 'MGC', tick: 0.1, ptv: 10, px: 3900, vol: 0.9, desc: 'Micro Gold Futures', lots: 300, rth: 500 },
};
export function clock(startUtc, days) { // 1-minute CME calendar, Sunday 18:00 to Friday 17:00 ET, daily 17:00-18:00 break
  const out = []; const end = startUtc + days * 86400000; for (let t = startUtc; t < end; t += 60000) { const d = new Date(t + nyOff(t)), m = d.getUTCHours() * 60 + d.getUTCMinutes(), w = d.getUTCDay(); if (w === 6 || (w === 0 && m < 1080) || (w === 5 && m >= 1020) || (m >= 1020 && m < 1080)) continue; out.push([t, m]); } return out;
}
const tod = (m, r) => { const x = (m - r + 1440) % 1440; if (x < 390) return 1.0 + 1.4 * Math.exp(-x / 25) + 0.8 * Math.exp(-(390 - x) / 25); if (m >= 120 && m < 480) return 0.30; if (m >= 480 && m < r) return 0.45; return 0.14; };
export function tape(name, { seed = 1, start = Date.UTC(2026, 7, 2, 22), days = 40, vol0 = false } = {}) {
  const S = SPECS[name], R = rng(seed * 7919 + S.root.length * 31 + S.root.charCodeAt(0)); const N = () => { let u = 0; for (let i = 0; i < 6; i++) u += R(); return (u - 3) / 0.7071; };
  const m1 = { t: [], o: [], h: [], l: [], c: [], v: [], d: [] }; let p = S.px, flow = 0, drift = 0, left = 0, abs = 0, absDir = 0, anchor = p, hiD = p, loD = p; const rd = x => Math.round(x / S.tick) * S.tick;
  for (const [t, m] of clock(start, days)) {
    if (m === 1080) { hiD = p; loD = p; }
    const a = tod(m, S.rth), sg = S.vol * Math.sqrt(a) * 0.9; if (left-- <= 0) { left = 40 + Math.floor(R() * 260); const z = R(); drift = z < 0.45 ? 0 : (R() < 0.5 ? -1 : 1) * (0.06 + 0.16 * R()) * (Math.abs(p / S.px - 1) > 0.03 && R() < 0.8 ? 0 : 1) - (Math.abs(p / S.px - 1) > 0.03 ? Math.sign(p - S.px) * 0.14 : 0); anchor = p; }
    // Passive interest appears near session extremes and after stretched moves.
    if (abs <= 0 && R() < 0.010) { abs = 4 + Math.floor(R() * 10); absDir = p > (hiD + loD) / 2 ? -1 : 1; if (R() < 0.3) absDir = -absDir; }
    const on = abs-- > 0; flow = 0.72 * flow + 0.5 * N() + (on ? -absDir * 0.55 : drift * 1.1) + (drift === 0 ? 0.10 * (anchor - p) / (sg * 8) : 0);
    const volm = Math.max(1, Math.round(S.lots * a * (0.55 + 0.35 * Math.abs(flow) + 0.5 * R()) * (on ? 1.7 : 1))); const steps = 24; const o = rd(p); let h = o, l = o, d = 0, x = p;
    for (let i = 0; i < steps; i++) { const im = Math.tanh(0.45 * flow + 0.55 * N()); const lots = volm / steps; d += lots * im; const resist = on && im * absDir < 0 ? 0.18 : 1; x += sg / Math.sqrt(steps) * (0.85 * im * resist + 0.62 * N() + (on ? 0.10 * absDir : 0)); const y = rd(x); if (y > h) h = y; if (y < l) l = y; }
    if (abs === 0 && R() < 0.6) flow = absDir * 1.6; p = x; const c = rd(p); hiD = Math.max(hiD, h); loD = Math.min(loD, l);
    m1.t.push(t); m1.o.push(o); m1.h.push(Math.max(h, c)); m1.l.push(Math.min(l, c)); m1.c.push(c); m1.v.push(vol0 ? 0 : volm); m1.d.push(Math.round(d));
  }
  return { m1, root: S.root, tick: S.tick, ptv: S.ptv, desc: S.desc };
}
// A matching ETF: regular session only, priced at the future divided by a ratio that drifts from day to day.
export const ETFS = { NQ: ['QQQ', 41.1], ES: ['SPY', 10.04], YM: ['DIA', 100.3], GC: ['GLD', 10.9] };
export function etf(fut, { skip = [] } = {}) { const [nm, r0] = ETFS[fut.root.replace(/^M(?=NQ|ES|YM|GC)/, '')]; const m1 = { t: [], o: [], h: [], l: [], c: [], v: [], d: [] }; const f = fut.m1;
  f.t.forEach((t, i) => { const d = new Date(t + nyOff(t)), m = d.getUTCHours() * 60 + d.getUTCMinutes(), day = Math.floor((t + nyOff(t)) / 86400000); if (m < 570 || m >= 960 || skip.includes(d.getUTCDay())) return; const q = r0 * (1 + 0.0004 * Math.sin(day)); const p = x => Math.round(x / q * 100) / 100; m1.t.push(t); for (const k of 'ohlc') m1[k].push(p(f[k][i])); m1.v.push(100); m1.d.push(0); });
  return ['BATS:' + nm, { m1, root: nm, tick: 0.01, ptv: 1, desc: nm }]; }
