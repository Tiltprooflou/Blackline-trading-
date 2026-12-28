// OUTPUT B. Reads a finished setup and the founder's account, and returns advice. It cannot reach the
// War Room: nothing in this file is imported by discovery code, and a test enforces that.
import { DESKS } from './instruments.js';
// Defaults are the 25K row of the 2027 Trading Rulebook, section 4. RULEBOOK holds what does not change with size.
export const RULEBOOK = { instrument: 'NQ', perSession: 4, lossRun: 2, asiaDone: 500, sizes: { 25000: { perTrade: 125, dailyLimit: 500 }, 50000: { perTrade: 250, dailyLimit: 950 } } };
export const DEFAULT_ACCOUNT = { size: 25000, perTrade: 125, dailyLimit: 500, weeklyLimit: 750, dayPnl: 0, weekPnl: 0, tradesToday: 0, maxTrades: 8, sessionTrades: 0, lossRun: 0, asiaPnl: 0, asiaBad: false, yesterday: 0, maxContracts: 10, trailingLeft: 0, prefStop: 0, from: '', to: '' };
// What the rulebook says before size is even discussed. The founder types in the counts.
export function rulebook(a, acct, nowMin) {
  const out = [], asia = nowMin >= 1080 || nowMin < 120, ok = (min) => (asia ? min >= 1190 && min <= 1380 : min >= 590 && min <= 960);
  if (a.desk !== RULEBOOK.instrument) out.push(`Your rulebook trades MNQ only. ${a.desk} is research`);
  if (nowMin != null && !ok(nowMin)) out.push('Outside your windows: 7:50 to 11 pm, and New York from 9:50 am');
  if (acct.sessionTrades >= RULEBOOK.perSession) out.push(`You have taken ${acct.sessionTrades} trades this session. Four is the limit`);
  if (acct.lossRun >= RULEBOOK.lossRun) out.push('Two losses in a row end the session');
  if (acct.asiaBad && !asia) out.push('Asia went badly, so New York is off today');
  if (asia && acct.asiaPnl >= RULEBOOK.asiaDone) out.push(`Asia is done at +$${RULEBOOK.asiaDone}`);
  return out;
}
export function advise(a, acct, nowMin) {
  if (!a || a.stop == null) return null;
  const D = DESKS[a.desk], per = (a.risk / D.tick) * D.tv, cost = 2 * D.comm + 2 * D.tv, one = per + cost;
  const limit = acct.yesterday > 0 ? Math.min(acct.dailyLimit, acct.yesterday / 2) : acct.dailyLimit, dayLeft = Math.max(0, limit + Math.min(0, acct.dayPnl)), weekLeft = Math.max(0, acct.weeklyLimit + Math.min(0, acct.weekPnl)), caps = [['per-trade limit', acct.perTrade], ['what is left today', dayLeft], ['what is left this week', weekLeft]];
  if (acct.trailingLeft > 0) caps.push(['trailing drawdown room', acct.trailingLeft]);
  const [by, cap] = caps.reduce((x, y) => (y[1] < x[1] ? y : x)), size = Math.max(0, Math.min(Math.floor(cap / one), acct.maxContracts)), bad = a.strategy ? rulebook(a, acct, nowMin) : [], warn = [];
  if (acct.tradesToday >= acct.maxTrades) bad.push(`Trade ${acct.tradesToday + 1} would break your limit of ${acct.maxTrades} a day`);
  if (dayLeft <= 0) bad.push('Your daily loss limit is already used'); if (weekLeft <= 0) bad.push('Your weekly loss limit is already used');
  if (!size && cap > 0) bad.push(`One ${D.micro} risks $${one.toFixed(2)}, more than the ${by} of $${cap.toFixed(2)}`);
  if (limit < acct.dailyLimit) warn.push(`Yesterday was green, so today's limit is half of that gain: $${limit.toFixed(0)}`);
  if (acct.from && acct.to && nowMin != null) { const m = (x) => +x.slice(0, 2) * 60 + +x.slice(3, 5), f = m(acct.from), t = m(acct.to), inside = f <= t ? nowMin >= f && nowMin < t : nowMin >= f || nowMin < t; if (!inside) warn.push(`Outside your own trading window of ${acct.from} to ${acct.to}`); }
  if (acct.prefStop > 0 && a.risk > acct.prefStop) warn.push(`The structural stop is ${a.risk.toFixed(D.dec)} points, wider than the ${acct.prefStop} you prefer`);
  if (cost / per > 0.12) warn.push(`Costs are ${Math.round((cost / per) * 100)}% of the risk`);
  if (a.status !== 'CONFIRMED') warn.push('The setup has not triggered');
  return { symbol: D.micro, perContract: per, cost, oneLoss: one, size, sizedBy: by, cap, totalRisk: size * one, reward: size * (per * a.targets[0].r - cost), ofAccount: acct.size ? (size * one) / acct.size : 0, dayLeft, weekLeft, dayAfterLoss: dayLeft - size * one, violations: bad, warnings: warn, slippage: 'Assumes one tick of slippage each way. A gap through the stop loses more.' };
}
