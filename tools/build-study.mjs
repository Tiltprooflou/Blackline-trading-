// Writes public/intel/data/study.json: seven ways of choosing the same trades, on tapes with no edge
// and on tapes with a planted trend. Usage: node tools/build-study.mjs [seeds] [days]
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { simulate } from '../public/intel/core/tape.js';
import { walkForward, POLICIES } from '../public/intel/core/validate.js';
import { bootMean, mean } from '../public/intel/core/util.js';
if (!isMainThread) { const v = walkForward(simulate({ ...workerData, date: '2026-12-24' })); parentPort.postMessage(Object.fromEntries(Object.entries(v.rows).map(([k, r]) => [k, r.map((x) => x.r)]))); } else {
  const seeds = +(process.argv[2] || 12), days = +(process.argv[3] || 80), out = {}, jobs = [0, 0.12].flatMap((trend) => [...Array(seeds)].map((_, i) => ({ seed: i + 1, days, trend })));
  const run = (d) => new Promise((ok, no) => { const w = new Worker(new URL(import.meta.url), { workerData: d }); w.on('message', (rows) => { const o = (out[d.trend ? 'trend' : 'control'] ??= {}); for (const k in rows) (o[k] ??= []).push(...rows[k]); ok(); }); w.on('error', no); });
  await Promise.all([...Array(Math.min(4, availableParallelism()))].map(async () => { while (jobs.length) await run(jobs.shift()); }));
  const pack = (o) => Object.fromEntries(Object.entries(o).map(([k, r]) => [k, { name: POLICIES[k], n: r.length, exp: +mean(r).toFixed(3), ci: bootMean(r, { reps: 600 }).map((x) => +x.toFixed(3)) }]));
  const res = { seeds, days, control: pack(out.control), trend: pack(out.trend) }; writeFileSync('public/intel/data/study.json', JSON.stringify(res)); for (const g of ['control', 'trend']) console.table(res[g]);
}
