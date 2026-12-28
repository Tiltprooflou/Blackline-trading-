// Turns one finished run into a sequence the hall can perform. Nothing is invented here: every line is
// text the engine wrote, placed in order.
import { DESKS, DESK_KEYS, px } from '../core/instruments.js';
import { findSetup } from '../core/warroom.js';
const low = (s) => s[0].toLowerCase() + s.slice(1);
export function script(run) {
  const heard = new Set(), stale = (e) => (e.test === 'record') * 2 + heard.has(e.test), ev = [], D = Object.values(run.desks), say = (o) => ev.push(o);
  say({ round: 1, kind: 'write', title: `${D.length * 10} reports, written alone`, text: `Every specialist writes a report from the same verified bars and seals it. Nobody can see another report yet.`, ms: 5200 });
  say({ round: 1, kind: 'sealed', title: 'Reports sealed', text: `All ${D.length * 10} reports are sealed. ${D.reduce((n, d) => n + d.assessments.filter((a) => a.status === 'UNSUPPORTED').length, 0)} agents say their own side has no case.`, ms: 3600 });
  const F = run.focus && run.desks[run.focus]; if (F) { const on = F.book.filter((b) => b.status === 'active'), hit = on.find((b) => b.setup); say({ round: 1, kind: 'rule', desk: run.focus, title: hit ? `Your ${hit.name} rule fired` : 'Your playbook', text: on.length ? on.map((b) => `${on.length > 1 || !hit ? `${b.name}: ` : ''}${b.text}`).join('. ') + '.' : 'None of your strategies is on the board.', foot: hit ? 'Read out only now, after the reports were sealed.' : null, ms: 5200 }); }
  for (const d of D) { const pick = (s) => d.assessments.filter((a) => a.side === s).sort((a, b) => (b.status === 'CONFIRMED') - (a.status === 'CONFIRMED') || b.quality - a.quality)[0]; for (const a of [pick(1), pick(-1)].sort((x, y) => (x.status === 'UNSUPPORTED') - (y.status === 'UNSUPPORTED') || y.quality - x.quality)) say({ round: 2, kind: 'present', desk: d.key, who: `${d.key}.${a.agent}`, side: a.side, title: a.status === 'UNSUPPORTED' ? 'No case' : a.model, text: a.thesis, foot: a.status === 'UNSUPPORTED' ? null : `${a.status === 'CONFIRMED' ? 'Triggered' : 'Not triggered'}. Quality ${a.quality}.`, ms: 5200 }); }
  for (const d of D) { const L = d.exams.filter((e) => e.sev >= 1).sort((a, b) => stale(a) - stale(b) || (b.result === 'UNRESOLVED') - (a.result === 'UNRESOLVED') || b.sev - a.sev), used = new Set(), out = []; for (const e of L) if (!used.has(e.to) && out.length < 2) { used.add(e.to); heard.add(e.test); out.push(e); } for (const e of out) say({ round: 3, kind: 'exam', desk: d.key, who: `${d.key}.${e.by}`, to: `${d.key}.${e.to}`, text: e.q, reply: e.a, result: e.result, ms: 6400 }); }
  for (const d of D) { const p = findSetup(d, d.director.primary); say({ round: 4, kind: 'verdict', desk: d.key, who: d.director.director, title: d.director.call, text: d.director.say, call: d.director.call, side: p?.side || 0, ms: 6800 }); }
  say({ round: 5, kind: 'gather', who: 'ATLAS', title: 'Directors to the War Room', text: `${D.length === 1 ? 'The director carries the decision' : 'The directors carry their decisions'} to the table.`, ms: 6200 });
  say({ round: 5, kind: 'rank', who: 'ATLAS', title: 'Comparison across desks', text: run.atlas.ranking.length ? run.atlas.ranking.map((r) => `${r.desk} ${r.score}`).join(', ') + (run.focus ? `. ${run.focus} is the market you trade. The rest is research.` : '. Index setups on the same side share one place.') : run.focus ? 'No rule of yours has fired, so there is nothing to rank.' : 'No desk has a setup to compare.', ms: 5200 });
  const fin = run.atlas.candidates.map((c) => c.desk), ch = run.reaper.challenges.filter((c) => fin.includes(c.desk)); for (const c of ch) say({ round: 5, kind: 'strike', who: 'REAPER', desk: c.desk, title: c.verdict, text: (c.objections.find((o) => !/settled trades/.test(o.text)) || c.objections[0])?.text || 'I found nothing material.', foot: c.objections.length > 1 ? `${c.objections.length - 1} more on the decision board` : null, verdict: c.verdict, ms: 6000 });
  say({ round: 5, kind: 'close', who: 'ATLAS', title: 'For the founder', text: run.atlas.say, ms: 7000 });
  return ev;
}
export const ROUNDS = ['Independent reports', 'Presentations', 'Cross-examination', 'Directors decide', 'War Room'];
export const planLine = (a) => { const D = DESKS[a.desk]; return `${a.side > 0 ? 'Long' : 'Short'} ${px(D, a.entry)}, stop ${px(D, a.stop)}, target ${px(D, a.targets[0].price)}`; };
export { DESK_KEYS, low };
