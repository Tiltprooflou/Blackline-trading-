// The Global Economic Council. Each economist computes from published data, writes three scenarios and
// says what each market should feel. Scenario weights are judgement and are marked as uncalibrated.
import { mean, sd, seal, clamp } from './util.js';

const n1 = (x) => (Math.round(x * 10) / 10).toFixed(1), n2 = (x) => x.toFixed(2), sg = (x, d = 1) => `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(d)}`;
const last = (a, k = 0) => a[a.length - 1 - k], ann = (a, k) => ((last(a) / last(a, k)) ** (12 / k) - 1) * 100, mm = (a) => (last(a) / last(a, 1) - 1) * 100;
const mName = (m) => new Date(m + '-15').toLocaleString('en-US', { month: 'long', timeZone: 'UTC' });
const S = (d, k) => { const s = d.series[k]; return { ...s, at: d.months[s.v.length - 1] }; };
const print = (d, k, value, note) => { const s = S(d, k); return { name: s.name, value, note, date: mName(s.at) + ' ' + s.at.slice(0, 4), source: s.publisher, kind: 'official', revision: 'Latest published, may be revised' }; };
const rep = (d, k, value) => { const r = d.reported[k]; return { name: r.name, value: value ?? `${r.v}${r.unit === '%' ? '%' : ' ' + r.unit}`, note: r.text, date: r.date, source: new URL(r.url).hostname.replace('www.', ''), kind: r.kind, url: r.url, revision: r.kind === 'secondary' ? 'News report, verify first' : 'As shown on the publisher page' }; };
const age = (d, date) => Math.round((Date.parse(d.asOf) - Date.parse(date)) / 864e5);
// Pressure on each market runs from -2 to +2. `ch` is the channel, so two economists making the same
// argument are counted once when ORACLE adds it up.
const P = (YM, NQ, ES, GC, why) => ({ YM, NQ, ES, GC, why });
const sc = (base, up, down) => [{ name: 'Baseline', w: base[0], text: base[1] }, { name: 'Upside', w: up[0], text: up[1] }, { name: 'Downside', w: down[0], text: down[1] }];

export const ECONOMISTS = {
  MERIDIAN: { field: 'Monetary policy', ch: 'policy', run(d) {
    const f = d.reported.fomc, c = d.curve['2026-12-24'], mid = (f.v[0] + f.v[1]) / 2, gap = c['2y'] - mid, real = mid - ann(d.series.cpi.v, 3);
    return { headline: `The Fed is tightening: ${n2(f.v[0])} to ${n2(f.v[1])}% after two rises, and the two-year yield at ${n2(c['2y'])}% prices more.`, dir: gap > 0.25 ? 'tighter' : gap < -0.25 ? 'easier' : 'steady',
      prints: [rep(d, 'fomc', `${n2(f.v[0])} to ${n2(f.v[1])}%`), { name: 'Two-year yield minus policy midpoint', value: `${sg(gap, 2)} points`, date: '2026-12-24', source: 'US Treasury', kind: 'official', note: 'A positive gap means the market expects higher rates' }, { name: 'Policy rate after three-month inflation', value: `${sg(real, 1)}%`, date: 'December 2026', source: 'Computed', kind: 'computed', note: 'Close to zero is not restrictive by this measure' }],
      drivers: ['Three-month inflation well above target', 'Low jobless claims leave room to tighten'], conflict: ['Payroll growth has slowed to a crawl while the Fed is still raising'],
      scen: sc([55, 'One or two more rises in 2027, in line with the projection of 4.6%'], [20, 'Inflation cools and the Fed stops at the current range'], [25, 'Inflation stays high and the Fed goes beyond 4.6%']),
      press: P(-1, -2, -1, -1, 'Higher policy rates raise the discount rate, most of all for long-duration growth stocks, and raise the cost of holding gold'), invalid: 'The two-year yield falls below the bottom of the target range', missing: ['Futures-implied path by meeting', 'Text of member speeches'] }; } },
  CPI: { field: 'Inflation', ch: 'inflation', run(d) {
    const v = d.series.cpi.v, a3 = ann(v, 3), a6 = ann(v, 6), m = mm(v);
    return { headline: `Prices rose at a ${n1(a3)}% annual rate over three months, but ${mName(S(d, 'cpi').at)} itself was ${sg(m, 2)}%.`, dir: a3 > a6 ? 'accelerating' : 'slowing',
      prints: [print(d, 'cpi', String(last(v)), `${sg(m, 2)}% on the month`), { name: 'Three-month annual rate', value: `${n1(a3)}%`, date: 'November 2026', source: 'Computed from BLS', kind: 'computed', note: `Six-month rate is ${n1(a6)}%` }, { name: 'Brent crude', value: `$${d.market.brent.v}`, date: d.market.date, source: 'FMP quote', kind: 'market', note: `52-week range $${d.market.brent.lo} to $${d.market.brent.hi}` }],
      drivers: ['September’s 0.65% jump still sits in the three-month rate', 'Energy: Brent is far below its high but well above its low'], conflict: [`One negative month against a ${n1(a3)}% three-month trend`],
      scen: sc([50, 'Three-month rate drifts toward 3% as September drops out'], [25, 'A second soft month brings it under 2.5%'], [25, 'Energy or shelter re-accelerates and it holds near 4%']),
      press: P(-1, -1, -1, 1, 'Sticky inflation keeps policy tight for equities and supports gold as a hedge, though higher real yields fight that'), invalid: 'December prints 0.1% or lower', missing: ['Core and shelter detail', 'Consensus forecast, so no surprise can be measured'] }; } },
  LABOR: { field: 'Employment', ch: 'growth', run(d) {
    const p = d.series.payroll.v, u = d.series.unemp.v, c = d.claims.v, avg = (last(p) - last(p, 3)) / 3, c4 = mean(c.slice(-4)), sahm = mean(u.slice(-3)) - Math.min(...u.slice(0, -3).map((_, i) => mean(u.slice(Math.max(0, i - 2), i + 1))));
    return { headline: `Hiring has nearly stopped, at ${Math.round(avg)} thousand a month, yet unemployment fell to ${n1(last(u))}% and claims are very low.`, dir: 'mixed',
      prints: [print(d, 'payroll', `${sg(last(p) - last(p, 1), 0)} thousand`, `Three-month average ${Math.round(avg)} thousand`), print(d, 'unemp', `${n1(last(u))}%`, `Peak this year ${n1(Math.max(...u))}%`), { name: 'Initial claims, four-week average', value: `${n1(c4)} thousand`, date: d.claims.weeks.at(-1), source: 'Department of Labor', kind: 'official', note: 'Below 200 thousand is historically low' }],
      drivers: ['Few layoffs, few hires', 'Slow labour supply can push unemployment down without job growth'], conflict: ['Payrolls say weak, claims and unemployment say tight. Both cannot lead.'],
      scen: sc([60, 'Low hiring, low firing continues and unemployment holds near 4%'], [15, 'Hiring recovers above 100 thousand a month'], [25, 'Claims rise above 230 thousand and unemployment turns up']),
      press: P(0, 0, 0, 0, 'The signals cancel. No directional pressure until payrolls or claims break the tie'), invalid: 'Four-week claims move above 230 thousand', sahm: +sahm.toFixed(2), missing: ['Participation and hours', 'Job openings', 'Consensus forecast'] }; } },
  GROWTH: { field: 'Growth', ch: 'growth', run(d) {
    const g = d.gdp.v, q = ((last(g) / last(g, 1)) ** 4 - 1) * 100, q0 = ((last(g, 1) / last(g, 2)) ** 4 - 1) * 100, ip3 = (last(d.series.ip.v) / last(d.series.ip.v, 3) - 1) * 100, real = (last(d.series.retail.v) / last(d.series.retail.v, 3) / (last(d.series.cpi.v) / last(d.series.cpi.v, 3)) - 1) * 100;
    return { headline: `Third-quarter GDP grew at ${n1(q)}%, but monthly output and spending have since gone flat.`, dir: 'slowing',
      prints: [{ name: 'Real GDP, annual rate', value: `${n1(q)}%`, date: d.gdp.q.at(-1), source: 'BEA', kind: 'official', note: `Prior quarter ${n1(q0)}%` }, print(d, 'ip', `${sg(mm(d.series.ip.v), 2)}%`, `${sg(ip3, 2)}% over three months`), { name: 'Retail sales after inflation, three months', value: `${sg(real, 2)}%`, date: 'November 2026', source: 'Computed', kind: 'computed', note: 'Deflated by headline prices' }],
      drivers: ['A strong third quarter', 'Higher borrowing costs since October'], conflict: ['A quarter growing above 4% against two flat months'],
      scen: sc([55, 'Growth slows to between 1% and 2%'], [20, 'Spending holds and growth stays above 2.5%'], [25, 'Output contracts in the first half of 2027']),
      press: P(-1, 0, -1, 0, 'Slowing output hurts cyclical earnings first, which are heaviest in the Dow and broad S&P'), invalid: 'Industrial production and real retail sales both rise for two months', missing: ['GDP components', 'Purchasing manager surveys', 'A live nowcast'] }; } },
  CREDIT: { field: 'Credit', ch: 'credit', run(d) {
    const h = d.reported.hy, w = h.v - h.prior[0].v;
    return { headline: `Junk spreads are ${n2(h.v)}%, ${n2(w)} points wider than August but narrower than mid-December.`, dir: 'tighter', prints: [rep(d, 'hy', `${n2(h.v)}%`), rep(d, 'sloos', `${h && d.reported.sloos.v}% net`)],
      drivers: ['Higher policy rates and long yields', 'Weaker business loan demand'], conflict: ['Spreads widened while bank lending standards barely moved'],
      scen: sc([60, 'Spreads trade between 3.2% and 4.2%'], [20, 'Spreads return under 3%'], [20, 'Spreads pass 5% and refinancing closes to weak issuers']),
      press: P(-1, 0, -1, 0, 'Wider spreads hit leveraged and cyclical companies before cash-rich growth names'), invalid: 'The spread closes under 3.0%', missing: ['Daily history of the spread', 'Investment-grade spreads', 'Default rates'] }; } },
  RESERVE: { field: 'Banking system', ch: 'liquidity', run(d) {
    return { headline: `Bank reserves near $${n1(d.reported.reserves.v)} trillion look ample, but bond losses on bank books are rising again with yields.`, dir: 'watch', prints: [rep(d, 'reserves', `$${d.reported.reserves.v} trillion`), rep(d, 'unreal', `$${d.reported.unreal.v} billion`), rep(d, 'nco', `${d.reported.nco.v}%`)],
      drivers: ['Long yields above 5%', 'Low loan losses so far'], conflict: ['Earnings and charge-offs are healthy while unrealised losses grow'],
      scen: sc([65, 'Losses stay on paper while deposits are stable'], [15, 'Yields fall and losses shrink'], [20, 'Yields rise further and a weak bank is forced to sell']),
      press: P(-1, 0, 0, 0, 'Bank strain reaches the Dow first through its financial components'), invalid: 'The ten-year yield falls below 4.5%', missing: ['Third-quarter FDIC tables', 'Deposit flows', 'Discount window use'] }; } },
  SOVEREIGN: { field: 'Fiscal policy', ch: 'yields', run(d) {
    const c = d.curve['2026-12-24'], o = d.curve['2026-09-28'];
    return { headline: `A $${n1(d.reported.deficit.v)} trillion deficit meets a ten-year yield of ${n2(c['10y'])}%.`, dir: c['10y'] > o['10y'] ? 'worse' : 'slightly better', prints: [rep(d, 'deficit', `$${n1(d.reported.deficit.v)} trillion`), { name: 'Ten-year Treasury yield', value: `${n2(c['10y'])}%`, date: '2026-12-24', source: 'US Treasury', kind: 'official', note: `High of ${d.curve.high10.v}% on ${d.curve.high10.date}` }, { name: 'Thirty-year yield', value: `${n2(c['30y'])}%`, date: '2026-12-24', source: 'US Treasury', kind: 'official', note: `${n2(o['30y'])}% in late September` }],
      drivers: ['Interest cost up 11% in a year', 'Policy tightening'], conflict: ['Yields are off their October high although the deficit is not improving'],
      scen: sc([60, 'The ten-year holds between 4.7% and 5.3%'], [15, 'Growth slows and it falls under 4.6%'], [25, 'A weak auction pushes it to a new high above 5.3%']),
      press: P(-1, -2, -1, -1, 'Yields above 5% compete with stocks and with gold, and weigh most on expensive growth shares'), invalid: 'The ten-year closes under 4.7%', missing: ['Auction results', 'Foreign holdings', 'Term premium estimate'] }; } },
  'ATLAS-FX': { field: 'Currencies', ch: 'dollar', run(d) {
    const f = mean(d.reported.fomc.v);
    return { headline: `The dollar is near ${Math.round(d.reported.dxy.v)}, up about 8% this year, and still pays more than the euro or yen.`, dir: 'stronger', prints: [rep(d, 'dxy', String(d.reported.dxy.v)), { name: 'Policy gap over the euro', value: `${n2(f - d.reported.ecb.v)} points`, date: '2026-12-17', source: 'Computed', kind: 'computed', note: 'Midpoint of the Fed range minus the ECB deposit rate' }, { name: 'Policy gap over the yen', value: `${n2(f - d.reported.boj.v)} points`, date: '2026-12-18', source: 'Computed', kind: 'computed', note: 'Narrowing: Japan is raising rates' }],
      drivers: ['Two US rate rises since September'], conflict: ['Europe and Japan are now raising rates as well, which narrows the gap'],
      scen: sc([55, 'The index holds between 103 and 108'], [20, 'It breaks above 108 on another Fed rise'], [25, 'It falls under 103 as other central banks catch up']),
      press: P(0, -1, 0, -2, 'A strong dollar is a direct headwind for gold and trims overseas technology revenue'), invalid: 'The index closes under 103', missing: ['A verified daily close', 'Positioning', 'Trade-weighted index'] }; } },
  BARREL: { field: 'Commodities and energy', ch: 'inflation', run(d) {
    const b = d.market.brent, pos = (b.v - b.lo) / (b.hi - b.lo), g = d.market.gold;
    return { headline: `Brent at $${Math.round(b.v)} is ${Math.round((1 - b.v / b.hi) * 100)}% below its high, and gold is ${Math.round((1 - g.v / g.hi) * 100)}% below its own.`, dir: 'cooling', prints: [{ name: 'Brent crude', value: `$${b.v}`, date: d.market.date, source: 'FMP quote', kind: 'market', note: `${Math.round(pos * 100)}% of the way up its 52-week range` }, { name: 'Gold futures', value: `$${g.v}`, date: d.market.date, source: 'FMP quote', kind: 'market', note: `52-week range $${g.lo} to $${g.hi}` }],
      drivers: ['An energy shock that has partly faded', 'A strong dollar and higher real yields against gold'], conflict: ['Gold fell hard while geopolitical risk and inflation were high'],
      scen: sc([55, 'Brent trades between $78 and $98'], [20, 'Supply returns and it falls under $75'], [25, 'A new disruption sends it above $105']),
      press: P(0, 0, 0, -1, 'Gold is in a deep drawdown and close to its yearly low. That is weak ground for buyers until it repairs'), invalid: 'Gold regains $4,000', missing: ['Inventories', 'OPEC output', 'Futures curve shape', 'Central-bank gold purchases'] }; } },
  EMPIRE: { field: 'Geopolitics and trade', ch: 'geopolitics', run(d) {
    const t = d.series.trade.v;
    return { headline: `The monthly trade gap has more than doubled since January, to $${Math.round(-last(t) / 1000)} billion.`, dir: 'wider', prints: [print(d, 'trade', `−$${n1(-last(t) / 1000)} billion`, `January was −$${n1(-t[0] / 1000)} billion`), rep(d, 'gpr', String(d.reported.gpr.v))],
      drivers: ['Tariff changes after this year’s court ruling', 'A strong dollar pulls in imports'], conflict: ['A trade truce with China is reported while the gap keeps growing'],
      scen: sc([55, 'The truce holds and the gap stabilises'], [15, 'New agreements lower tariffs'], [30, 'Escalation in energy regions or a new tariff round']),
      press: P(-1, 0, 0, 1, 'Multinational industrials in the Dow carry the most trade risk. Escalation supports gold'), invalid: 'The gap narrows for two months running', missing: ['Current geopolitical risk index', 'A verified news feed', 'Tariff schedule'] }; } },
  HABITAT: { field: 'Housing', ch: 'growth', run(d) {
    const s = d.series.starts.v, m = d.mortgage.v;
    return { headline: `Housing is weak: starts at ${last(s).toLocaleString('en-US')} thousand and mortgages at ${n2(last(m))}%.`, dir: 'weaker', prints: [print(d, 'starts', `${last(s).toLocaleString('en-US')} thousand`, `${sg((last(s) / Math.max(...s) - 1) * 100, 0)}% from this year’s high`), { name: '30-year mortgage rate', value: `${n2(last(m))}%`, date: d.mortgage.dates.at(-1), source: 'Freddie Mac', kind: 'official', note: `${n2(m[0])}% in early August` }],
      drivers: ['Mortgage rates half a point higher since summer'], conflict: ['Starts are volatile: May was as weak and June recovered'],
      scen: sc([60, 'Starts stay between 1.15 and 1.30 million'], [15, 'Mortgage rates fall under 6.75% and starts recover'], [25, 'Starts fall under 1.10 million']),
      press: P(-1, 0, 0, 0, 'Home improvement, banks and building materials weigh on the Dow'), invalid: 'Starts above 1.35 million', missing: ['Permits', 'Existing home sales', 'Delinquencies'] }; } },
  GLOBAL: { field: 'International', ch: 'liquidity', run(d) {
    return { headline: `The Fed, ECB and Bank of Japan all raised rates within ten days in December.`, dir: 'tighter', prints: [rep(d, 'ecb', `${n2(d.reported.ecb.v)}%`), rep(d, 'boj', `${n2(d.reported.boj.v)}%`), rep(d, 'fomc', `${n2(d.reported.fomc.v[0])} to ${n2(d.reported.fomc.v[1])}%`)],
      drivers: ['An energy shock shared by all three regions', 'Japan leaving very low rates'], conflict: ['Tightening together usually slows growth, yet stock volatility is low'],
      scen: sc([55, 'One more rise each in 2027, spread out'], [20, 'Energy eases and all three pause'], [25, 'A fast rise in the yen forces carry trades to unwind']),
      press: P(-1, -1, -1, 0, 'Joint tightening drains global liquidity. A yen squeeze would hit crowded growth positions hardest'), invalid: 'Any of the three signals a cut', missing: ['China activity data', 'Emerging-market spreads', 'Yen positioning'] }; } },
};

export function council(d) {
  const reports = Object.entries(ECONOMISTS).map(([id, e]) => { const r = e.run(d), stale = r.prints.filter((p) => /^\d{4}-\d\d-\d\d$/.test(p.date) && age(d, p.date) > 100).map((p) => p.name); return { id, field: e.field, ch: e.ch, ...r, stale, surprise: 'No consensus source is connected, so actual versus expected is not computed.', uncalibrated: true, confidence: clamp(0.9 - 0.1 * r.missing.length - 0.15 * stale.length - 0.1 * r.prints.filter((p) => p.kind === 'secondary').length, 0.2, 0.9) }; });
  // One vote per channel. Economists who share a channel are averaged, so repeating an argument adds nothing.
  const chans = {}; for (const r of reports) (chans[r.ch] ??= []).push(r);
  const bias = {}; for (const k of ['YM', 'NQ', 'ES', 'GC']) { const rows = Object.entries(chans).map(([ch, l]) => ({ ch, v: mean(l.map((r) => r.press[k])), who: l.map((r) => r.id) })), t = mean(rows.map((r) => r.v)); bias[k] = { score: +t.toFixed(2), word: t <= -0.75 ? 'headwind' : t < -0.25 ? 'mild headwind' : t >= 0.75 ? 'tailwind' : t > 0.25 ? 'mild tailwind' : 'neutral', against: rows.filter((r) => r.v < 0).sort((a, b) => a.v - b.v).map((r) => ({ ...r, why: chans[r.ch][0].press.why })), with: rows.filter((r) => r.v > 0) }; }
  return { asOf: d.asOf, reports, bias, channels: Object.keys(chans).length, say: d.oracle, disagreements: reports.flatMap((r) => r.conflict.map((c) => ({ by: r.id, text: c }))).slice(0, 6), change: ['A December price print at or under 0.1%', 'Four-week claims above 230 thousand', 'The ten-year yield under 4.7%', 'High-yield spreads above 5%'] };
}

/* ---- Forecast ledger: recorded and sealed before the release, scored after it --------------------- */
const step = (a) => a.slice(1).map((x, i) => x - a[i]);
export function forecasts(d, recordedAt = d.asOf) {
  const cpi = d.series.cpi.v.slice(1).map((x, i) => (x / d.series.cpi.v[i] - 1) * 100), pay = step(d.series.payroll.v), un = step(d.series.unemp.v), z = 1.28, mk = (id, by, what, unit, mid, s, dec, base, method) => { const c = d.calendar.find((x) => x.id === id), f = { id, by, what, unit, release: c.name, resolves: `${c.date} ${c.time}`, source: c.source, mid: +mid.toFixed(dec), lo: +(mid - z * s).toFixed(dec), hi: +(mid + z * s).toFixed(dec), level: 80, naive: +base.toFixed(dec), method, recordedAt }; return { ...f, seal: seal(f), actual: null }; };
  const half = (a) => 0.5 * mean(a) + 0.5 * mean(a.slice(-3));
  return [
    mk('cpi-dec', 'CPI', 'Consumer prices, monthly change', '%', half(cpi), sd(cpi), 2, last(cpi), 'Average of the year-to-date mean and the last three months'),
    mk('jobs-dec', 'LABOR', 'Payrolls, monthly change', 'thousand', half(pay), sd(pay), 0, last(pay), 'Average of the year-to-date mean and the last three months'),
    { ...mk('jobs-dec', 'LABOR', 'Unemployment rate', '%', last(d.series.unemp.v), Math.max(0.1, sd(un)), 1, last(d.series.unemp.v), 'Last value, with the spread of monthly changes'), },
    (() => { const c = d.calendar.find((x) => x.id === 'fomc-jan'), f = { id: 'fomc-jan', by: 'MERIDIAN', what: 'The Fed raises rates in January', unit: 'probability', release: c.name, resolves: `${c.date} ${c.time}`, source: c.source, p: 0.2, level: null, naive: 0.5, method: 'Judgement, not calibrated: two rises already made, and reports say markets price two in all of 2027', recordedAt }; return { ...f, seal: seal(f), actual: null }; })(),
  ];
}
export function scoreForecast(f, actual) {
  if (f.unit === 'probability') { const o = actual ? 1 : 0; return { brier: +((f.p - o) ** 2).toFixed(3), naiveBrier: +((f.naive - o) ** 2).toFixed(3) }; }
  const err = actual - f.mid; return { error: +err.toFixed(3), naiveError: +(actual - f.naive).toFixed(3), inside: actual >= f.lo && actual <= f.hi, better: Math.abs(err) < Math.abs(actual - f.naive) };
}
export const REPORTS = { daily: ['council', 'What changed, what is due, what each market should feel'], weekly: ['week', 'Outlook, scenarios and the release list'], monthly: ['month', 'Forecasts scored, scenario weights reviewed'], quarterly: ['quarter', 'Method review: which economists beat a naive forecast'] };
