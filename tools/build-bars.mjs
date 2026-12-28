// Turns Databento ohlcv-1m CSV files (plain or .zst, one market each, every expiry) into the 5-minute files
// the War Room reads. Usage: node tools/build-bars.mjs <out folder> <file> [<file> ...]
// Your data licence covers your own use. Keep the output out of the repository.
import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib'; import rl from 'node:readline';
import { et, addDays } from '../public/intel/core/util.js'; import { DESKS } from '../public/intel/core/instruments.js';
const ROOT = Object.fromEntries(Object.entries(DESKS).flatMap(([k, d]) => [[k, k], [d.micro, k]])), OUTRIGHT = /^([A-Z0-9]{2,3}?)([FGHJKMNQUVXZ])(\d{1,2})$/;
const hours = new Map(), clock = (t) => { const h = Math.floor(t / 36e5); let o = hours.get(h); if (o === undefined) { const e = et(h * 36e5); o = { date: e.date, min: e.min }; hours.set(h, o); } return { date: o.date, min: o.min + Math.floor((t - h * 36e5) / 6e4) }; };
const weekend = (d) => [0, 6].includes(new Date(d + 'T12:00:00Z').getUTCDay()), roll = (d) => { let x = addDays(d, 1); while (weekend(x)) x = addDays(x, 1); return x; };

export async function read(file, size = 3e5) { // contract -> trade date -> five-minute bars
  let s = fs.createReadStream(file); if (file.endsWith('.zst')) s = s.pipe(zlib.createZstdDecompress()); const by = new Map(), c = {}; let head = null, key = null, rows = 0, bad = 0;
  for await (const line of rl.createInterface({ input: s })) {
    const f = line.split(','); if (!head) { head = f; f.forEach((h, i) => { c[h.trim()] = i; }); for (const h of ['ts_event', 'open', 'high', 'low', 'close', 'volume', 'symbol']) if (c[h] === undefined) throw new Error(`Column missing: ${h}`); continue; }
    const m = OUTRIGHT.exec(f[c.symbol]); if (!m || !ROOT[m[1]]) continue; if (key && ROOT[m[1]] !== key) throw new Error('One market per file, please.'); key = ROOT[m[1]];
    const raw = f[c.ts_event], t = /^\d+$/.test(raw) ? Math.floor(+raw / 1e6) : Date.parse(raw.slice(0, 19) + 'Z'), p = (h) => { const x = +f[c[h]]; return x > 1e8 ? x / 1e9 : x; }, o = p('open'), h = p('high'), l = p('low'), cl = p('close'), v = +f[c.volume];
    if (![t, o, h, l, cl, v].every(Number.isFinite) || h < Math.max(o, cl) || l > Math.min(o, cl) || l <= 0) { bad++; continue; } rows++;
    const e = clock(t), d = e.min >= 1080 ? roll(e.date) : weekend(e.date) ? null : e.date; if (!d) { bad++; continue; }
    const q = Math.floor(t / size) * size; let days = by.get(m[0]); if (!days) by.set(m[0], (days = new Map())); let day = days.get(d); if (!day) days.set(d, (day = { v: 0, bars: [] })); const last = day.bars.at(-1); day.v += v;
    if (last && last.t === q) { last.h = Math.max(last.h, h); last.l = Math.min(last.l, l); last.c = cl; last.v += v; } else day.bars.push({ t: q, o, h, l, c: cl, v });
  }
  return { key, by, rows, bad };
}
// One continuous series. The contract for a date is the one that traded most on the date before, so the
// switch uses nothing from the future. Older prices are shifted by the gap between the two contracts, which
// keeps every distance in points true. The newest contract is never shifted.
export function join({ key, by }) {
  const dates = [...new Set([...by.values()].flatMap((d) => [...d.keys()]))].sort(), segs = [], rolls = []; let cur = null;
  dates.forEach((d, i) => {
    const prev = dates[i - 1], rank = prev ? [...by].map(([s, m]) => [s, m.get(prev)?.v || 0]).sort((a, b) => b[1] - a[1]) : [...by].map(([s, m]) => [s, m.get(d)?.v || 0]).sort((a, b) => b[1] - a[1]), best = rank[0][0];
    if (cur && best !== cur && by.get(best).get(d)) { const A = new Map(by.get(cur).get(prev).bars.map((b) => [b.t, b.c])), g = by.get(best).get(prev).bars.filter((b) => A.has(b.t)).map((b) => b.c - A.get(b.t)).sort((x, y) => x - y); if (g.length < 5) throw new Error(`Cannot join ${cur} to ${best} on ${d}`); rolls.push({ date: d, from: cur, to: best, gap: g[g.length >> 1] }); cur = best; } else cur ??= best;
    const day = by.get(cur).get(d); if (day) segs.push({ d, sym: cur, bars: day.bars, roll: rolls.length });
  });
  const tick = DESKS[key].tick, shift = rolls.map((_, i) => rolls.slice(i).reduce((a, r) => a + r.gap, 0)).concat(0), q = (x) => +(Math.round(x / tick) * tick).toFixed(4);
  return { key, rolls, segs, bars: segs.flatMap((s) => s.bars.map((b) => ({ t: b.t, o: q(b.o + shift[s.roll]), h: q(b.h + shift[s.roll]), l: q(b.l + shift[s.roll]), c: q(b.c + shift[s.roll]), v: b.v }))) };
}
export const csv = (bars) => 'time,open,high,low,close,volume\n' + bars.map((b) => [b.t / 1000, b.o, b.h, b.l, b.c, b.v].join()).join('\n') + '\n';
if (process.argv[1] && path.resolve(process.argv[1]) === new URL(import.meta.url).pathname) {
  const [out, ...files] = process.argv.slice(2); if (!files.length) { console.error('Usage: node tools/build-bars.mjs <out folder> <file> [<file> ...]'); process.exit(1); } fs.mkdirSync(out, { recursive: true });
  for (const f of files) { const r = await read(f), j = join(r); fs.writeFileSync(path.join(out, `${j.key}.csv`), csv(j.bars)); console.log(`${j.key}.csv: ${j.bars.length} bars, ${j.segs[0].d} to ${j.segs.at(-1).d}, ${j.rolls.length} contract changes, ${r.bad} of ${r.rows + r.bad} rows skipped`); }
}
