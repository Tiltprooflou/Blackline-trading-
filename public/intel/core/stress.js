// Statistics behind the Crisis Observatory: rolling percentiles, robust anomalies, event detection and
// alarm scoring. Every function is causal: the value for day i uses days up to i and no later one.
import { mean, median } from './util.js';

export const WINDOW = 2520, MIN_WINDOW = 756; // ten years, and three before the first reading
export function rollingPct(a, win = WINDOW, min = MIN_WINDOW) {
  const out = new Array(a.length).fill(null), s = []; // s stays sorted
  const at = (x) => { let l = 0, h = s.length; while (l < h) { const m = (l + h) >> 1; if (s[m] < x) l = m + 1; else h = m; } return l; };
  const q = [];
  a.forEach((x, i) => { if (x === null || !Number.isFinite(x)) return; s.splice(at(x), 0, x); q.push(x); if (q.length > win) s.splice(at(q.shift()), 1); if (q.length >= min) out[i] = (100 * at(x)) / Math.max(1, s.length - 1); });
  return out;
}
export function robustZ(a, win = 756) { // median and MAD, so one crash does not hide the next
  return a.map((x, i) => { if (x === null || i < 252) return null; const w = a.slice(Math.max(0, i - win), i).filter((v) => v !== null); if (w.length < 252) return null; const m = median(w), d = median(w.map((v) => Math.abs(v - m))) * 1.4826; return d ? (x - m) / d : 0; });
}
// A stress event is fixed by arithmetic, not by picking famous dates: the index closes `depth` below its
// one-year high. The event ends once price recovers to within `heal` of the high.
export function events(px, { depth = 0.15, heal = 0.05, look = 252 } = {}) {
  const out = []; let open = null;
  for (let i = look; i < px.length; i++) {
    const hi = Math.max(...px.slice(i - look, i + 1)), dd = px[i] / hi - 1;
    if (!open && dd <= -depth) { let p = i; while (p > i - look && px[p] !== hi) p--; open = { peak: p, hit: i, low: dd, trough: i }; } else if (open) { if (dd < open.low) { open.low = dd; open.trough = i; } if (dd > -heal) { open.end = i; out.push(open); open = null; } }
  }
  if (open) out.push(open); return out;
}
// An alarm episode starts when the score crosses the threshold and ends after `calm` quiet days.
export function alarms(score, th, { calm = 20, from = 0, to = score.length } = {}) {
  const out = []; let a = null, quiet = 0;
  for (let i = from; i < to; i++) { const on = score[i] !== null && score[i] >= th; if (on) { if (!a) a = { start: i, end: i, days: 0 }; a.end = i; a.days++; quiet = 0; } else if (a && ++quiet >= calm) { out.push(a); a = null; } }
  if (a) out.push(a); return out;
}
// Lead time is measured to the day the event is confirmed. An alarm is false when no event is confirmed
// within `horizon` trading days of its start and none is already under way.
export function evaluate(score, ev, th, { from, to, horizon = 126 }) {
  const al = alarms(score, th, { from, to }), E = ev.filter((e) => e.hit >= from && e.hit < to), hits = [], miss = [];
  for (const e of E) { const a = al.find((x) => x.start <= e.hit && x.end >= e.peak && x.start >= e.hit - horizon) || al.find((x) => x.start < e.hit - horizon && x.end >= e.hit - 5); if (a) hits.push({ e, lead: Math.min(horizon, e.hit - a.start) }); else miss.push(e); }
  const f = al.filter((a) => !E.some((e) => a.start >= e.hit - horizon && a.start <= (e.end ?? to))), yrs = (to - from) / 252, days = al.reduce((s, a) => s + a.days, 0);
  return { threshold: th, events: E.length, caught: hits.length, missed: miss.length, lead: hits.length ? median(hits.map((h) => h.lead)) : null, leads: hits.map((h) => h.lead), alarms: al.length, falseAlarms: f.length, falsePerYear: +(f.length / yrs).toFixed(2), precision: al.length ? +(1 - f.length / al.length).toFixed(2) : null, persistence: al.length ? Math.round(mean(al.map((a) => a.days))) : 0, timeOn: +(days / (to - from)).toFixed(3), falseAt: f.map((a) => a.start), hits, miss };
}
// Chosen on the early sample only: catch the most events, then raise the fewest false alarms.
export function pickThreshold(score, ev, o) { let best = null; for (let th = 60; th <= 97; th++) { const r = evaluate(score, ev, th, o), u = r.caught / Math.max(1, r.events) - 0.5 * r.falsePerYear; if (!best || u > best.u + 1e-9) best = { u, th }; } return best.th; }
