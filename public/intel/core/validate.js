// Walk-forward validation. At every decision the agents see only track records that had already settled.
import { bootMean, mean, rng, sd, wilson } from './util.js';
import { DESKS, DESK_KEYS } from './instruments.js';
import { runWarRoom, weigh, RULES } from './warroom.js';
import { resolve, SPECIALISTS, sideOf, BULLS, BEARS } from './specialists.js';

export const TIMES = [590, 600, 630, 660, 690, 1185, 1200, 1260, 1320];
export const POLICIES = {
  full: 'Full organization', noReaper: 'Without REAPER', noIndep: 'Shared facts counted twice', votes: 'Majority vote', pair: 'One bull and one bear', solo: 'Best single setup, no debate', coin: 'Coin flip',
};
export const sampleLabel = (n) => (n < 30 ? 'INSUFFICIENT' : n < 100 ? 'PRELIMINARY' : 'MEASURED');
const stats = (r) => ({ n: r.length, exp: r.length ? +mean(r).toFixed(3) : null, ci: bootMean(r)?.map((x) => +x.toFixed(3)) || null, win: r.length ? +(r.filter((x) => x > 0).length / r.length).toFixed(3) : null, winCi: wilson(r.filter((x) => x > 0).length, r.length)?.map((x) => +x.toFixed(3)) || null, total: +r.reduce((a, b) => a + b, 0).toFixed(1), dd: drawdown(r), sharpe: r.length > 9 && sd(r) ? +(mean(r) / sd(r)).toFixed(2) : null, label: sampleLabel(r.length) });
function drawdown(r) { let e = 0, p = 0, d = 0; for (const x of r) { e += x; p = Math.max(p, e); d = Math.min(d, e - p); } return +d.toFixed(1); }

// A plain trade in one direction from the same moment: 1.5 average bars of risk for twice that.
const plain = (d, side) => ({ desk: d.key, side, status: 'CONFIRMED', kind: 'market', entry: d.price, stop: d.price - side * 1.5 * d.atr, risk: 1.5 * d.atr, targets: [{ price: d.price + side * 3 * d.atr, r: 2 }], bars: 6 });

function choose(p, run, d, coin) {
  const conf = d.assessments.filter((a) => a.status === 'CONFIRMED'), top = (l) => [...l].sort((a, b) => b.quality - a.quality)[0] || null, prim = d.assessments.find((a) => a.id === d.director.primary);
  if (p === 'coin') return coin < 0.3 ? plain(d, coin < 0.15 ? 1 : -1) : null;
  if (p === 'solo') return top(conf);
  if (p === 'pair') return top(conf.filter((a) => ['PHOENIX', 'VIPER'].includes(a.agent)));
  if (p === 'votes') { const n = (s) => d.assessments.filter((a) => a.side === s && a.status !== 'UNSUPPORTED').length, b = n(1) - n(-1); return b ? top(conf.filter((a) => a.side === Math.sign(b))) : null; }
  if (p === 'noIndep') { const w = [1, -1].map((s) => weigh(s, d.assessments, d.exams, d.key, d.regime, { independence: false })), l = w[0].strength >= w[1].strength ? w[0] : w[1], o = l === w[0] ? w[1] : w[0], a = top(conf.filter((x) => x.side === l.side)); return a && l.strength >= RULES.strength && l.strength - o.strength >= RULES.margin && a.quality >= RULES.quality ? a : null; }
  if (d.director.call !== 'SUPPORTED') return null;
  return p === 'noReaper' || run.reaper.challenges.find((c) => c.desk === d.key)?.verdict !== 'CHALLENGED' ? prim : null;
}

export function walkForward(tape, { warm = 20, times = TIMES, onProgress, seed = 5 } = {}) {
  const dates = tape.dates.slice(Math.min(warm, Math.max(0, tape.dates.length - 5))), coin = rng(seed + 900), closed = {}, pending = [], track = {}, pol = {}, polEnd = {}, polRows = {}, agents = {}, chance = [], minority = { cases: 0, minorityWon: 0, primaryWon: 0, both: 0 };
  for (const p in POLICIES) { pol[p] = []; polRows[p] = []; }
  for (const k of DESK_KEYS) for (const a of SPECIALISTS) agents[`${k}.${a}`] = { rows: [], seen: 0, active: 0, abst: [], act: [], miss: 0, chance: 0, uniq: [], fams: [], gaps: 0, end: -1 };
  let runs = 0, reports = 0;
  dates.forEach((date, di) => {
    // Records from earlier dates only.
    for (let q = pending.length - 1; q >= 0; q--) if (pending[q].date < date) { const x = pending.splice(q, 1)[0]; (closed[x.key] ??= []).push(x); }
    for (const key in closed) { const r = closed[key].map((x) => x.r); track[key] = { n: r.length, exp: mean(r), ci: bootMean(r, { reps: 120 }) }; }
    const day = [...times].sort((a, b) => ((a + 360) % 1440) - ((b + 360) % 1440));
    for (const min of day) {
      const run = runWarRoom(tape, { date, min, track }); if (run.error) continue; runs++; reports += Object.keys(run.desks).length * 10;
      for (const d of Object.values(run.desks)) {
        const bars = tape.m[d.key], base = { 1: resolve(bars, d.at, plain(d, 1)), [-1]: resolve(bars, d.at, plain(d, -1)) }, res = {};
        if (base[1].state !== 'OPEN' && base[-1].state !== 'OPEN') chance.push({ date, min, desk: d.key, long: +base[1].r.toFixed(3), short: +base[-1].r.toFixed(3) });
        for (const a of d.assessments) {
          const key = `${d.key}.${a.agent}`, g = agents[key], b = base[a.side]; g.seen++; if (a.missing.some((m) => /volume/i.test(m))) g.gaps++;
          if (b.state !== 'OPEN') { if (b.r > 0) { g.chance++; if (a.status === 'UNSUPPORTED') g.miss++; } if (a.status === 'UNSUPPORTED') g.abst.push(b.r <= 0 ? 1 : 0); else g.act.push(b.r <= 0 ? 1 : 0); }
          if (a.status === 'UNSUPPORTED') continue; g.active++;
          const mates = d.assessments.filter((x) => x !== a && x.side === a.side && x.status !== 'UNSUPPORTED'); g.uniq.push(mean(a.support.map((e) => (mates.some((m) => m.support.some((f) => f.src === e.src)) ? 0 : 1)))); g.fams.push(new Set(a.support.map((e) => e.fam)).size);
          const r = resolve(bars, d.at, a); res[a.id] = r;
          if (a.status !== 'CONFIRMED' || !r.filled || r.state === 'OPEN' || d.at <= g.end) continue; g.end = r.end;
          // Calibration: the forecast is the agent's own earlier hit rate at this quality, pulled toward one half of break-even.
          const be = 1 / (1 + a.targets[0].r), past = (closed[key] || []).filter((x) => (x.q >= 70) === (a.quality >= 70)), p = (past.filter((x) => x.hit).length + 8 * be) / (past.length + 8);
          let bad = null; if (r.state === 'STOPPED') { bad = 0; for (let j = r.end + 1; j < bars.length && bars[j].d === date && j <= d.at + DESKS[d.key].k.hold; j++) if (a.side > 0 ? bars[j].h >= a.targets[0].price : bars[j].l <= a.targets[0].price) { bad = 1; break; } }
          const row = { key, date, min, r: r.r, hit: r.state === 'TARGET' ? 1 : 0, p, be, q: a.quality, regime: a.regime, state: r.state, bad }; g.rows.push(row); pending.push(row);
        }
        const P = res[d.director.primary]; if (P?.filled && P.state !== 'OPEN') for (const m of run.minority.filter((x) => x.desk === d.key).slice(0, 1)) { const M = res[m.id]; if (!M?.filled || M.state === 'OPEN') continue; minority.cases++; if (M.r > 0 && P.r <= 0) minority.minorityWon++; else if (P.r > 0 && M.r <= 0) minority.primaryWon++; else minority.both++; }
        for (const p in POLICIES) { const c = coin.u(), a = choose(p, run, d, c); if (!a || d.at <= (polEnd[p + d.key] ?? -1)) continue; const r = resolve(bars, d.at, a); if (!r?.filled || r.state === 'OPEN') continue; polEnd[p + d.key] = r.end; pol[p].push(r.r); polRows[p].push({ date, min, desk: d.key, side: a.side, r: +r.r.toFixed(3), risk: +a.risk.toFixed(4), regime: d.regime }); }
      }
    }
    onProgress?.((di + 1) / dates.length);
  });
  const league = Object.entries(agents).map(([key, g]) => grade(key, g, dates));
  return { source: tape.label, real: tape.real, seed: tape.seed ?? null, from: dates[0], to: dates.at(-1), dates: dates.length, runs, assessments: reports, policies: Object.fromEntries(Object.keys(POLICIES).map((p) => [p, { ...stats(pol[p]), name: POLICIES[p] }])), rows: polRows, chance, league, minority, track, tests: league.length + Object.keys(POLICIES).length };
}

function grade(key, g, dates) {
  const [desk, agent] = key.split('.'), r = g.rows.map((x) => x.r), s = stats(r), cut = dates[Math.max(0, dates.length - 20)], recent = g.rows.filter((x) => x.date >= cut).map((x) => x.r), reg = {};
  for (const x of g.rows) (reg[x.regime] ??= []).push(x.r);
  const brier = g.rows.length > 9 ? mean(g.rows.map((x) => (x.p - x.hit) ** 2)) : null, ref = g.rows.length > 9 ? mean(g.rows.map((x) => (x.be - x.hit) ** 2)) : null, bad = g.rows.filter((x) => x.bad !== null);
  const o = {
    key, desk, agent, side: sideOf(agent), ...s, recent: { n: recent.length, exp: recent.length ? +mean(recent).toFixed(3) : null },
    calibration: brier === null ? null : +(1 - brier / ref).toFixed(3), falsePositive: r.length ? +(g.rows.filter((x) => x.state === 'STOPPED').length / r.length).toFixed(3) : null,
    invalidation: bad.length > 4 ? +(1 - mean(bad.map((x) => x.bad))).toFixed(3) : null, missed: g.chance ? +(g.miss / g.chance).toFixed(3) : null,
    abstention: g.abst.length ? +(mean(g.abst)).toFixed(3) : null, abstainRate: g.seen ? +(g.abst.length / Math.max(1, g.abst.length + g.act.length)).toFixed(3) : null, abstainLift: g.abst.length && g.act.length ? +(mean(g.abst) - mean(g.act)).toFixed(3) : null,
    unique: g.uniq.length ? +mean(g.uniq).toFixed(3) : null, families: g.fams.length ? +mean(g.fams).toFixed(2) : null, integrity: g.seen ? +(1 - g.gaps / g.seen).toFixed(3) : null,
    regimes: Object.fromEntries(Object.entries(reg).map(([k, a]) => [k, { n: a.length, exp: +mean(a).toFixed(2) }])),
  };
  o.rank = o.ci && o.n >= 30 ? o.ci[0] : null; o.rec = recommend(o); return o;
}
// Rules, not opinions. A winning streak cannot promote anyone, and nothing here changes production.
export function recommend(o) {
  const good = Object.values(o.regimes).filter((x) => x.n >= 10 && x.exp > 0).length;
  if (o.n < 30) return { act: 'KEEP COLLECTING', why: `${o.n} settled trades. Nothing can be concluded under 30.` };
  if (o.ci[1] < 0 && o.n >= 100) return { act: 'REVIEW FOR RETIREMENT', why: `The whole 90% range is below zero over ${o.n} trades.` };
  if (o.ci[1] < 0) return { act: 'RETRAIN', why: `The 90% range is below zero, on only ${o.n} trades.` };
  if (o.invalidation !== null && o.invalidation < 0.6) return { act: 'RESEARCH STOPS', why: `${Math.round((1 - o.invalidation) * 100)}% of stopped trades later reached the target.` };
  if (o.ci[0] > 0 && o.n >= 100 && good >= 2) return { act: 'CANDIDATE FOR MORE WEIGHT', why: `The 90% range is above zero over ${o.n} trades and ${good} regimes. Confirm on new data first.` };
  return { act: 'NO CHANGE', why: 'The range includes zero. No edge is shown and none is ruled out.' };
}
export const rankLeague = (l) => [...l].sort((a, b) => (b.rank ?? -99) - (a.rank ?? -99) || b.n - a.n);
export const PAIRS = BULLS.map((b, i) => [b, BEARS[i]]);
export const chanceWinners = (tests) => +(tests * 0.05).toFixed(1); // expected number of 90% ranges above zero by luck alone
