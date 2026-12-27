// Planted textbook patterns. Each scene overwrites the end of a random tape with
// one hand-built sequence, then asks whether the matching model reports it.
// A control scene repeats the same price path without the defining order flow.
import { tape, SPECS, rng } from './tape.mjs'; import { signals } from './lib.mjs'; import { aggregate, nyOff } from '../tools/pinelab/runtime.mjs';
const SYM = 'CME_MINI:NQ1!';
export function context(seed) { // random tape, cut at 10:15 ET on the last full day
  const T = tape(SYM, { days: 16, seed }); const m = T.m1; let cut = m.t.length - 1; for (; cut > 0; cut--) { const d = new Date(m.t[cut] + nyOff(m.t[cut])); if (d.getUTCHours() === 10 && d.getUTCMinutes() === 15) break; }
  const pre = { ...T, m1: Object.fromEntries('tohlcvd'.split('').map(k => [k, m[k].slice(0, cut)])) }; let E, X, H1, HM, H4; signals('Indicator', { data: { [SYM]: pre }, symbol: SYM, onBar: (i, g) => { E = g('E'); X = g('X'); H1 = g('H1'); HM = g('HM'); H4 = g('H4'); } });
  return { seed, T, cut, E, X, H1, HM, H4, atr: X.atr, tick: T.tick };
}
export function plant(cx, dir, build) {
  const { T, cut, atr } = cx, m = T.m1, R = rng(cx.seed + 99); const o = Object.fromEntries('tohlcvd'.split('').map(k => [k, m[k].slice(0, cut)])); let i = cut, p = o.c[cut - 1]; const rd = x => Math.round(x / T.tick) * T.tick;
  const api = { atr, get p() { return p; }, vwap() { // daily VWAP from 5-minute bars, as the engine sees it
      const b = aggregate({ ...o, cache: undefined, t: o.t }, 5); let a = 0, w = 0; for (let k = b.t.length - 1; k >= 0; k--) { const hr = new Date(b.t[k] + nyOff(b.t[k])); const s = (b.h[k] + b.l[k] + b.c[k]) / 3; a += s * b.v[k]; w += b.v[k]; if (hr.getUTCHours() === 18 && hr.getUTCMinutes() === 0) break; } return a / w; },
    bar(pts, vol, weights = [1, 1, 1, 1, 1]) { // pts: five minute closes in ATR units from the current price, in trade direction
      const p0 = p; const base = m.v.slice(i, i + 5).reduce((x, y) => x + y, 0); const sw = weights.reduce((x, y) => x + y, 0); pts.forEach((q, j) => { const c = rd(p0 + dir * q * atr), op = rd(p); const wk = 0.02 * atr * R(); const v = Math.max(1, Math.round(base * vol * weights[j] / sw)); o.t.push(m.t[i]); o.o.push(op); o.c.push(c); o.h.push(rd(Math.max(op, c) + wk)); o.l.push(rd(Math.min(op, c) - wk)); o.v.push(v); o.d.push(Math.sign(c - op) * v * 0.5); p = c; i++; }); } };
  const lin = (d, v = 1) => api.bar([.2, .4, .6, .8, 1].map(f => f * d), v); const info = build({ ...api, lin, get p() { return p; }, rel: x => dir * (x - p) / atr }) ?? {};
  const from = m.t[cut]; const got = []; let last; const { R: res } = signals('Indicator', { data: { [SYM]: { ...T, m1: o } }, symbol: SYM, onBar: (k, g, c) => { if (c.b.t[k] >= from) { for (const v of g('E').evt) got.push({ t: c.b.t[k], k: v.kind, d: v.dir, msg: v.msg, sc: v.pw, s: v.s }); } last = g('X'); } });
  return { got, last, info, from, bars: o.t.length - cut, E: res.get('E'), res, m1: o };
}
// Nearest meaningful level in the trade direction's demand side, 0.8 to 7 ATR away.
export function level(cx, dir, minW = 0.8, only) { const a = cx.E.lv.filter(L => !Number.isNaN(L.p) && L.p !== null && L.w >= minW && L.cls === 1 && (only === undefined ? L.side === -dir : L === cx.E.lv[only]) && dir * (cx.X.c - L.p) > 0.8 * cx.atr && dir * (cx.X.c - L.p) < 7 * cx.atr).sort((x, y) => dir * (y.p - x.p)); return a[0]; }
const approach = (b, L, stop = 0.25) => { let g = 0; while (b.rel(L) < -(stop + 0.05) && g++ < 14) { const d = Math.max(-0.75, b.rel(L) + stop); b.lin(d, 0.9); } };
// First retracement: about 40% of the reversal leg, closing off its low.
const PULL = [-.2, -.5, -.65, -.45, -.28];
export const SCENES = {
  1: { name: 'Absorption Reversal', need: (cx, d) => level(cx, d), run: (cx, d, L, ok) => b => { approach(b, L.p); b.bar([-.22, -.40, -.34, -.18, -.08], ok ? 2.8 : 0.7, [3, 3, 2, 1.5, 1.5]); b.lin(1.25, ok ? 2.0 : 0.7); b.bar(PULL, 0.8); b.lin(0.7, 1.3); b.lin(0.4, 1.1); } },
  2: { name: 'Exhaustion Reversal', need: (cx, d) => d * (cx.X.c - (d > 0 ? cx.X.ll : cx.X.hh)) < 3.2 * cx.atr ? { p: 0 } : null, run: (cx, d, L, ok) => b => { for (let i = 0; i < 5; i++) b.lin(-0.85, ok ? 1.9 : 1); for (let i = 0; i < 4; i++) b.lin(0.42, ok ? 1.6 : 0.7); for (let i = 0; i < 3; i++) b.lin(-0.72, ok ? 0.55 : 2.4); b.lin(1.3, 1.9); b.bar([-.1, -.25, -.3, -.2, -.1], 0.8); b.lin(1.1, 1.7); b.bar([-.3, -.6, -.85, -.6, -.4], 0.8); b.lin(0.7, 1.4); } },
  // Bars keep a normal range so the pullback stays about 2 to 3 live ATR deep. A
  // deeper one breaks 15-minute structure and is not a continuation any more.
  3: { name: 'VWAP Continuation', need: (cx, d) => { const z = d * (cx.X.c - cx.X.vwD) / cx.atr; return cx.H1.trend === d && cx.HM.trend === d && z > 0 && z < 4.5 ? { p: 0 } : null; }, run: (cx, d, L, ok) => b => { const z = f => [f * .5, f * 1.15, f * .7, f * 1.1, f]; const st = [0.95, 0.8, -0.55, 0.9]; let g = 0; while ((g < 8 || b.rel(b.vwap()) > -2.2) && g < 20) { b.bar(z(st[g % 4]), g % 4 === 2 ? 0.7 : 1.3); g++; } for (let i = 0; i < 20 && (b.rel(b.vwap()) < -2.3 || i < 6); i++) b.bar(z(i % 2 ? 0.62 : -0.6), 0.9); g = 0; while (b.rel(b.vwap()) < -0.25 && g++ < 9) b.bar(z(Math.max(-0.85, b.rel(b.vwap()))), 0.8); if (ok) { b.bar([-.15, -.25, -.1, .1, .25], 1.4, [2, 2, 1, 1, 1]); b.lin(1.2, 2.0); b.bar(PULL, 0.8); b.lin(0.7, 1.4); } else { b.lin(-0.8, 1.8); b.lin(-0.8, 1.8); b.lin(-0.4, 1.2); b.lin(-0.4, 1.2); } } },
  4: { name: 'Trapped Trader Reversal', need: (cx, d) => level(cx, d), run: (cx, d, L, ok) => b => { approach(b, L.p, 0.45); b.bar([-.10, -.22, -.36, -.52, -.60], ok ? 2.8 : 0.6, [1, 1.5, 2, 3, 2]); b.bar([-.08, .02, -.06, .04, .02], 1.2); b.lin(1.25, ok ? 2.2 : 0.7); b.bar(PULL, 0.8); b.lin(0.7, 1.4); b.lin(0.4, 1.1); } },
  6: { name: 'iFVG Precision Entry', need: (cx, d) => level(cx, d), run: (cx, d, L, ok) => b => { approach(b, L.p, 1.75); b.bar([.05, .12, .06, 0, -.05], 0.9); b.lin(-1.35, 1.6); b.bar(ok ? [-.2, -.42, -.55, -.42, -.30] : [.1, .05, .1, .1, .12], ok ? 2.4 : 0.8, [2, 3, 3, 1.5, 1]); b.lin(ok ? 1.75 : -0.2, 2.2); b.bar(PULL, 0.8); b.lin(0.7, 1.4); b.lin(0.4, 1.1); } },
  7: { name: 'Failed Auction Reversal', need: (cx, d) => { const L = cx.E.lv[d > 0 ? 13 : 12]; const z = d * (cx.X.c - L.p) / cx.atr; return z > 0.6 && z < 8 ? L : null; }, run: (cx, d, L, ok) => b => { approach(b, L.p, 0.2); b.lin(-0.75, 1.9); b.bar([-.12, -.2, -.12, -.1, -.08], 1.5); if (ok) { b.lin(1.35, 2.1); b.bar(PULL, 0.8); b.lin(0.7, 1.4); b.lin(0.4, 1.1); } else for (let i = 0; i < 5; i++) b.lin(-0.4, 1.2); } },
  8: { name: 'Liquidity Sweep Continuation', need: (cx, d) => cx.H1.trend === d ? { p: 0 } : null, run: (cx, d, L, ok) => b => { for (let i = 0; i < 4; i++) b.lin(0.6, 1.3); for (let i = 0; i < 3; i++) b.lin(-0.45, 0.8); const lo = b.p; for (let i = 0; i < 6; i++) b.lin(0.55, 1.3); b.lin(-0.8, 1.0); b.lin(-0.8, 1.0); b.lin(b.rel(lo) + 0.15, 1.1); if (ok) { b.bar([-.2, -.42, -.35, -.1, .15], 2.2, [2, 3, 2, 1, 1]); b.lin(1.25, 2.0); b.bar(PULL, 0.8); b.lin(0.7, 1.4); } else { b.lin(-0.7, 1.6); b.lin(-0.7, 1.6); b.lin(-0.4, 1.3); b.lin(-0.4, 1.3); } } },
};
