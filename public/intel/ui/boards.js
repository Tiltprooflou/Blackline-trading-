// Canvas drawing for the screens inside the hall. Every number on them comes from the current run.
import { DESKS, px } from '../core/instruments.js';
import { hm } from '../core/util.js';
export const C = { bg: '#0d0f12', line: '#262a30', edge: '#3a4048', ink: '#f0f2f4', ink2: '#b3bac2', ink3: '#858e98', up: '#2aa88f', dn: '#e8706a', warn: '#d6a24a' };
const F = (w, s) => `${w} ${s}px Archivo, "Helvetica Neue", Arial, sans-serif`;
const fit = (x, t, w) => { if (x.measureText(t).width <= w) return t; while (t.length > 1 && x.measureText(t + '…').width > w) t = t.slice(0, -1); return t + '…'; };
export const CALL = { SUPPORTED: ['Supported', 'up'], CONDITIONAL: ['Only if it triggers', 'warn'], 'NOT SUPPORTED': ['Not supported', 'ink3'], 'NO SETUP': ['No setup', 'ink3'], WAITING: ['Waiting', 'warn'] };

export function deskBoard(x, W, H, { desk, bars, at, vwap, stage, sealed, decision, plan, result, real }) {
  const D = DESKS[desk]; x.fillStyle = C.bg; x.fillRect(0, 0, W, H); x.fillStyle = D.jacket; x.fillRect(0, 0, W, 10);
  x.textBaseline = 'alphabetic'; x.textAlign = 'left'; x.fillStyle = C.ink; x.font = F(800, 92); x.fillText(desk, 34, 108); const w0 = x.measureText(desk).width;
  if (!bars) { x.fillStyle = C.ink3; x.font = F(600, 40); x.fillText('No bars loaded', 34, 200); return; }
  const now = bars[at], show = bars.slice(Math.max(0, at - 58), at + 1); x.font = F(700, 62); x.fillText(px(D, now.c), 34 + w0 + 30, 106);
  const [word, col] = stage >= 4 && decision ? (decision.short.length && decision.call === 'NOT SUPPORTED' ? CALL['NOT SUPPORTED'] : CALL[decision.call]) : stage >= 1 ? [`${sealed} of 10 sealed`, 'ink2'] : ['Ready', 'ink3'];
  x.textAlign = 'right'; x.font = F(700, 44); x.fillStyle = C[col]; x.fillText(word, W - 30, 72); x.font = F(500, 27); x.fillStyle = C.ink3; x.fillText(result || `${hm(now.min + 5)} New York${real ? '' : ', simulated'}`, W - 30, 110);
  const L = 30, R = W - 232, top = 146, bot = H - 26, lv = stage >= 4 && plan ? [plan.entry, plan.stop, plan.targets[0].price] : [], hi = Math.max(...show.map((b) => b.h), ...lv), lo = Math.min(...show.map((b) => b.l), ...lv), y = (p) => bot - ((p - lo) / (hi - lo || 1)) * (bot - top), n = 66, cw = (R - L) / n;
  x.strokeStyle = C.line; x.lineWidth = 2; for (let q = 0; q < 4; q++) { const p = lo + ((hi - lo) * (q + 0.5)) / 4; x.beginPath(); x.moveTo(L, y(p)); x.lineTo(R, y(p)); x.stroke(); }
  if (plan && stage >= 4) { x.globalAlpha = 0.16; x.fillStyle = C.up; const a = y(plan.entry), t = y(plan.targets[0].price), s = y(plan.stop); x.fillRect(L, Math.min(a, t), R - L, Math.abs(a - t)); x.fillStyle = C.dn; x.fillRect(L, Math.min(a, s), R - L, Math.abs(a - s)); x.globalAlpha = 1; }
  show.forEach((b, i) => { const cx = L + (i + 0.5) * cw, up = b.c >= b.o; x.strokeStyle = x.fillStyle = up ? C.up : C.dn; x.lineWidth = 3; x.beginPath(); x.moveTo(cx, y(b.h)); x.lineTo(cx, y(b.l)); x.stroke(); const t = y(Math.max(b.o, b.c)), h = Math.max(3, Math.abs(y(b.o) - y(b.c))), w = cw * 0.66; if (up) { x.fillStyle = C.bg; x.fillRect(cx - w / 2, t, w, h); x.strokeRect(cx - w / 2, t, w, h); } else x.fillRect(cx - w / 2, t, w, h); });
  const used = [], tag = (p, name, c, dash) => { let ly = y(p); x.strokeStyle = c; x.lineWidth = 3; x.setLineDash(dash || []); x.beginPath(); x.moveTo(L, ly); x.lineTo(R, ly); x.stroke(); x.setLineDash([]); for (let g = 0; g < 8 && used.some((u) => Math.abs(u - ly) < 28); g++) ly += used.every((u) => u >= ly) ? -29 : 29; used.push(ly); x.textAlign = 'left'; x.font = F(700, 25); x.fillStyle = c; x.fillText(fit(x, `${name} ${px(D, p)}`, 220), R + 10, ly + 9); };
  if (plan && stage >= 4) { tag(plan.targets[0].price, 'Target', C.up); tag(plan.entry, plan.side > 0 ? 'Long' : 'Short', C.ink); tag(plan.stop, 'Stop', C.dn); } if (vwap > lo && vwap < hi) tag(vwap, 'VWAP', C.ink3, [10, 8]);
}
export function councilBoard(x, W, H, d, bias, threat) {
  x.fillStyle = C.bg; x.fillRect(0, 0, W, H); const c = d.curve['2026-12-24'], cells = [['Fed target', `${d.reported.fomc.v[0]} to ${d.reported.fomc.v[1]}%`], ['Ten-year yield', `${c['10y'].toFixed(2)}%`], ['Junk spread', `${d.reported.hy.v.toFixed(2)}%`], ['Unemployment', `${d.series.unemp.v.at(-1).toFixed(1)}%`], ['Threat index', `${threat.score} of 100`]], cw = W / 5;
  cells.forEach(([k, v], i) => { x.textAlign = 'left'; x.fillStyle = C.ink3; x.font = F(600, 32); x.fillText(k, i * cw + 40, 66); x.fillStyle = C.ink; x.font = F(700, 60); x.fillText(fit(x, v, cw - 60), i * cw + 40, 134); if (i) { x.fillStyle = C.line; x.fillRect(i * cw, 34, 2, 110); } });
  x.fillStyle = C.line; x.fillRect(40, 176, W - 80, 2); x.fillStyle = C.ink3; x.font = F(600, 32); x.fillText('Economic pressure on each market', 40, 230);
  ['YM', 'NQ', 'ES', 'GC'].forEach((k, i) => { const b = bias[k], X = 40 + (i * (W - 80)) / 4, w = (W - 80) / 4 - 60, mid = X + w / 2; x.fillStyle = C.ink; x.font = F(800, 56); x.fillText(k, X, 304); x.fillStyle = C.ink2; x.font = F(600, 34); x.fillText(b.word, X + 110, 300); x.fillStyle = C.line; x.fillRect(X, 340, w, 22); x.fillStyle = b.score < 0 ? C.dn : C.up; const s = (Math.min(1.5, Math.abs(b.score)) / 1.5) * (w / 2); x.fillRect(b.score < 0 ? mid - s : mid, 340, s, 22); x.fillStyle = C.ink2; x.fillRect(mid - 1, 332, 3, 38); });
  x.fillStyle = C.ink3; x.font = F(500, 28); x.fillText(`Published data as of ${d.asOf}. Background for the desks, not a signal.`, 40, H - 26);
}
