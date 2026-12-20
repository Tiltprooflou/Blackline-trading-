// ============ coalition: learning, journal, funded, progress ============
const PLAY = [
  { n: 'Opening range breakout', d: 'Mark the high and low of the first 15 minutes. Take a 5-minute close outside the range in the direction of the higher-timeframe trend. Stop at the range midpoint, first target 1R, trail the rest.' },
  { n: 'VWAP reclaim', d: 'After price loses VWAP, wait for a close back above it and a hold on the retest. Stop below the retest low. Target the prior swing high. Skip it on trend days that never look back.' },
  { n: 'Liquidity sweep reversal', d: 'Price runs a clear prior high or low, fails to hold, and closes back inside. Enter on that close, stop beyond the sweep extreme, target the middle of the range.' },
  { n: 'Trend pullback', d: 'In a clear trend (higher highs and higher lows on the 5-minute), buy the first pullback to the 20-period average with a reversal bar. Stop below the pullback low.' },
];
const TRACKS = [
  { id: 'found', n: 'Foundations', l: [
    ['How futures work', 12, 'Contracts, expiry, tick size and tick value. Why one ES point is $50 and one MES point is $5, and why most members start on micros.'],
    ['Reading price', 15, 'Candles, timeframes, swing highs and lows, and how to mark the handful of levels that matter before the open.'],
    ['Risk first', 18, 'Risk a fixed dollar amount per trade, size from your stop distance, and stop for the day after two losses or your daily limit, whichever comes first.'],
    ['Order types', 10, 'Market, limit and stop orders, brackets, and where each one actually gets filled. Practise each one in the terminal.'],
  ] },
  { id: 'play', n: 'Blackline playbook', l: PLAY.map((p, i) => [p.n, [14, 16, 18, 15][i], p.d]) },
  { id: 'mind', n: 'Process and psychology', l: [
    ['Building a trading plan', 14, 'Which setups you trade, when you trade, how much you risk, and when you stop. One page, read before every session.'],
    ['Journaling that changes results', 11, 'Log every trade the same day: setup, whether you followed the plan, and how you felt. Review weekly by setup and by emotion, not by day.'],
    ['Handling losing streaks', 13, 'Cut size in half after three losses, go back to the simulator after a losing week, and check your journal for the pattern before you change strategy.'],
  ] },
  { id: 'fund', n: 'Getting funded', l: [
    ['How evaluations work', 12, 'Profit target, daily loss limit and trailing drawdown. Most accounts fail on the drawdown, not the target.'],
    ['Passing without forcing it', 16, 'Size so the trailing drawdown takes eight to ten losing trades to reach. Aim for small green days, not one big day.'],
    ['Payouts and scaling', 9, 'Log every payout, keep a buffer above the drawdown, and add contracts only after the buffer grows.'],
  ] },
];
const TOTAL = TRACKS.reduce((x, t) => x + t.l.length, 0);
const LIVE = [
  ['Mon–Fri', '9:00 ET', 'Pre-market game plan', 'Key levels, the news calendar and the plan for the open.'],
  ['Mon–Fri', '9:30–11:00 ET', 'Live trading room', 'Trade the open together, with every call and its reasoning said out loud.'],
  ['Wed', '7:00 PM ET', 'Strategy deep dive', 'One playbook setup, with examples pulled from member journals.'],
  ['Fri', '4:30 PM ET', 'Week in review', 'Competition results, the best and worst trades of the week, open Q&A.'],
];
const REPLAYS = [['Week in review: holding winners longer', 3, 62], ['Deep dive: liquidity sweep reversals', 5, 48], ['Live room: CPI morning, what we skipped and why', 7, 94], ['Deep dive: sizing for an evaluation', 12, 51]];
const STAGES = [['Learning', 'Working through Foundations'], ['Practicing', 'Simulator and journal every day'], ['Competing', 'Ranked in the weekly sprint'], ['Evaluating', 'In a prop firm evaluation'], ['Funded', 'Trading a funded account'], ['Paid', 'Taking payouts']];
const EMO = ['Calm', 'Confident', 'Hesitant', 'FOMO', 'Revenge', 'Tired'];
const MISTAKES = ['Moved stop', 'Chased entry', 'Oversized', 'No setup', 'Exited early', 'Ignored daily limit'];
// Sample members for the demo's coalition totals and coach view.
const MEMBERS = [
  ['es_ronin', 5, 100, 9, 91, 150000, 7400, 2], ['nq_nina', 5, 93, 7, 86, 100000, 3150, 5], ['riskfirst_ray', 4, 100, 6, 88, 50000, 0, 3],
  ['levels_lex', 4, 86, 4, 74, 50000, 0, 20], ['trend_tori', 3, 79, 5, 81, 0, 0, 6], ['quietbid_k', 3, 71, 2, 58, 0, 0, 30],
  ['gapfiller', 2, 64, 6, 77, 0, 0, 1], ['oilslick_d', 2, 57, 0, 62, 0, 0, 98], ['meanrevert', 1, 50, 8, 69, 0, 0, 4],
  ['scalp_sami', 1, 36, 3, 44, 0, 0, 11], ['the_patient_one', 0, 21, 1, 100, 0, 0, 8], ['ticktaker_j', 0, 7, 0, null, 0, 0, 120],
].map(([h, stage, les, j7, adh, funded, paid, act]) => ({ h, stage, les, j7, adh, funded, paid, act }));

const pick = (a) => a[Math.floor(rnd() * a.length)];
const jpnl = (e) => (e.exit - e.entry) * e.side * e.qty * pv(CB[e.sym]) - CB[e.sym].comm * 2 * e.qty;
const dayStart = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
const weekdayBack = (t, n) => { let d = dayStart(t), k = 0; while (k < n) { d -= 864e5; const w = new Date(d).getDay(); if (w && w < 6) k++; } return d; };
function jstats(list) {
  const s = { n: list.length, net: 0, gw: 0, gl: 0, wins: 0, losses: 0, planN: 0, planY: 0, planNet: 0, offNet: 0, offN: 0, setup: {}, emo: {}, day: {} };
  for (const e of list) {
    const p = jpnl(e); s.net += p;
    if (p > 0) { s.wins++; s.gw += p; } else { s.losses++; s.gl += p; }
    if (e.plan != null) { s.planN++; if (e.plan) { s.planY++; s.planNet += p; } else { s.offN++; s.offNet += p; } }
    (s.setup[e.setup] ||= { n: 0, p: 0 }).n++; s.setup[e.setup].p += p;
    (s.emo[e.emo || 'Not logged'] ||= { n: 0, p: 0 }).n++; s.emo[e.emo || 'Not logged'].p += p;
    s.day[dayStart(e.d)] = (s.day[dayStart(e.d)] || 0) + p;
  }
  s.win = s.n ? s.wins / s.n * 100 : 0; s.pf = s.gl ? s.gw / -s.gl : null;
  s.avgW = s.wins ? s.gw / s.wins : 0; s.avgL = s.losses ? s.gl / s.losses : 0;
  s.adh = s.planN ? s.planY / s.planN * 100 : null;
  s.perPlan = s.planY ? s.planNet / s.planY : 0; s.perOff = s.offN ? s.offNet / s.offN : 0;
  return s;
}
function streak(list) {
  const days = new Set(list.map((e) => dayStart(e.d)));
  let d = dayStart(Date.now()), n = 0;
  const wk = (t) => { const w = new Date(t).getDay(); return w && w < 6; };
  if (!days.has(d) || !wk(d)) d = weekdayBack(d, 1);
  while (days.has(d)) { n++; d = weekdayBack(d, 1); }
  return n;
}
function sampleJournal() {
  const out = [], syms = ['MES', 'MES', 'MNQ', 'MES', 'MCL', 'MNQ'];
  for (let i = 0; i < 32; i++) {
    const c = CB[pick(syms)], plan = rnd() < 0.72, win = rnd() < (plan ? 0.58 : 0.34), side = rnd() < 0.5 ? 1 : -1;
    const qty = plan ? 2 + Math.floor(rnd() * 2) : 3 + Math.floor(rnd() * 4);
    const ticks = win ? 8 + Math.floor(rnd() * 24) : -(6 + Math.floor(rnd() * 14) * (plan ? 1 : 1.7));
    const entry = rt(c, mk[c.m].last * (1 + (rnd() - 0.5) * 0.01)), d = weekdayBack(Date.now(), Math.floor(i * 0.62) + 1) + (9.5 + rnd() * 3) * 36e5;
    out.push({ id: nid++, d, sym: c.s, side, qty, entry, exit: rt(c, entry + side * ticks * tkc(c)), setup: plan ? pick(PLAY).n : pick([...PLAY.map((p) => p.n), 'Other']),
      plan, emo: plan ? pick(['Calm', 'Confident', 'Hesitant']) : pick(['FOMO', 'Revenge', 'Hesitant', 'Tired']), mis: plan ? [] : [pick(MISTAKES)],
      notes: plan ? pick(['Waited for the close, took it as planned.', 'Clean setup, let the bracket work.', 'Took first target, stop to entry.', '']) : pick(['Jumped in before the close.', 'Took it after two losses, should have stopped.', 'No level here, just boredom.', 'Doubled size to make it back.']), src: 'sample' });
  }
  return out.sort((a, b) => b.d - a.d);
}
const sampleFunded = () => [
  { id: nid++, firm: 'Prop firm B', size: 50000, phase: 'Evaluation', status: 'Active', start: Date.now() - 6 * 864e5, bal: 51420, target: 3000, dd: 2000, payouts: [], sample: true },
  { id: nid++, firm: 'Prop firm A', size: 100000, phase: 'Evaluation', status: 'Failed', start: Date.now() - 41 * 864e5, bal: 96950, target: 6000, dd: 3000, payouts: [], sample: true },
];
function initUser(u) { u.done = new Set(['found-0', 'found-1', 'found-2', 'found-3', 'play-0', 'mind-1']); u.journal = sampleJournal(); u.funded = sampleFunded(); u.coach = false; }
function stageOf(u) {
  let s = 0;
  if (u.done.size >= TOTAL / 2 || u.journal.length >= 10) s = 1;
  const a = myAcc(liveWeekly()); if (a && a.trades > 0) s = 2;
  if (u.funded.some((x) => x.phase === 'Evaluation' && x.status === 'Active')) s = Math.max(s, 3);
  if (u.funded.some((x) => x.phase === 'Funded' && x.status === 'Active')) s = Math.max(s, 4);
  if (u.funded.some((x) => x.payouts.length)) s = 5;
  return s;
}
const fundedCap = (u) => u.funded.filter((x) => x.phase === 'Funded' && x.status === 'Active').reduce((s, x) => s + x.size, 0);
const paidOut = (u) => u.funded.reduce((s, x) => s + x.payouts.reduce((y, p) => y + p.amt, 0), 0);
const check = '<svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M2.5 7.5l3 3 6-7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const sampleNote = (what) => `<span class="samp">Sample ${what} so you can see it working. <button class="linkb" data-clear="${what}">Clear samples</button></span>`;

// ---- home ----
function homeView() {
  const live = LIVE.map(([d, t, n, x]) => `<li><span class="when num">${d}<b>${t}</b></span><span><b>${n}</b><span class="mute">${x}</span></span></li>`).join('');
  const html = `<section class="band hero"><div class="wrap hg"><div>
      <h1>${me ? `Welcome back, ${esc(me.handle)}.` : 'Become a profitable futures trader. You won’t do it alone.'}</h1>
      <p>Blackline Trading Coalition is a community for futures traders who want to get better and stay accountable: live trading every morning, a strategy playbook, a journal that tracks every trade, weekly competitions, and funded-account tracking from first evaluation to payout.</p>
      <div class="cta">${me ? '<a class="main" href="#progress">See my progress</a><a href="#trade">Open the terminal</a>' : '<a class="main" href="#join">Join the coalition</a><a href="#learn">See the live schedule</a>'}</div>
      <div class="facts"><div><b>12</b><span>live sessions every week</span></div><div><b>${TOTAL}</b><span>lessons in four tracks</span></div><div><b>1</b><span>journal that tracks every trade</span></div></div>
    </div><div class="lb" id="path"></div></div></section>
    ${me ? '<section class="band tight"><div class="wrap strip" id="strip"></div></section>' : ''}
    <section class="band"><div class="wrap g3">
      <div class="col"><h2>Live this week</h2><ul class="sched">${live}</ul><p><a href="#learn">Lessons and replays</a></p></div>
      <div class="col"><h2>Competition</h2><div id="hcomp"></div><p><a href="#events">Events and league</a></p></div>
      <div class="col"><h2>Activity</h2><ul class="feed" id="feed"></ul></div></div></section>
    <section class="band alt"><div class="wrap"><h2 style="margin-bottom:18px">What you get inside Blackline</h2><div class="pillars">
      <a href="#learn"><b>Live trading room</b><span>The team trades the open with you every weekday and explains every call. Missed it? Every session is on replay.</span></a>
      <a href="#learn"><b>Playbook and lessons</b><span>Four tracks from futures basics to passing an evaluation, built around the setups the team trades.</span></a>
      <a href="#journal"><b>Trading journal</b><span>Log every trade with its setup, your plan and your mindset. See what actually makes and loses you money.</span></a>
      <a href="#events"><b>Competitions and league</b><span>A weekly sprint on a $50,000 simulated account, five divisions and promotion every season.</span></a>
      <a href="#funded"><b>Funded tracker</b><span>Track every evaluation, funded account and payout, and see how the whole coalition is doing.</span></a>
    </div></div></section>`;
  function render() {
    const counts = STAGES.map((_, i) => MEMBERS.filter((m) => m.stage === i).length + (me && stageOf(me) === i ? 1 : 0)), max = Math.max(...counts), ms = me ? stageOf(me) : -1;
    $('path').innerHTML = `<div class="lbh"><h2>The Blackline path</h2><span class="cd">where members are now</span></div><ol class="path">${STAGES.map(([n, d], i) =>
      `<li class="${i === ms ? 'here' : ''}"><span class="dot">${i + 1}</span><span class="pn"><b>${n}</b><span>${d}</span></span><span class="pc"><i style="width:${counts[i] / max * 100}%"></i></span><span class="num pv">${counts[i]}</span>${i === ms ? '<span class="you">You</span>' : ''}</li>`).join('')}</ol>
      <div class="lbf"><span>${MEMBERS.length + (me ? 1 : 0)} members shown · sample community for the demo</span>${me ? '<a href="#progress">Your next steps</a>' : '<a href="#join">Start at step 1</a>'}</div>`;
    if (me && $('strip')) {
      const s = jstats(me.journal), b = board(liveWeekly()), r = b.find((x) => x.user === me), ev = me.funded.find((x) => x.phase === 'Evaluation' && x.status === 'Active');
      $('strip').innerHTML = [
        ['#progress', 'Stage', STAGES[stageOf(me)][0], `step ${stageOf(me) + 1} of 6`],
        ['#learn', 'Lessons', `${me.done.size} of ${TOTAL}`, `${Math.round(me.done.size / TOTAL * 100)}% complete`],
        ['#journal', 'Journal', `${streak(me.journal)}-day streak`, s.adh == null ? 'no trades yet' : `plan followed ${Math.round(s.adh)}%`],
        ['#trade', 'Competition', r ? `#${r.rank} of ${b.length}` : '–', r ? pct(r.ret) : ''],
        ['#funded', 'Funded', fundedCap(me) ? money(fundedCap(me)) : ev ? 'In evaluation' : 'Not yet', ev ? `${money(Math.max(0, ev.target - (ev.bal - ev.size)))} to target` : `${money(paidOut(me))} paid out`],
      ].map(([h, k, v, sub]) => `<a href="${h}"><span>${k}</span><b>${v}</b><span>${sub}</span></a>`).join('');
    }
    const b = board(liveWeekly()).slice(0, 6), you = me && board(liveWeekly()).find((r) => r.user === me);
    $('hcomp').innerHTML = `<p class="mute" style="margin:0 0 8px">${esc(liveWeekly().name)} · ends in ${span(liveWeekly().ends - Date.now())}</p><table><tbody>${b.concat(you && !b.includes(you) ? [you] : []).map((r) => `<tr class="${r.user === me ? 'me' : ''}"><td class="r num">${r.rank}</td><td>${esc(r.handle)}${btag(r)}</td><td class="r num ${cls(r.ret)}">${pct(r.ret)}</td></tr>`).join('')}</tbody></table>`;
    $('feed').innerHTML = feed.slice(0, 20).map((f) => `<li><span class="k-${f.kind}">${esc(f.text)}</span><time>${ago(f.t)}</time></li>`).join('');
  }
  return { html, mount: render, refresh: render };
}

// ---- learn ----
function learnView() {
  const open = new Set();
  const html = `<section class="band"><div class="wrap"><div class="head"><div><h1>Learn</h1><p>Four tracks, taught live and on replay. Start with Foundations, learn the playbook one setup at a time, and log each setup in your journal so you can see which ones work for you.</p></div><div class="lprog" id="lprog"></div></div>
    <div class="lgrid"><div id="tracks"></div><aside class="side">
      <div class="card pad"><h3>Live room schedule</h3><ul class="sched">${LIVE.map(([d, t, n, x]) => `<li><span class="when num">${d}<b>${t}</b></span><span><b>${n}</b><span class="mute">${x}</span></span></li>`).join('')}</ul>
        <button class="btn solid" id="room" style="width:100%">Join the live room</button><p class="msg" id="roomnote" aria-live="polite"></p></div>
      <div class="card pad"><h3>Recent replays</h3><ul class="rep">${REPLAYS.map(([n, ago2, min]) => `<li><b>${esc(n)}</b><span class="mute num">${date(Date.now() - ago2 * 864e5)} · ${min} min</span></li>`).join('')}</ul></div>
    </aside></div></div></section>`;
  function render() {
    const done = me ? me.done : new Set();
    $('lprog').innerHTML = me ? `<b class="num">${done.size} of ${TOTAL}</b> lessons done<div class="meter"><i style="width:${done.size / TOTAL * 100}%"></i></div>` : '<a class="btn solid" href="#join">Join to track your progress</a>';
    $('tracks').innerHTML = TRACKS.map((t) => { const k = t.l.filter((_, i) => done.has(`${t.id}-${i}`)).length;
      return `<section class="trk card"><div class="th"><h2>${t.n}</h2><span class="mute num">${k} of ${t.l.length} done</span></div><div class="meter"><i style="width:${k / t.l.length * 100}%"></i></div>
        ${t.l.map(([n, min, txt], i) => { const id = `${t.id}-${i}`, d = done.has(id);
          return `<details class="les" data-id="${id}"${open.has(id) ? ' open' : ''}><summary><span class="ck${d ? ' on' : ''}">${d ? check : i + 1}</span><span class="lt">${esc(n)}</span><span class="mute num">${min} min</span></summary>
            <div class="lbody"><p>${esc(txt)}</p>${me ? `<button class="btn${d ? '' : ' solid'}" data-les="${id}">${d ? 'Mark as not done' : 'Mark complete'}</button>` : '<a class="btn" href="#join">Join to track lessons</a>'}</div></details>`; }).join('')}</section>`; }).join('');
  }
  return { html, mount() {
    render();
    $('tracks').addEventListener('toggle', (e) => { const d = e.target; if (d.dataset?.id) d.open ? open.add(d.dataset.id) : open.delete(d.dataset.id); }, true);
    $('tracks').addEventListener('click', (e) => { const b = e.target.closest('[data-les]'); if (!b) return; const id = b.dataset.les; me.done.has(id) ? me.done.delete(id) : me.done.add(id); render(); });
    $('room').onclick = () => { $('roomnote').textContent = 'The room opens 10 minutes before each session. In the real site this button opens the stream or call link.'; };
  } };
}

// ---- journal ----
function journalView() {
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const opts = (a, v) => a.map((x) => `<option${x === v ? ' selected' : ''}>${esc(x)}</option>`).join('');
  const html = `<section class="band"><div class="wrap">
    <div class="head"><div><h1 id="jt">Journal</h1><p id="jsub"></p></div><div class="row2"><button class="btn" id="jimp">Import simulator trades</button><button class="btn solid" type="button" id="jgo">Log a trade</button></div></div>
    <p class="msg" id="jmsg" aria-live="polite"></p>
    <div class="kpis" id="jk"></div>
    <div class="jgrid"><div class="card pad"><h3>Equity curve</h3><div class="fig jfig" id="jfig"><svg id="jeq" role="img" aria-label="Cumulative journal P&L"></svg></div></div>
      <div class="card pad"><h3>By setup</h3><div id="jsetup"></div><h3 style="margin-top:18px">By mindset</h3><div id="jemo"></div></div></div>
    <div class="card pad" style="margin-top:20px"><h3>Last five weeks</h3><div class="cal" id="jcal"></div></div>
    <form class="card pad jform" id="jform" novalidate><h3>Log a trade</h3>
      <div class="fgrid">
        <label for="jd">Date<input type="date" id="jd" value="${today()}"></label>
        <label for="js">Contract<select id="js">${opts(ALL, 'MES')}</select></label>
        <label for="jside">Side<select id="jside"><option value="1">Long</option><option value="-1">Short</option></select></label>
        <label for="jq">Contracts<input type="number" id="jq" min="1" value="1"></label>
        <label for="jen">Entry<input type="number" id="jen" step="any"></label>
        <label for="jex">Exit<input type="number" id="jex" step="any"></label>
        <label for="jsu">Setup<select id="jsu">${opts([...PLAY.map((p) => p.n), 'Other'])}</select></label>
        <label for="jp">Followed my plan?<select id="jp"><option value="1">Yes</option><option value="0">No</option></select></label>
        <label for="je">Mindset<select id="je">${opts(EMO)}</select></label>
      </div>
      <fieldset class="mis"><legend>Mistakes, if any</legend>${MISTAKES.map((m, i) => `<label class="chk"><input type="checkbox" value="${esc(m)}" id="jm${i}"> ${esc(m)}</label>`).join('')}</fieldset>
      <label for="jn">Notes<textarea id="jn" rows="2" placeholder="What did you see, and what would you do again?"></textarea></label>
      <div class="row2" style="align-items:center"><span class="num" id="jprev"></span><button class="btn solid" type="submit">Save trade</button></div></form>
    <div class="card" style="margin-top:20px"><div class="th pad"><h3>Trade log</h3><span id="jsamp"></span></div><div class="tw" id="jlog"></div></div>
  </div></section>`;
  let ro;
  function render() {
    const L = me.journal, s = jstats(L);
    $('jt').textContent = s.n && s.planY && s.offN ? `Following your plan is worth ${smoney(s.perPlan - s.perOff)} a trade` : 'Journal';
    $('jsub').textContent = s.n && s.planY && s.offN ? `Trades where you followed your plan averaged ${smoney(s.perPlan)}. Trades where you didn't averaged ${smoney(s.perOff)}. Coaches see the same numbers when they check in.` : 'Log every trade the same day. Your stats, and your coach, update as you go.';
    const k = [['Net P&L', smoney(s.net), cls(s.net)], ['Win rate', s.n ? Math.round(s.win) + '%' : '–'], ['Profit factor', s.pf == null ? '–' : f2(s.pf)], ['Avg win / loss', s.n ? `${money(s.avgW)} / ${money(-s.avgL)}` : '–'],
      ['Plan followed', s.adh == null ? '–' : Math.round(s.adh) + '%', s.adh != null && s.adh < 70 ? 'dn' : ''], ['Trades · streak', `${s.n} · ${streak(L)}d`]];
    $('jk').innerHTML = k.map(([a, b, c]) => `<div><span>${a}</span><b class="num ${c || ''}">${b}</b></div>`).join('');
    const bars = (obj) => { const rows = Object.entries(obj).sort((a, b) => b[1].p - a[1].p), mx = Math.max(1, ...rows.map(([, v]) => Math.abs(v.p)));
      return rows.length ? rows.map(([n, v]) => `<div class="hb"><span class="hn2">${esc(n)}<span class="mute"> · ${v.n}</span></span><span class="hbar"><i class="${v.p >= 0 ? 'up' : 'dn'}" style="left:${v.p >= 0 ? 50 : 50 - Math.abs(v.p) / mx * 50}%;width:${Math.abs(v.p) / mx * 50}%"></i></span><b class="num ${cls(v.p)}">${smoney(v.p)}</b></div>`).join('') : '<p class="mute">No trades yet.</p>'; };
    $('jsetup').innerHTML = bars(s.setup); $('jemo').innerHTML = bars(s.emo);
    let d0 = dayStart(Date.now()); while ([0, 6].includes(new Date(d0).getDay())) d0 -= 864e5;
    const days = [d0]; for (let i = 1; i < 25; i++) days.unshift(weekdayBack(d0, i));
    const mx = Math.max(1, ...days.map((d) => Math.abs(s.day[d] || 0)));
    $('jcal').innerHTML = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'].map((w) => `<span class="cw">${w}</span>`).join('') + days.map((d) => { const p = s.day[d];
      const bg = p == null ? '' : `background:color-mix(in srgb,var(--${p >= 0 ? 'up' : 'dn'}) ${12 + Math.abs(p) / mx * 50}%,var(--bg))`;
      return `<span class="cd2" style="${bg}"><span class="mute">${new Date(d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span><b class="num">${p == null ? '' : smoney(p).replace('.00', '')}</b></span>`; }).join('');
    $('jsamp').innerHTML = L.some((e) => e.src === 'sample') ? sampleNote('trades') : '';
    $('jlog').innerHTML = L.length ? `<table><thead><tr><th>Date</th><th>Contract</th><th>Side</th><th class="r">Qty</th><th class="r">Entry</th><th class="r">Exit</th><th class="r">P&amp;L</th><th>Setup</th><th>Plan</th><th>Mindset</th><th>Notes</th><th></th></tr></thead><tbody>${L.slice(0, 60).map((e) => { const p = jpnl(e), c = CB[e.sym];
      return `<tr><td class="num">${new Date(e.d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</td><td><b>${e.sym}</b></td><td class="${e.side > 0 ? 'up' : 'dn'}">${e.side > 0 ? 'Long' : 'Short'}</td><td class="r num">${e.qty}</td><td class="r num">${fp(c, e.entry)}</td><td class="r num">${fp(c, e.exit)}</td><td class="r num ${cls(p)}">${smoney(p)}</td><td>${esc(e.setup)}</td><td>${e.plan == null ? '<span class="mute">–</span>' : e.plan ? 'Yes' : '<span class="dn">No</span>'}</td><td>${esc(e.emo || '–')}${e.mis?.length ? `<span class="mute"> · ${esc(e.mis.join(', '))}</span>` : ''}</td><td class="note2">${esc(e.notes || '')}</td><td><button class="x" data-del="${e.id}">Delete</button></td></tr>`; }).join('')}</tbody></table>` : '<div class="empty">No trades logged yet. Log one below or import your simulator trades.</div>';
    draw();
  }
  function draw() {
    const svg = $('jeq'); if (!svg) return;
    const W = svg.clientWidth, H = svg.clientHeight; if (!W || !H) return;
    const L = [...me.journal].sort((a, b) => a.d - b.d); let cum = 0; const pts = [0, ...L.map((e) => (cum += jpnl(e)))];
    if (pts.length < 2) { svg.innerHTML = ''; return; }
    const lo = Math.min(0, ...pts), hi = Math.max(0, ...pts), padL = W < 520 ? 8 : 70, padR = 16, padT = 14, padB = 14;
    const X = (i) => padL + i / (pts.length - 1) * (W - padL - padR), Y = (v) => padT + (hi - v) / (hi - lo || 1) * (H - padT - padB);
    const line = pts.map((v, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join(''), last = pts[pts.length - 1], col = last >= 0 ? 'var(--up)' : 'var(--dn)';
    svg.innerHTML = `<line x1="${padL}" x2="${W - padR}" y1="${Y(0)}" y2="${Y(0)}" stroke="var(--line)" stroke-dasharray="4 4"/>
      ${W >= 520 ? `<text x="${padL - 8}" y="${Y(hi)}" text-anchor="end" dominant-baseline="middle" fill="var(--mute)" font-size="13">${smoney(hi)}</text><text x="${padL - 8}" y="${Y(0)}" text-anchor="end" dominant-baseline="middle" fill="var(--mute)" font-size="13">$0</text>${lo < 0 ? `<text x="${padL - 8}" y="${Y(lo)}" text-anchor="end" dominant-baseline="middle" fill="var(--mute)" font-size="13">${smoney(lo)}</text>` : ''}` : ''}
      <path d="${line}L${X(pts.length - 1)},${Y(0)}L${X(0)},${Y(0)}Z" fill="${col}" opacity=".12"/><path d="${line}" fill="none" stroke="${col}" stroke-width="2.5" stroke-linejoin="round"/>
      <circle cx="${X(pts.length - 1)}" cy="${Y(last)}" r="4.5" fill="${col}"/>`;
  }
  function preview() {
    const c = CB[$('js').value], en = +$('jen').value, ex = +$('jex').value, q = Math.max(1, +$('jq').value || 1);
    $('jprev').textContent = en && ex ? `P&L after fees: ${smoney(jpnl({ sym: c.s, side: +$('jside').value, qty: q, entry: en, exit: ex }))}` : `Fees $${f2(c.comm * 2)} per contract round trip`;
    $('jen').step = $('jex').step = tkc(c);
  }
  return { html, cleanup() { ro?.disconnect(); }, mount() {
    render(); preview();
    ro = new ResizeObserver(draw); ro.observe($('jfig'));
    $('jgo').onclick = () => { $('jform').scrollIntoView({ behavior: 'smooth' }); $('jen').focus({ preventScroll: true }); };
    ['js', 'jside', 'jq', 'jen', 'jex'].forEach((id) => $(id).addEventListener('input', preview));
    $('jform').addEventListener('submit', (e) => {
      e.preventDefault();
      const c = CB[$('js').value], en = +$('jen').value, ex = +$('jex').value, q = Math.round(+$('jq').value);
      if (!(en > 0 && ex > 0) || !(q >= 1)) { $('jmsg').textContent = 'Enter the contracts, entry and exit price.'; $('jmsg').className = 'msg dn'; return; }
      const [y, m, d] = $('jd').value.split('-').map(Number);
      me.journal.push({ id: nid++, d: new Date(y, m - 1, d, 12).getTime(), sym: c.s, side: +$('jside').value, qty: q, entry: rt(c, en), exit: rt(c, ex), setup: $('jsu').value, plan: $('jp').value === '1', emo: $('je').value,
        mis: MISTAKES.filter((_, i) => $('jm' + i).checked), notes: $('jn').value.trim(), src: 'manual' });
      me.journal.sort((a, b) => b.d - a.d);
      $('jmsg').textContent = 'Trade saved.'; $('jmsg').className = 'msg up'; $('jen').value = $('jex').value = $('jn').value = ''; MISTAKES.forEach((_, i) => ($('jm' + i).checked = false));
      render(); preview();
    });
    $('jimp').onclick = () => {
      const a = myAcc(liveWeekly()); let n = 0;
      for (const f of a ? [...a.fills].reverse() : []) {
        if (!f.pnl || f.j) continue; f.j = true; n++;
        const c = CB[f.sym], side = -f.side;
        me.journal.push({ id: nid++, d: f.t, sym: f.sym, side, qty: f.qty, entry: rt(c, f.price - f.pnl / (f.qty * side * pv(c))), exit: f.price, setup: 'Other', plan: null, emo: '', mis: [], notes: 'Imported from the simulator. Add the setup and whether you followed your plan.', src: 'sim' });
      }
      me.journal.sort((x, y) => y.d - x.d);
      $('jmsg').textContent = n ? `Imported ${n} closed trade${n === 1 ? '' : 's'} from the terminal.` : 'No new closed trades in the terminal yet. Close a trade there first.'; $('jmsg').className = 'msg ' + (n ? 'up' : '');
      render();
    };
    $('view').firstElementChild.addEventListener('click', (e) => {
      const d = e.target.closest('[data-del]'); if (d) { me.journal = me.journal.filter((x) => x.id !== +d.dataset.del); render(); }
      if (e.target.closest('[data-clear=trades]')) { me.journal = me.journal.filter((x) => x.src !== 'sample'); render(); }
    });
  } };
}

// ---- funded ----
function fundedView() {
  const html = `<section class="band"><div class="wrap">
    <div class="head"><div><h1>Funded tracker</h1><p>Every evaluation, funded account and payout in one place. Your coach sees the same view, and your results count toward the coalition totals.</p></div></div>
    <div class="kpis" id="fk"></div>
    <div class="fgrid2"><div><div class="th"><h2>Your accounts</h2><span id="fsamp"></span></div><div id="facc"></div>
      <form class="card pad jform" id="fform" novalidate><h3>Add an account</h3><div class="fgrid">
        <label for="ff">Firm<input id="ff" placeholder="Firm name"></label>
        <label for="fs">Account size<select id="fs"><option>25000</option><option selected>50000</option><option>100000</option><option>150000</option></select></label>
        <label for="fp">Phase<select id="fp"><option>Evaluation</option><option>Funded</option></select></label>
        <label for="ft">Profit target ($)<input type="number" id="ft" value="3000" min="0"></label>
        <label for="fd">Max drawdown ($)<input type="number" id="fd" value="2000" min="0"></label>
      </div><div class="row2" style="align-items:center"><p class="msg" id="fmsg" aria-live="polite" style="flex:1;margin:0"></p><button class="btn solid" type="submit">Add account</button></div></form></div>
      <aside class="card pad" id="fboard"></aside></div></div></section>`;
  function acct(x) {
    const pnl = x.bal - x.size, toT = Math.max(0, x.target - pnl), room = Math.max(0, x.bal - (x.size - x.dd)), paid = x.payouts.reduce((s, p) => s + p.amt, 0);
    const st = x.status === 'Active' ? (x.phase === 'Funded' ? '<span class="tag up">Funded</span>' : '<span class="tag acc">Evaluation</span>') : x.status === 'Passed' ? '<span class="tag up">Passed</span>' : '<span class="tag dn">Failed</span>';
    return `<article class="card acct"><div class="ah"><div><b>${esc(x.firm)} · ${money(x.size).replace('.00', '')}</b><span class="mute"> started ${date(x.start)}</span></div>${st}</div>
      <div class="am"><div><span>Balance</span><b class="num">${money(x.bal)}</b></div><div><span>P&amp;L</span><b class="num ${cls(pnl)}">${smoney(pnl)}</b></div><div><span>${x.phase === 'Funded' ? 'Paid out' : 'To target'}</span><b class="num">${x.phase === 'Funded' ? money(paid) : money(toT)}</b></div></div>
      ${x.phase === 'Evaluation' ? `<div class="lbl2"><span>Progress to ${money(x.target)} target</span><span class="num">${Math.round(Math.min(100, Math.max(0, pnl / x.target * 100)))}%</span></div><div class="meter"><i style="width:${Math.min(100, Math.max(0, pnl / x.target * 100))}%"></i></div>` : ''}
      <div class="lbl2"><span>Room above drawdown floor (${money(x.size - x.dd)})</span><span class="num">${money(room)}</span></div><div class="meter"><i class="${room < x.dd * 0.25 ? 'warn' : ''}" style="width:${Math.min(100, room / x.dd * 100)}%"></i></div>
      ${x.status === 'Active' ? `<div class="aform"><label>Update balance<input type="number" data-bal="${x.id}" value="${x.bal}"></label><button class="x" data-save="${x.id}">Save</button>
        ${x.phase === 'Funded' ? `<label>Payout ($)<input type="number" data-pay="${x.id}" placeholder="0"></label><button class="x" data-payb="${x.id}">Log payout</button>` : `<button class="x" data-pass="${x.id}">Mark passed</button>`}<button class="x" data-fail="${x.id}">Mark failed</button></div>` : ''}
      ${x.payouts.length ? `<p class="mute" style="margin:8px 0 0">Payouts: ${x.payouts.map((p) => `${money(p.amt)} on ${date(p.d)}`).join(', ')}</p>` : ''}</article>`;
  }
  function render() {
    const F = me.funded, fin = F.filter((x) => x.phase === 'Evaluation' && x.status !== 'Active'), pass = fin.filter((x) => x.status === 'Passed').length;
    const k = [['Funded capital', money(fundedCap(me)).replace('.00', '')], ['In evaluation', money(F.filter((x) => x.phase === 'Evaluation' && x.status === 'Active').reduce((s, x) => s + x.size, 0)).replace('.00', '')],
      ['Total paid out', money(paidOut(me)), paidOut(me) ? 'up' : ''], ['Evaluation pass rate', fin.length ? `${Math.round(pass / fin.length * 100)}% (${pass} of ${fin.length})` : '–']];
    $('fk').innerHTML = k.map(([a, b, c]) => `<div><span>${a}</span><b class="num ${c || ''}">${b}</b></div>`).join('');
    $('fsamp').innerHTML = F.some((x) => x.sample) ? sampleNote('accounts') : '';
    $('facc').innerHTML = F.length ? F.map(acct).join('') : '<div class="card empty">No accounts yet. Add your first evaluation below.</div>';
    const all = MEMBERS.map((m) => ({ h: m.h, f: m.funded, p: m.paid })).concat([{ h: me.handle, f: fundedCap(me), p: paidOut(me), me: true }]).filter((x) => x.f || x.p).sort((a, b) => b.p - a.p || b.f - a.f);
    const totF = all.reduce((s, x) => s + x.f, 0), totP = all.reduce((s, x) => s + x.p, 0);
    $('fboard').innerHTML = `<h2>Coalition</h2><div class="kpis k2"><div><span>Funded capital</span><b class="num">${money(totF).replace('.00', '')}</b></div><div><span>Paid out</span><b class="num up">${money(totP).replace('.00', '')}</b></div></div>
      <table><thead><tr><th>Member</th><th class="r">Funded</th><th class="r">Paid out</th></tr></thead><tbody>${all.map((x) => `<tr class="${x.me ? 'me' : ''}"><td>${esc(x.h)}</td><td class="r num">${money(x.f).replace('.00', '')}</td><td class="r num">${money(x.p).replace('.00', '')}</td></tr>`).join('')}</tbody></table>
      <p class="mute" style="margin:12px 0 0;font-size:13px">Sample members for the demo. On the real site this is built from what members log here.</p>`;
  }
  return { html, mount() {
    render();
    $('view').firstElementChild.addEventListener('click', (e) => {
      const g = (a) => e.target.closest(`[${a}]`)?.getAttribute(a), find = (id) => me.funded.find((x) => x.id === +id);
      let id;
      if ((id = g('data-save'))) { const v = +document.querySelector(`[data-bal="${id}"]`).value; if (v > 0) find(id).bal = v; }
      else if ((id = g('data-payb'))) { const v = +document.querySelector(`[data-pay="${id}"]`).value; if (v > 0) { find(id).payouts.push({ d: Date.now(), amt: v }); post('payout', `${me.handle} logged a ${money(v)} payout.`, Date.now()); } }
      else if ((id = g('data-pass'))) { const x = find(id); x.status = 'Passed'; me.funded.unshift({ id: nid++, firm: x.firm, size: x.size, phase: 'Funded', status: 'Active', start: Date.now(), bal: x.size, target: 0, dd: x.dd, payouts: [] }); post('funded', `${me.handle} passed an evaluation and is now funded.`, Date.now()); }
      else if ((id = g('data-fail'))) find(id).status = 'Failed';
      else if (e.target.closest('[data-clear=accounts]')) me.funded = me.funded.filter((x) => !x.sample);
      else return;
      render();
    });
    $('fform').addEventListener('submit', (e) => {
      e.preventDefault();
      const firm = $('ff').value.trim(); if (!firm) { $('fmsg').textContent = 'Enter the firm name.'; $('fmsg').className = 'msg dn'; return; }
      const size = +$('fs').value;
      me.funded.unshift({ id: nid++, firm, size, phase: $('fp').value, status: 'Active', start: Date.now(), bal: size, target: $('fp').value === 'Funded' ? 0 : +$('ft').value || 0, dd: +$('fd').value || 0, payouts: [] });
      $('ff').value = ''; $('fmsg').textContent = 'Account added.'; $('fmsg').className = 'msg up'; render();
    });
  } };
}

// ---- progress and coach view ----
function progressView() {
  const html = `<section class="band"><div class="wrap"><div class="head"><div><h1 id="pt"></h1><p>Your path from first lesson to first payout. Everything here comes from what you track on the site: lessons, journal, competition and funded accounts.</p></div><button class="btn" id="coach"></button></div><div id="pbody"></div></div></section>`;
  function mine() {
    const s = jstats(me.journal), st = stageOf(me), b = board(liveWeekly()), r = b.find((x) => x.user === me), lt = leagueTable(me.division), lr = lt.rows.find((x) => x.user === me);
    const monday = (() => { const d = new Date(dayStart(Date.now())); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d.getTime(); })();
    const wk = me.journal.filter((e) => e.d >= monday).length, last20 = jstats(me.journal.slice(0, 20)), ev = me.funded.find((x) => x.phase === 'Evaluation' && x.status === 'Active');
    const nextT = TRACKS.find((t) => t.l.some((_, i) => !me.done.has(`${t.id}-${i}`)));
    const steps = [
      [!nextT, nextT ? `Finish ${nextT.n} (${nextT.l.filter((_, i) => !me.done.has(`${nextT.id}-${i}`)).length} lessons left)` : 'All lessons complete', '#learn'],
      [wk >= 5, `Journal 5 trades this week (${wk} so far)`, '#journal'],
      [last20.adh != null && last20.adh >= 80, `Follow your plan on 80% of trades (last 20: ${last20.adh == null ? '–' : Math.round(last20.adh) + '%'})`, '#journal'],
      [lr && lr.rank <= 3, `Finish top 3 in ${DIV[me.division]} this week (projected: ${lr ? lr.rank : '–'} of ${lt.rows.length})`, '#trade'],
      [!!fundedCap(me), ev ? `Pass your ${esc(ev.firm)} evaluation (${money(Math.max(0, ev.target - (ev.bal - ev.size)))} to target)` : fundedCap(me) ? 'Funded: keep your buffer above the drawdown' : 'Log your first evaluation in the funded tracker', '#funded'],
    ];
    return `<ol class="hpath">${STAGES.map(([n, d], i) => `<li class="${i < st ? 'done' : i === st ? 'now' : ''}"><span class="dot">${i < st ? check : i + 1}</span><b>${n}</b><span>${d}</span></li>`).join('')}</ol>
      <div class="pgrid"><div class="card pad"><h2>Next steps</h2><ul class="next">${steps.map(([ok, t, h]) => `<li class="${ok ? 'ok' : ''}"><span class="ck${ok ? ' on' : ''}">${ok ? check : ''}</span><a href="${h}">${t}</a></li>`).join('')}</ul></div>
      <div class="card pad"><h2>Snapshot</h2><div class="kpis k2">
        <div><span>Lessons</span><b class="num">${me.done.size} of ${TOTAL}</b></div><div><span>Journal streak</span><b class="num">${streak(me.journal)} days</b></div>
        <div><span>Plan followed</span><b class="num ${s.adh != null && s.adh < 70 ? 'dn' : ''}">${s.adh == null ? '–' : Math.round(s.adh) + '%'}</b></div><div><span>Journal P&amp;L</span><b class="num ${cls(s.net)}">${smoney(s.net)}</b></div>
        <div><span>Sprint rank</span><b class="num">${r ? `#${r.rank} of ${b.length}` : '–'}</b></div><div><span>Division</span><b>${DIV[me.division]}</b></div>
        <div><span>Funded capital</span><b class="num">${money(fundedCap(me)).replace('.00', '')}</b></div><div><span>Paid out</span><b class="num">${money(paidOut(me))}</b></div></div></div></div>`;
  }
  function coach() {
    const s = jstats(me.journal), mo = Date.now() - 7 * 864e5;
    const rows = [{ h: me.handle, stage: stageOf(me), les: Math.round(me.done.size / TOTAL * 100), j7: me.journal.filter((e) => e.d >= mo).length, adh: s.adh == null ? null : Math.round(s.adh), funded: fundedCap(me), paid: paidOut(me), act: 0, me: true }, ...MEMBERS];
    rows.forEach((m) => { m.flags = [m.adh != null && m.adh < 60 ? 'Plan adherence low' : '', m.j7 === 0 ? 'No journal this week' : '', m.act >= 72 ? 'Inactive 3+ days' : ''].filter(Boolean); });
    rows.sort((a, b) => b.flags.length - a.flags.length || a.stage - b.stage);
    return `<p class="mute">Coaches see every member who tracks on the site. Flags suggest who to check in with this week. Members other than you are samples.</p>
      <div class="card tw"><table><thead><tr><th>Member</th><th>Stage</th><th class="r">Lessons</th><th class="r">Journal, 7 days</th><th class="r">Plan followed</th><th class="r">Funded</th><th class="r">Paid out</th><th class="r">Last active</th><th>Check in</th></tr></thead><tbody>${rows.map((m) =>
        `<tr class="${m.me ? 'me' : ''}"><td>${esc(m.h)}</td><td>${STAGES[m.stage][0]}</td><td class="r num">${m.les}%</td><td class="r num">${m.j7}</td><td class="r num ${m.adh != null && m.adh < 60 ? 'dn' : ''}">${m.adh == null ? '–' : m.adh + '%'}</td><td class="r num">${money(m.funded).replace('.00', '')}</td><td class="r num">${money(m.paid).replace('.00', '')}</td><td class="r num">${m.act ? (m.act < 24 ? m.act + 'h ago' : Math.floor(m.act / 24) + 'd ago') : 'now'}</td><td>${m.flags.map((f) => `<span class="tag dn">${f}</span>`).join(' ') || '<span class="mute">On track</span>'}</td></tr>`).join('')}</tbody></table></div>`;
  }
  function render() { $('pt').textContent = me.coach ? 'Coach view' : `${me.handle}: ${STAGES[stageOf(me)][0]}`; $('coach').textContent = me.coach ? 'Back to my progress' : 'Switch to coach view'; $('pbody').innerHTML = me.coach ? coach() : mine(); }
  return { html, refresh: render, mount() { render(); $('coach').onclick = () => { me.coach = !me.coach; render(); }; } };
}
