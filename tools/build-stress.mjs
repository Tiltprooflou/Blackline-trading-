// Builds public/intel/data/stress.json and mirror.json from daily closes.
// Usage: node tools/build-stress.mjs <folder with JSON arrays of {symbol,date,price}>
// Only derived percentiles, scores and returns are written. The price files are not redistributed.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bootMean, mean, median, sd } from '../public/intel/core/util.js';
import { evaluate, events, pickThreshold, robustZ, rollingPct } from '../public/intel/core/stress.js';

const dir = process.argv[2]; if (!dir) throw new Error('Pass the folder that holds the price files.');
const px = {};
for (const f of readdirSync(dir)) { let j; try { j = JSON.parse(readFileSync(join(dir, f), 'utf8')); if (j[0]?.text) j = JSON.parse(j[0].text); } catch { continue; } if (!Array.isArray(j) || !j[0]?.symbol || j[0].price === undefined) continue; const m = (px[j[0].symbol] ??= new Map()); for (const r of j) if (r.price > 0) m.set(r.date, r.price); }
const S = px['^GSPC'], V = px['^VIX'], R = px['^RUT'], G = px.GCUSD, dates = [...S.keys()].filter((d) => R.has(d)).sort(), n = dates.length;
const col = (m) => { let last = null; return dates.map((d) => (last = m.get(d) ?? last)); }, spx = col(S), rut = col(R), vix = col(V), gold = col(G);
const ret = (a) => a.map((x, i) => (i && x && a[i - 1] ? Math.log(x / a[i - 1]) : null)), rs = ret(spx), rr = ret(rut), rg = ret(gold);
const roll = (k, f) => dates.map((_, i) => (i >= k ? f(i - k + 1, i + 1) : null)), ok = (a) => a.filter((x) => x !== null);
const vol = (r, k) => roll(k, (a, b) => { const w = ok(r.slice(a, b)); return w.length > k * 0.8 ? sd(w) * Math.sqrt(252) * 100 : null; });
const corr = (x, y, k) => roll(k, (a, b) => { const p = x.slice(a, b), q = y.slice(a, b), mp = mean(p), mq = mean(q); return mean(p.map((v, i) => (v - mp) * (q[i] - mq))) / (sd(p) * sd(q) || 1); });
const raw = { // higher always means more stress
  vix: { group: 'volatility', name: 'Volatility index', a: vix }, rv: { group: 'volatility', name: 'S&P 500 realised volatility, 20 days', a: vol(rs, 20) }, gv: { group: 'volatility', name: 'Gold realised volatility, 20 days', a: vol(rg, 20) },
  dd: { group: 'damage', name: 'S&P 500 distance below its one-year high', a: roll(252, (a, b) => (1 - spx[b - 1] / Math.max(...spx.slice(a, b))) * 100) }, tr: { group: 'damage', name: 'S&P 500 distance below its 200-day average', a: roll(200, (a, b) => (1 - spx[b - 1] / mean(spx.slice(a, b))) * 100) },
  sm: { group: 'breadth', name: 'Small companies lagging large, 63 days', a: roll(63, (a, b) => (spx[b - 1] / spx[a] - rut[b - 1] / rut[a]) * 100) }, co: { group: 'contagion', name: 'Large and small company correlation, 63 days', a: corr(rs, rr, 63) },
};
const pct = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, rollingPct(v.a)])), z = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, robustZ(v.a.slice(-1100)).at(-1)])), groups = [...new Set(Object.values(raw).map((v) => v.group))];
// Correlated readings are averaged inside their group first, so three volatility measures are one vote.
const byGroup = (i) => Object.fromEntries(groups.map((g) => { const v = Object.keys(raw).filter((k) => raw[k].group === g).map((k) => pct[k][i]).filter((x) => x !== null); return [g, v.length ? mean(v) : null]; }));
const score = dates.map((_, i) => { const g = Object.values(byGroup(i)).filter((x) => x !== null); return g.length === groups.length ? mean(g) : null; }), first = score.findIndex((x) => x !== null), flat = dates.map((_, i) => { const v = Object.keys(raw).map((k) => pct[k][i]).filter((x) => x !== null); return score[i] === null ? null : mean(v); });
const ev = events(spx), cut = dates.findIndex((d) => d >= '2007-01-01'), rivals = { score: ['Market stress score', score], vix: ['Volatility index alone', pct.vix], trend: ['Below the 200-day average', raw.tr.a.map((x, i) => (score[i] === null || x === null ? null : x > 0 ? 99 : 0))], flat: ['Score without grouping', flat] };
const pub = (r) => { const { hits, miss, falseAt, ...o } = r; return { ...o, hits: hits.map((h) => ({ date: dates[h.e.hit], lead: h.lead })), miss: miss.map((e) => dates[e.hit]), falseAt: falseAt.map((i) => dates[i]) }; };
const tests = {}; for (const [k, [name, s]] of Object.entries(rivals)) { const th = k === 'trend' ? 90 : pickThreshold(s, ev, { from: first, to: cut }); tests[k] = { name, threshold: th, in: pub(evaluate(s, ev, th, { from: first, to: cut })), out: pub(evaluate(s, ev, th, { from: cut, to: n })) }; }
// Does a high score say anything about the next quarter? Non-overlapping days only.
const fwd = (i, k) => (i + k < n ? (spx[i + k] / spx[i] - 1) * 100 : null), worst = (i, k) => (i + k < n ? (Math.min(...spx.slice(i + 1, i + k + 1)) / spx[i] - 1) * 100 : null), buckets = [[0, 25], [25, 50], [50, 75], [75, 101]].map(([a, b]) => { const r = [], w = []; for (let i = cut; i + 63 < n; i += 21) if (score[i] >= a && score[i] < b) { r.push(fwd(i, 63)); w.push(worst(i, 63)); } return { from: a, to: Math.min(100, b), n: r.length, fwd: +mean(r).toFixed(1), worst: +median(w).toFixed(1), drop10: +(w.filter((x) => x <= -10).length / (w.length || 1)).toFixed(2) }; });
const month = dates.map((d, i) => (i === n - 1 || dates[i + 1].slice(0, 7) !== d.slice(0, 7) ? i : -1)).filter((i) => i >= 0), L = n - 1, r1 = (x) => (x === null ? null : +x.toFixed(1));
const regime = (i) => (raw.tr.a[i] > 0 ? 'below its 200-day average' : 'above its 200-day average'), base = {}; for (const g of ['above its 200-day average', 'below its 200-day average']) { const s = []; for (let i = first; i < n; i++) if (regime(i) === g) s.push(score[i]); base[g] = { n: s.length, now: r1((100 * s.filter((x) => x < score[L]).length) / s.length) }; }
writeFileSync('public/intel/data/stress.json', JSON.stringify({
  built: new Date().toISOString().slice(0, 10), asOf: dates[L], from: dates[first], source: 'S&P 500, Russell 2000, volatility index and gold daily closes from Financial Modeling Prep. Derived values only.',
  rule: 'An event is a close 15% below the one-year high. Percentiles use the previous ten years. Thresholds were chosen on data to the end of 2006 and applied unchanged from 2007.',
  now: { score: r1(score[L]), groups: Object.fromEntries(Object.entries(byGroup(L)).map(([k, v]) => [k, r1(v)])), regime: regime(L), regimeRank: base, month: r1(score[L - 21]), quarter: r1(score[L - 63]) }, indicators: Object.entries(raw).map(([k, v]) => ({ key: k, name: v.name, group: v.group, value: +v.a[L].toFixed(2), pct: r1(pct[k][L]), z: r1(z[k]) })),
  events: ev.filter((e) => e.hit >= first).map((e) => ({ peak: dates[e.peak], hit: dates[e.hit], trough: dates[e.trough], low: r1(e.low * 100), end: e.end ? dates[e.end] : null, sample: e.hit < cut ? 'chosen on' : 'tested on' })), tests, buckets,
  series: month.filter((i) => i >= first).map((i) => [dates[i].slice(0, 7), r1(score[i]), r1(pct.vix[i])]),
}));

// MIRROR: describe each month by six numbers, find the closest past months, and check honestly if that helps.
const feat = { vix: ['Volatility index percentile', (i) => pct.vix[i]], rv: ['Realised volatility percentile', (i) => pct.rv[i]], dd: ['Distance below the one-year high', (i) => pct.dd[i]], sm: ['Small-company lag', (i) => pct.sm[i]], yr: ['Return over the past year', (i) => (spx[i] / spx[i - 252] - 1) * 100], hf: ['Return over the past six months', (i) => (spx[i] / spx[i - 126] - 1) * 100] };
const F = Object.keys(feat), M = month.filter((i) => i >= first), X = new Map(M.map((i) => [i, F.map((k) => feat[k][1](i))]));
function nearest(i, pool, k = 8) { const sc = F.map((_, q) => sd(pool.map((j) => X.get(j)[q])) || 1), d = pool.map((j) => ({ j, d: Math.sqrt(mean(F.map((_, q) => ((X.get(i)[q] - X.get(j)[q]) / sc[q]) ** 2))) })).sort((a, b) => a.d - b.d), out = []; for (const x of d) if (out.every((y) => Math.abs(y.j - x.j) > 126)) { out.push(x); if (out.length === k) break; } return out; }
const wf = []; for (const i of M) { const pool = M.filter((j) => j < i - 63); if (pool.length < 96 || i + 63 >= n) continue; const nn = nearest(i, pool); wf.push({ i, d: mean(nn.map((x) => x.d)), p: mean(nn.map((x) => fwd(x.j, 63))), b: mean(pool.map((j) => fwd(j, 63))), y: fwd(i, 63) }); }
const mse = (f) => mean(wf.map((w) => (w.y - f(w)) ** 2)), skill = 1 - mse((w) => w.p) / mse((w) => w.b), diffs = wf.map((w) => (w.y - w.b) ** 2 - (w.y - w.p) ** 2), nn = nearest(L, M.filter((j) => j < L - 252)), dist = mean(nn.map((x) => x.d)), typical = wf.map((w) => w.d).sort((a, b) => a - b), rank = typical.filter((x) => x < dist).length / typical.length, all = M.filter((i) => i + 252 < n);
const fan = [21, 63, 126, 252].map((k) => { const a = nn.map((x) => fwd(x.j, k)), b = all.map((i) => fwd(i, k)); return { days: k, analog: r1(median(a)), low: r1(Math.min(...a)), high: r1(Math.max(...a)), up: a.filter((x) => x > 0).length, base: r1(median(b)), baseUp: +(b.filter((x) => x > 0).length / b.length).toFixed(2), worst: r1(Math.min(...nn.map((x) => worst(x.j, k)))) }; });
writeFileSync('public/intel/data/mirror.json', JSON.stringify({ asOf: dates[L], features: F.map((k, q) => ({ key: k, name: feat[k][0], now: r1(X.get(L)[q]) })), analogs: nn.map((x) => ({ month: dates[x.j].slice(0, 7), distance: +x.d.toFixed(2), values: X.get(x.j).map(r1), fwd: [21, 63, 126, 252].map((k) => r1(fwd(x.j, k))) })), distance: +dist.toFixed(2), distanceRank: +rank.toFixed(2), fan, months: M.length, test: { months: wf.length, skill: +skill.toFixed(3), ci: bootMean(diffs, { reps: 800 }).map((x) => +x.toFixed(2)), direction: +(wf.filter((w) => w.p > 0 === w.y > 0).length / wf.length).toFixed(2), always: +(wf.filter((w) => w.y > 0).length / wf.length).toFixed(2) } }));
console.log('dates', dates[0], dates[L], n, 'first score', dates[first]);
