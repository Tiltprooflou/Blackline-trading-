// The league test on your own bars, from files made by build-bars.mjs or exported from a chart.
// Usage: node tools/test-bars.mjs <folder with YM.csv etc.> [last trade date to use] [result file]
// The result file holds averages only, never prices. The page reads public/intel/data/real.json.
// Ranges resample whole weeks, because trades close together in time are not independent.
import fs from 'node:fs'; import path from 'node:path'; import { fromFiles, parseCsv } from '../public/intel/core/tape.js'; import { POLICIES, walkForward } from '../public/intel/core/validate.js'; import { DESKS, DESK_KEYS } from '../public/intel/core/instruments.js'; import { mean, rng } from '../public/intel/core/util.js';
const [dir, to = '9999', out] = process.argv.slice(2), map = {}; if (!dir) throw new Error('Pass the folder that holds the bar files.');
for (const k of DESK_KEYS) { const f = path.join(dir, `${k}.csv`); if (!fs.existsSync(f)) continue; const p = parseCsv(fs.readFileSync(f, 'utf8')); map[k] = { ...p, bars: p.bars.filter((b) => b.d <= to) }; }
const tape = fromFiles(map), started = Date.now(), v = walkForward(tape, { warm: 20 });
const week = (d) => Math.floor((Date.parse(d + 'T12:00:00Z') / 864e5 + 3) / 7), cost = (x) => (((2 * DESKS[x.desk].comm) / DESKS[x.desk].tv + 2) * DESKS[x.desk].tick) / x.risk;
export function range(rows, val, reps = 2000, seed = 11) { const g = new Map(); for (const x of rows) { const w = week(x.date), e = g.get(w) || [0, 0]; e[0] += val(x); e[1]++; g.set(w, e); } const G = [...g.values()], r = rng(seed), o = []; if (G.length < 10) return null; for (let i = 0; i < reps; i++) { let s = 0, n = 0; for (let j = 0; j < G.length; j++) { const e = G[Math.floor(r.u() * G.length)]; s += e[0]; n += e[1]; } o.push(s / n); } o.sort((a, b) => a - b); return [o[Math.floor(reps * 0.05)], o[Math.floor(reps * 0.95)]].map((x) => +x.toFixed(3)); }
const f3 = (x) => (x === null ? '' : +x.toFixed(3)), line = (rows, val = (x) => x.r) => ({ trades: rows.length, average: f3(mean(rows.map(val))), range: range(rows, val)?.join(' to ') });
const luck = v.chance.map((x) => ({ date: x.date, desk: x.desk, r: (x.long + x.short) / 2, risk: null }));
console.log(`${Object.keys(map).join(', ')}: ${v.from} to ${v.to}, ${v.dates} trading days, ${v.runs} War Rooms, ${v.assessments} reports, ${Math.round((Date.now() - started) / 1000)} s`);
const table = {}; for (const p in POLICIES) if (p !== 'coin') table[POLICIES[p]] = { ...line(v.rows[p]), beforeCosts: f3(mean(v.rows[p].map((x) => x.r + cost(x)))) }; table['Coin flip, every decision time'] = line(luck); console.table(table);
const F = v.rows.full, years = [...new Set(F.map((x) => x.date.slice(0, 4)))].sort(); console.log('Full organization, by year'); console.table(Object.fromEntries(years.map((y) => [y, line(F.filter((x) => x.date.startsWith(y)))])));
console.log('Full organization, by side and session'); console.table({ long: line(F.filter((x) => x.side > 0)), short: line(F.filter((x) => x.side < 0)), 'New York': line(F.filter((x) => x.min < 1080)), Asia: line(F.filter((x) => x.min >= 1080)) });
console.log('Agents'); console.table(Object.fromEntries(v.league.filter((x) => x.n).sort((a, b) => b.exp - a.exp).map((x) => [x.key, { trades: x.n, average: x.exp, range: x.ci?.join(' to '), target: x.win, abstains: x.abstainRate, does: x.rec.act }])));
console.log('Minority', v.minority); const pack = (rows, val = (x) => x.r) => ({ n: rows.length, exp: f3(mean(rows.map(val))), ci: range(rows, val) }), full = { desks: Object.keys(map), from: v.from, to: v.to, dates: v.dates, runs: v.runs, reports: v.assessments, cost: f3(mean(F.map(cost))),
  policies: Object.fromEntries(Object.keys(POLICIES).map((p) => [p, { name: POLICIES[p], ...(p === 'coin' ? pack(luck) : { ...pack(v.rows[p]), gross: f3(mean(v.rows[p].map((x) => x.r + cost(x)))) }) }])),
  years: Object.fromEntries(years.map((y) => [y, pack(F.filter((x) => x.date.startsWith(y)))])), agents: v.league.filter((x) => map[x.desk]).map((x) => ({ key: x.key, n: x.n, exp: x.exp, ci: x.ci, act: x.rec.act, blind: x.integrity === 0 })) };
if (out) fs.writeFileSync(out, JSON.stringify(full));
