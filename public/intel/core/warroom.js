// The BLACKLINE War Room. Five rounds, sealed first assessments, evidence weighed by independence.
// With a `book`, only the founder's own strategies can put a setup on the table and the specialists argue
// about it. Without one, the specialists' ideas compete: that mode exists to score them in validate.js.
// Nothing here knows the founder's account: money lives in risk.js and cannot change a finding.
import { clamp, seal } from './util.js';
import { DESKS, DESK_KEYS } from './instruments.js';
import { snapshot, fmtPx } from './features.js';
import { indexAt } from './tape.js';
import { frontContract, sessionAt, SESSION_NAME } from './calendar.js';
import { assess, against, resolve, SPECIALISTS, BULLS, BEARS, peersOf } from './specialists.js';
import { bookAt, settle, DEFAULT_BOARD } from './playbook.js';

const nh = (n, w) => `${n || 'no'} ${w}${n === 1 ? '' : 's'}`;
export const FAMILIES = { structure: 'Structure', value: 'Auction value', liquidity: 'Liquidity', flow: 'Order flow', imbalance: 'Imbalance', momentum: 'Momentum', intermarket: 'Intermarket' };
const FIT = { // how relevant a family of evidence is in each regime
  'trend up': { structure: 1.15, momentum: 1.2, liquidity: 0.85, value: 0.95 }, 'trend down': { structure: 1.15, momentum: 1.2, liquidity: 0.85, value: 0.95 },
  balanced: { momentum: 0.65, liquidity: 1.2, value: 1.2 }, compression: { momentum: 1.05, structure: 0.9 }, 'volatile rotation': { momentum: 0.8, liquidity: 1.15, structure: 0.9 },
};
const dirWord = (x) => (x > 0 ? 'bullish' : 'bearish');
const act = (x) => (x > 0 ? 'long' : 'short');
const live = (a) => a.status !== 'UNSUPPORTED';

// Shrink a track record toward zero until the sample is large enough to mean something.
export const reliability = (h) => (h && h.n ? clamp(1 + (h.exp * h.n) / (h.n + 80), 0.6, 1.4) : 1);

/* ---- Round 3: cross-examination ------------------------------------------------------------ */
const TESTS = {
  noise: (a, s) => a.risk < 0.8 * DESKS[s.key].k.noise * s.A && { sev: 2, q: `Your stop is ${fmtPx(s, a.risk)} points away and a normal bar is ${fmtPx(s, s.A)}. Why is that not noise?`, ans: null },
  hour: (a, s) => s.s60.dir === -a.side && { sev: 2, q: `The hourly structure is ${a.side > 0 ? 'down' : 'up'}. Why fight it?`, ans: a.support.some((e) => ['liquidity', 'flow'].includes(e.fam) && e.w >= 0.7) ? 'My target is a rotation inside the hour, and my evidence is liquidity and flow, not trend.' : null },
  record: (a) => { const h = a.history; if (!h || h.n < 30) return { sev: 1, q: `You have ${h?.n || 0} settled trades of this kind here. What is your evidence that it works?`, ans: null }; if (h.ci && h.ci[1] < 0) return { sev: 3, q: `Your last ${h.n} lost ${Math.abs(h.exp).toFixed(2)}R each and the whole range is negative. Why should this one count?`, ans: null }; if (h.ci && h.ci[0] < 0) return { sev: 1, q: `Your ${h.n} trades average ${h.exp.toFixed(2)}R and the range includes zero. That is not an edge yet.`, ans: null }; return null; },
  path: (a, s) => { const T = a.targets[0].price, g = s.g5.find((x) => x.side === -a.side && x.inv === null && (a.side > 0 ? x.lo > a.entry && x.lo < T : x.hi < a.entry && x.hi > T)); return g && { sev: 2, q: `There is an open ${dirWord(-a.side)} gap at ${fmtPx(s, a.side > 0 ? g.lo : g.hi)}, before your first target. How do you get through it?`, ans: a.side * s.s15.dir > 0 ? 'The 15-minute trend is with me. I expect that gap to be closed through.' : null }; },
  stretched: (a, s) => a.side * s.zVwap > 1.5 && { sev: 2, q: `You are ${a.side > 0 ? 'buying' : 'selling'} ${Math.abs(s.zVwap).toFixed(1)} deviations ${a.side > 0 ? 'above' : 'below'} VWAP. Who is left to push it?`, ans: s.regime === (a.side > 0 ? 'trend up' : 'trend down') ? 'This is a trend regime. Distance from VWAP is normal in one.' : null },
  waiting: (a) => a.status === 'FORMING' && { sev: 1, q: 'Nothing has triggered. What do you actually have?', ans: null, concede: `Only a condition: ${a.trigger[0].toLowerCase() + a.trigger.slice(1)}. Without it there is no trade.` },
  peers: (a, s) => { const p = peersOf(s), x = p.filter((q) => q.s15.dir === -a.side); return p.length > 0 && x.length === p.length && { sev: 2, q: `${x.map((q) => q.key).join(' and ')} are both ${a.side > 0 ? 'down' : 'up'} on 15 minutes. Why is ${s.key} different?`, ans: a.support.some((e) => e.fam === 'intermarket') ? 'That divergence is my evidence, not my problem.' : null }; },
  flow: (a, s) => s.flow && a.side * s.flow.d6 < -0.05 && { sev: 2, q: `Net delta over 30 minutes is ${s.flow.d6 < 0 ? '−' : '+'}${Math.abs(Math.round(s.flow.d6 * 100))}%. The tape is against you.`, ans: a.support.some((e) => ['flow.absorb', 'flow.divergence', 'flow.trapped'].includes(e.src)) ? 'Yes, and price is not following it. That is the point of my setup.' : null },
  cost: (a, s) => { const D = DESKS[s.key], c = (((2 * D.comm) / D.tv + 2) * D.tick) / a.risk; return c > 0.12 && { sev: c > 0.25 ? 3 : 2, q: `Commission and slippage take ${c.toFixed(2)}R of this trade. Did you count that?`, ans: null }; },
  shared: (a, s, team) => { const mates = team.filter((b) => b !== a && b.side === a.side && live(b)), all = a.support.length > 0 && a.support.every((e) => mates.some((b) => b.support.some((f) => f.src === e.src))); return all && { sev: 1, q: 'Everything you cite has already been cited by your own division. What do you add?', ans: null }; },
  extended: (a, s) => s.adr && s.dr.h - s.dr.l > 0.9 * s.adr && a.side * (s.posDay - 0.5) > 0.25 && { sev: 2, q: `The day has already covered ${Math.round(((s.dr.h - s.dr.l) / s.adr) * 100)}% of its average range in your direction. What is left?`, ans: null },
};
// Each examiner opens with the question its own discipline asks best.
const FIRST = { APOLLO: ['hour', 'stretched'], PHOENIX: ['path', 'noise'], FALCON: ['flow', 'waiting'], ORION: ['path', 'cost'], HERCULES: ['waiting', 'extended'], HADES: ['stretched', 'hour'], VIPER: ['peers', 'path'], COBRA: ['flow', 'extended'], ECLIPSE: ['shared', 'path'], KRAKEN: ['peers', 'cost'] };
const RIVAL = Object.fromEntries(BULLS.flatMap((b, i) => [[b, BEARS[i]], [BEARS[i], b]]));

function crossExamine(team, s) {
  const out = [];
  for (const d of team.filter(live)) {
    const foes = team.filter((x) => x.side === -d.side), best = [...foes].sort((a, b) => b.quality - a.quality)[0].agent, by = [...new Set([RIVAL[d.agent], best === RIVAL[d.agent] ? foes.find((x) => x.agent !== best).agent : best])], asked = new Set();
    for (const e of by) {
      const order = [...FIRST[e], ...Object.keys(TESTS).filter((t) => !FIRST[e].includes(t))].filter((t) => !asked.has(t));
      const hits = order.map((t, i) => ({ t, i, r: TESTS[t](d, s, team) })).filter((x) => x.r).sort((a, b) => (FIRST[e].includes(b.t) - FIRST[e].includes(a.t)) || b.r.sev - a.r.sev || a.i - b.i);
      if (!hits.length) { out.push({ by: e, to: d.agent, test: 'none', sev: 0, q: 'I looked for a flaw and did not find a material one.', a: 'Noted.', result: 'CLEAR' }); continue; }
      const { t, r } = hits[0]; asked.add(t);
      out.push({ by: e, to: d.agent, test: t, sev: r.sev, q: r.q, a: r.ans || r.concede || (r.sev >= 2 ? 'I have no answer to that. Mark it against me.' : 'Fair. Weigh it.'), result: r.ans ? 'ANSWERED' : r.sev >= 2 ? 'UNRESOLVED' : 'CONCEDED' });
    }
  }
  return out;
}
const PENALTY = { ANSWERED: 1, CONCEDED: 3, UNRESOLVED: 5, CLEAR: 0 };
const marks = (exams, who) => exams.filter((e) => e.to === who).reduce((a, e) => a + PENALTY[e.result] * Math.max(1, e.sev - 0.5), 0);

/* ---- Round 4: the director weighs evidence, not people ---------------------------------------- */
export function weigh(side, team, exams, desk, regime, { independence = true } = {}) {
  const mine = team.filter((a) => a.side === side && live(a)), seen = new Map(); let cited = 0;
  for (const a of mine) for (const e of a.support) {
    cited++; const w = e.w * (a.status === 'CONFIRMED' ? 1 : 0.6) * reliability(a.history), key = independence ? e.src : `${a.agent}:${e.src}`, o = seen.get(key);
    if (!o || o.w < w) seen.set(key, { ...e, w, by: [...(o?.by || []), a.agent] }); else o.by.push(a.agent);
  }
  const fam = {}; for (const e of seen.values()) (fam[e.fam] ??= []).push(e);
  let pro = 0; const detail = [];
  for (const f in fam) { const list = fam[f].sort((a, b) => b.w - a.w), k = (DESKS[desk].weights[f] ?? 1) * (FIT[regime]?.[f] ?? 1), v = list.reduce((x, e, i) => x + e.w * (independence ? 0.5 ** i : 1), 0) * k; pro += v; detail.push({ fam: f, v: +v.toFixed(2), n: list.length, by: [...new Set(list.flatMap((e) => e.by))] }); }
  const cs = new Map(); for (const a of mine) for (const e of a.contra) cs.set(e.src, Math.max(cs.get(e.src) || 0, e.w));
  const con = [...cs.values()].sort((a, b) => b - a).reduce((x, w, i) => x + w * 0.6 ** i, 0), pen = mine.length ? mine.reduce((x, a) => x + marks(exams, a.agent), 0) / mine.length : 0;
  const strength = mine.length ? Math.round(clamp(100 * (1 - Math.exp(-(pro - 0.5 * con) / 1.9)) - pen, 0, 100)) : 0;
  return { side, strength, heads: mine.length, confirmed: mine.filter((a) => a.status === 'CONFIRMED').length, cited, unique: seen.size, families: detail.sort((a, b) => b.v - a.v), independent: detail.filter((d) => d.v >= 0.3).length, penalty: Math.round(pen) };
}
const order = (exams) => (a, b) => (b.status === 'CONFIRMED') - (a.status === 'CONFIRMED') || b.quality - marks(exams, b.agent) - (a.quality - marks(exams, a.agent));
export const RULES = { strength: 40, margin: 10, families: 2, quality: 50 };

// The founder's rule fired. The desk supplies evidence for and against it, and cannot remove it.
function brief(P, team, s) {
  const seen = new Set(), pro = team.filter((a) => a.side === P.side && live(a)).flatMap((a) => a.support.map((e) => ({ ...e, by: a.agent }))).sort((a, b) => b.w - a.w).filter((e) => !seen.has(e.src) && seen.add(e.src)).slice(0, 5);
  return { ...P, support: pro, contra: against(s, P.side, null) };
}
function directBook(desk, team, exams, s, book) {
  const D = DESKS[desk], bull = weigh(1, team, exams, desk, s.regime), bear = weigh(-1, team, exams, desk, s.regime), on = book.filter((b) => b.status === 'active'), fired = on.filter((b) => b.setup), P = fired[0]?.setup || null, wait = on.find((b) => b.state === 'WAITING'), short = [];
  const mine = P && P.side < 0 ? bear : bull, foe = mine === bull ? bear : bull, margin = mine.strength - foe.strength;
  if (P) { if (margin < RULES.margin) short.push(margin < 0 ? `the ${dirWord(-P.side)} case is ${-margin} points stronger` : `its lead over the ${dirWord(-P.side)} case is only ${margin} points`); if (mine.strength < RULES.strength) short.push(`the ${dirWord(P.side)} case scores ${mine.strength}, under ${RULES.strength}`); if (mine.independent < RULES.families) short.push('the evidence behind it comes from fewer than two families'); }
  const call = P ? (short.length ? 'NOT SUPPORTED' : 'SUPPORTED') : wait ? 'WAITING' : 'NO SETUP', pick = (side) => team.filter((a) => a.side === side && live(a)).sort(order(exams));
  const scen = (w) => { const b = pick(w.side)[0]; return b ? { side: w.side, strength: w.strength, lead: b.agent, text: `${b.thesis} Research only: it is not one of your rules.`, families: w.families.map((f) => FAMILIES[f.fam]) } : { side: w.side, strength: 0, lead: null, text: `No ${dirWord(w.side)} specialist can support a case right now.`, families: [] }; };
  const paper = book.filter((b) => b.status !== 'active' && b.setup), no = on.length ? on.map((b) => `${b.name}: ${b.text[0].toLowerCase()}${b.text.slice(1)}`) : ['None of your strategies is on the board'];
  const say = P ? `Your ${P.agent} rule fired: ${act(P.side)} at ${fmtPx(s, P.entry)}, grade ${P.grade || 'not given'}. ${short.length ? `The desk does not agree: ${short.join('; ')}. The rule is yours, so it still goes to you, with that objection.` : `The desk agrees, ${mine.strength} to ${foe.strength}.`}` : wait ? `${wait.name} has not fired. ${wait.text}.` : `Nothing to trade in ${desk}. ${on.map((b) => `${b.name}: ${b.text[0].toLowerCase()}${b.text.slice(1)}`).join('. ')}${on.length ? '.' : 'None of your strategies is on the board.'}`;
  const no2 = P ? [`Price is more than ${fmtPx(s, 0.5 * P.risk)} points past the entry: the trade has left`, 'A major release is due within 30 minutes. No calendar feed is connected, so check this yourself'] : no, open = exams.filter((e) => e.result === 'UNRESOLVED' && (!P || team.find((a) => a.agent === e.to)?.side === P.side));
  return {
    director: D.director, desk, call, say, short, bull, bear, margin: P ? margin : Math.abs(bull.strength - bear.strength), bullScenario: scen(bull), bearScenario: scen(bear), primary: P?.id || null, alternative: fired[1]?.setup.id || paper[0]?.setup.id || null,
    reversal: { id: null, when: P ? `${P.invalid}. Your rules do not reverse a stopped trade: wait for the next one` : 'Nothing to reverse' }, noTrade: no2, disagreements: open.map((e) => ({ by: e.by, to: e.to, q: e.q })), change: P ? [P.invalid] : no, headcount: { bulls: bull.heads, bears: bear.heads, note: 'Shown for transparency. Not used in the decision.' },
  };
}

function direct(desk, team, exams, s) {
  const D = DESKS[desk], bull = weigh(1, team, exams, desk, s.regime), bear = weigh(-1, team, exams, desk, s.regime), lead = bull.strength >= bear.strength ? bull : bear, other = lead === bull ? bear : bull, margin = lead.strength - other.strength;
  const pick = (side) => team.filter((a) => a.side === side && live(a)).sort(order(exams)), mine = pick(lead.side), foe = pick(other.side), P = mine[0] || foe[0] || null, short = [];
  if (P) {
    if (lead.strength < RULES.strength) short.push(`the ${dirWord(lead.side)} case scores ${lead.strength}, under ${RULES.strength}`);
    if (margin < RULES.margin) short.push(`the two sides are only ${margin} points apart`);
    if (lead.independent < RULES.families) short.push('all of the evidence comes from one family');
    if (P.quality < RULES.quality) short.push(`the best setup scores ${P.quality}, under ${RULES.quality}`);
  }
  const call = !P ? 'NO SETUP' : short.length ? 'NOT SUPPORTED' : P.status === 'CONFIRMED' ? 'SUPPORTED' : 'CONDITIONAL';
  const A = mine.find((a) => a !== P && a.model !== P?.model) || foe.find((a) => a !== P) || null, R = foe.find((a) => a !== P && a !== A) || foe.find((a) => a !== P) || null;
  const scen = (w) => { const b = pick(w.side)[0]; return b ? { side: w.side, strength: w.strength, lead: b.agent, text: `${b.thesis} ${b.status === 'CONFIRMED' ? 'It has triggered' : 'It has not triggered'} and aims for ${fmtPx(s, b.targets[0].price)}.`, families: w.families.map((f) => FAMILIES[f.fam]) } : { side: w.side, strength: 0, lead: null, text: `No ${dirWord(w.side)} specialist can support a case right now.`, families: [] }; };
  const open = exams.filter((e) => e.result === 'UNRESOLVED'), no = [];
  no.push(`Price trades inside ${fmtPx(s, 0.3 * s.A)} points of VWAP at ${fmtPx(s, s.vwap)} with no trigger printed`);
  if (P) no.push(`Price is more than ${fmtPx(s, D.k.chase * 0.6 * s.A)} points past the entry: the trade has left`, `The setup is older than ${P.bars * 5} minutes`);
  no.push('A major release is due within 30 minutes. No calendar feed is connected, so check this yourself'); if (s.session === 'london') no.push('London is research and monitoring only by default');
  if (s.regime === 'volatile rotation') no.push('Volatility stays in its top fifteen percent while price rotates');
  const voices = `${nh(bull.heads, 'bull')} and ${nh(bear.heads, 'bear')} brought a case`, dup = lead.cited - lead.unique;
  const say = !P ? `Neither division can support a trade in ${desk}. ${voices}. I report no setup.` : `${voices}. The ${dirWord(lead.side)} side cites ${lead.cited} facts, ${lead.unique} of them distinct${dup ? `, because ${dup} ${dup === 1 ? 'is a repeat' : 'are repeats'}` : ''}, from ${lead.independent} independent ${lead.independent === 1 ? 'family' : 'families'}. ${call === 'SUPPORTED' ? `I support the ${act(P.side)} from ${P.agent}.` : call === 'CONDITIONAL' ? `I support the ${act(P.side)} from ${P.agent} only if it triggers.` : `I do not support it: ${short.join('; ')}.`}`;
  const change = []; if (other.families.length < 2) change.push(`A second independent family of ${dirWord(other.side)} evidence`); for (const a of team.filter((x) => x.side === other.side && !live(x)).slice(0, 2)) if (a.needs) change.push(`${a.agent}: ${a.needs}`); if (P) change.push(P.invalid); if (P?.status === 'FORMING') change.push(`${P.trigger} would confirm the primary`);
  return {
    director: D.director, desk, call, say, short, bull, bear, margin, bullScenario: scen(bull), bearScenario: scen(bear), primary: P?.id || null, alternative: A?.id || null,
    reversal: R ? { id: R.id, when: P ? `${P.invalid}. Then ${R.trigger[0].toLowerCase() + R.trigger.slice(1)}` : R.trigger } : { id: null, when: P ? `${P.invalid}. No ${dirWord(-P.side)} specialist has a plan ready, so wait for one` : 'Nothing to reverse' },
    noTrade: no, disagreements: open.map((e) => ({ by: e.by, to: e.to, q: e.q })), change, headcount: { bulls: bull.heads, bears: bear.heads, note: 'Shown for transparency. Not used in the decision.' },
  };
}

/* ---- Round 5: ATLAS compares, REAPER attacks ----------------------------------------------------- */
function firstLook(s) { const v = 0.5 * s.s60.dir + 0.3 * s.s15.dir + 0.2 * Math.sign(s.px - s.vwap); return { desk: s.key, dir: Math.abs(v) < 0.45 ? 0 : Math.sign(v), basis: `${s.regime}, hourly ${s.s60.dir > 0 ? 'up' : s.s60.dir < 0 ? 'down' : 'flat'}, ${s.px > s.vwap ? 'above' : 'below'} VWAP` }; }
const sgn = (x) => `${x < 0 ? '−' : '+'}${Math.abs(x).toFixed(2)}`;
function challenge(f, s, look, all, proof) {
  const a = f.setup, o = [], add = (sev, text) => o.push({ sev, text });
  if (look.dir === -a.side) add(2, `Before I saw this plan I read ${s.key} as ${dirWord(look.dir)}: ${look.basis}.`);
  if (a.strategy) { const p = proof?.[a.strategy], h = a.history; if (p) add(p.ci[1] < 0 ? 3 : p.ci[0] < 0 ? 2 : 1, `${a.agent} averaged ${sgn(p.net)}R after costs over ${p.n} trades on ${p.on}, 90% range ${sgn(p.ci[0])} to ${sgn(p.ci[1])}. ${p.ci[1] < 0 ? 'That is a losing record.' : p.ci[0] < 0 ? 'That is not proven yet.' : 'Confirm it on new data.'}${p.desk === f.desk ? '' : ` No long test on ${f.desk} exists here.`}`); else if (!(h?.n >= 30)) add(2, `${a.agent} has ${h?.n || 0} scored signals here. Under 30, nothing can be said about it.`); for (const x of (a.checks || []).filter((c) => !c[0])) add(1, `It failed one of its own checks: ${x[1]}.`); }
  for (const t of a.strategy ? ['cost', 'noise', 'extended'] : ['record', 'cost', 'noise', 'extended']) { const r = TESTS[t](a, s, []); if (r) add(r.sev, r.q); }
  const twins = all.filter((x) => x !== f && x.setup.side === a.side && x.desk !== 'GC' && f.desk !== 'GC').map((x) => x.desk); if (twins.length && !a.strategy) add(1, `${twins.join(' and ')} ${twins.length > 1 ? 'are' : 'is'} the same index bet. Taking both is one position at double size.`);
  if (a.contra.length) add(1, `Its own author admits: ${a.contra[0].text[0].toLowerCase() + a.contra[0].text.slice(1)}.`);
  if (!s.real) add(1, 'The prices are simulated. This proves the process works, not the trade.');
  const w = o.filter((x) => x.sev >= 2).length, top = Math.max(0, ...o.map((x) => x.sev));
  return { desk: f.desk, id: a.id, objections: o.sort((x, y) => y.sev - x.sev), verdict: top >= 3 || w >= 2 ? 'CHALLENGED' : w ? 'STANDS WITH OBJECTION' : 'STANDS' };
}

// Every setup on a desk: the founder's, then the specialists' own ideas.
export const findSetup = (d, id) => d.book?.find((b) => b.setup?.id === id)?.setup || d.assessments.find((a) => a.id === id) || null;

export function runWarRoom(tape, { date, min, track = {}, desks = DESK_KEYS, book = null } = {}) {
  const snaps = {}, at = {}, out = { date, min, session: sessionAt(min), source: tape.label, real: tape.real, track, absent: [], desks: {} }, order = (x) => (x >= 1080 ? x - 1440 : x); // a desk with stale bars sits out
  for (const k of desks) { const i = tape.m[k]?.length ? indexAt(tape.m[k], date, min) : -1; if (i <= 60) { out.absent.push([k, 'no bars']); continue; } const late = order(min) - order(tape.m[k][i].min) - 5; if (late > 10) { out.absent.push([k, `last bar is ${late} minutes old`]); continue; } at[k] = i; snaps[k] = snapshot(tape, k, i); }
  for (const k in snaps) snaps[k].peers = snaps;
  if (!Object.keys(snaps).length) return { ...out, error: 'There are no fresh bars at that time.' };
  out.sessionName = SESSION_NAME[out.session];
  const reaperLook = Object.values(snaps).map(firstLook); // sealed before any plan exists
  for (const k in snaps) {
    const s = snaps[k], ctx = { contract: frontContract(DESKS[k].micro, date), source: tape.label, track };
    const team = SPECIALISTS.map((n) => assess(n, s, ctx)), seals = Object.fromEntries(team.map((a) => [a.agent, seal(a)])), exams = crossExamine(team, s), mine = book && bookAt(tape.m[k], k, at[k], book).map((b) => (b.setup ? { ...b, setup: brief({ ...b.setup, contract: ctx.contract, regime: s.regime, session: s.session, history: track[`${k}.${b.name}`] || null }, team, s) } : b));
    out.desks[k] = { key: k, at: at[k], price: s.px, regime: s.regime, atr: s.A, vwap: s.vwap, z: s.zVwap, dayRange: [s.dr.l, s.dr.h], adr: s.adr, levels: s.pools.map(({ side, p, name }) => ({ side, p, name })), assessments: team, seals, exams, book: mine, director: mine ? directBook(k, team, exams, s, mine) : direct(k, team, exams, s) };
  }
  const items = Object.values(out.desks).filter((d) => d.director.primary).map((d) => { const setup = findSetup(d, d.director.primary), L = setup.side > 0 ? d.director.bull : d.director.bear; return { desk: d.key, director: d.director.director, setup, call: d.director.call, strength: L.strength, margin: d.director.margin, score: Math.round(0.45 * L.strength + 0.3 * setup.quality + 0.15 * Math.min(40, d.director.margin) * 2.5 + 10 * (setup.status === 'CONFIRMED') * reliability(setup.history)) }; }).sort((a, b) => (b.call !== 'NOT SUPPORTED') - (a.call !== 'NOT SUPPORTED') || b.score - a.score);
  const led = {}; for (const f of items) { const c = f.desk === 'GC' ? 'GC' : `index-${f.setup.side}`; f.cluster = c; f.leads = !led[c]; led[c] ??= f.desk; }
  if (book) { out.focus = book.focus || 'NQ'; out.board = book.board || DEFAULT_BOARD; for (const f of items) { f.leads = f.desk === out.focus; f.cluster = f.leads ? 'yours' : 'research'; } items.sort((a, b) => b.leads - a.leads || b.score - a.score); }
  const reaper = items.map((f) => challenge(f, snaps[f.desk], reaperLook.find((l) => l.desk === f.desk), items, book?.proof));
  const final = items.filter((f) => f.leads && (book || f.call !== 'NOT SUPPORTED')).map((f) => ({ desk: f.desk, id: f.setup.id, call: f.call, verdict: reaper.find((r) => r.id === f.setup.id).verdict }));
  const firm = final.filter((f) => f.verdict !== 'CHALLENGED');
  out.atlas = {
    ranking: items.map((f) => ({ desk: f.desk, director: f.director, id: f.setup.id, agent: f.setup.agent, side: f.setup.side, call: f.call, strength: f.strength, margin: f.margin, quality: f.setup.quality, score: f.score, cluster: f.cluster, leads: f.leads })), candidates: final,
    say: book ? sayBook(out, items, final) : !items.length ? 'No desk has a setup. Standing aside is the finding.' : !final.length ? (items.length === 1 ? 'One setup is on the board, but its director does not support it. Standing aside is the finding.' : `All ${items.length} setups are on the board, but no director supports one. Standing aside is the finding.`) : `${final.map((f) => f.desk).join(', ').replace(/, ([^,]+)$/, ' and $1')} ${final.length > 1 ? 'are' : 'is'} the best supported.${items.some((f) => !f.leads) ? ' Index setups on the same side count once.' : ''} ${firm.length ? 'The founder decides.' : 'REAPER challenges every one of them, so none goes forward clean.'}`,
  };
  out.reaper = { firstLook: reaperLook, seal: seal(reaperLook), challenges: reaper };
  out.minority = Object.values(out.desks).flatMap((d) => { const P = findSetup(d, d.director.primary); return d.assessments.filter((a) => live(a) && P && a.side !== P.side).map((a) => ({ desk: d.key, agent: a.agent, id: a.id, side: a.side, view: a.thesis, quality: a.quality, scoreBy: a.expires })); });
  out.id = `WR-${date}-${String(min).padStart(4, '0')}-${seal([out.source, Object.values(out.desks).map((d) => d.seals), ...(book ? [out.focus, out.board, Object.values(out.desks).map((d) => d.director.primary)] : [])]).slice(0, 8)}`;
  out.execution = 'DISABLED';
  return out;
}

function sayBook(out, items, final) {
  const F = out.focus, d = out.desks[F], other = items.filter((f) => f.desk !== F).map((f) => f.desk), list = other.join(', ').replace(/, ([^,]+)$/, ' and $1'), also = other.length ? ` It also fired on ${list}. You trade one market per session, so that is research.` : '';
  if (final.length) { const f = final[0], s = findSetup(d, f.id); return `Your ${s.agent} rule fired on ${F}: ${act(s.side)}. The desk ${f.call === 'SUPPORTED' ? 'agrees' : 'disagrees'} and REAPER ${{ STANDS: 'found nothing material', 'STANDS WITH OBJECTION': 'has one serious objection', CHALLENGED: 'challenges it' }[f.verdict]}. You decide.${also}`; }
  return `${d ? `No rule of yours has fired on ${F}. ${d.director.call === 'WAITING' ? d.book.find((b) => b.status === 'active' && b.state === 'WAITING').text + '.' : 'Standing aside is the plan.'}` : `${F} has no fresh bars, so there is nothing to decide.`}${other.length ? ` A rule fired on ${list}. You trade one market per session, so that is research.` : ''}`;
}

// After the fact: every plan is scored, including the ones the directors overruled.
export function scoreRun(run, tape) {
  const rows = []; for (const d of Object.values(run.desks)) for (const a of [...(d.book || []).filter((b) => b.setup).map((b) => b.setup), ...d.assessments]) { const r = a.strategy ? settle(tape.m[d.key], a) : resolve(tape.m[d.key], d.at, a); if (r) rows.push({ desk: d.key, agent: a.agent, id: a.id, side: a.side, status: a.status, primary: a.id === d.director.primary, book: !!a.strategy, minority: run.minority.some((m) => m.id === a.id), ...r }); }
  return rows;
}
// A seal is checked by hashing the assessment again; any later edit changes it.
export const verifySeals = (run) => Object.values(run.desks).every((d) => d.assessments.every((a) => seal(a) === d.seals[a.agent]));
