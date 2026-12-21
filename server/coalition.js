// Blackline Trading Coalition: lessons, trading journal, funded-account tracker,
// member progress (the five floors of Blackline House) and the coach view.
// Everything a member tracks here is stored on the server, per member.
import { db, run, get, all, insert } from './db.js';
import { CB, pv, rt, DIVISIONS } from './contracts.js';
import { post } from './activity.js';
import * as comps from './comps.js';

// ---- content ----------------------------------------------------------------------
// The 12 core lessons. Edit the text here; ids must stay stable once members use them.
export const TRACKS = [
  { id: 'found', n: 'Foundations', l: [
    ['found-1', 'How futures work', 12, 'A futures contract moves in ticks, and every tick is worth a fixed dollar amount. One point on ES is $50 and on MES $5; one point on NQ is $20 and on MNQ $2. Start on micros: the same chart, a tenth of the risk.'],
    ['found-2', 'Risk first: the house rules', 15, 'Risk 1% of the account per trade and size from the distance to your stop. Take at most 2 trades a day. Be flat by 15:55 ET. When the daily limit is hit, the day is over.'],
    ['found-3', 'Orders and brackets', 10, 'Market, limit and stop orders, and where each one gets filled. Every Blackline trade goes in with a stop and a target attached. Practise each order type in the terminal until it is automatic.'],
    ['found-4', 'Session opens and key levels', 14, 'Before the open, mark the midnight open and the 8:30, 9:30 and 10:00 ET opens, the previous day high and low, and the Asia and London highs and lows. These are where the liquidity sits.'],
  ] },
  { id: 'model', n: 'The Blackline model', l: [
    ['model-1', 'Liquidity and the sweep', 15, 'Stops rest above highs and below lows: previous day high and low, equal highs and lows, session extremes. A sweep runs that liquidity and fails to hold. The sweep is the false move; the trade is the other way.'],
    ['model-2', 'The dealing range and DRT levels', 16, 'After a sweep and an expansion that breaks structure, draw the dealing range: DRT 0 on the sweep, DRT 100 on the expansion extreme, with 25, 50 and 75 between. Below 50 is discount, where longs are taken; above 50 is premium, where shorts are taken.'],
    ['model-3', 'FVG and iFVG entries', 18, 'A fair value gap is the gap a fast three-candle move leaves behind. Buy bullish gaps in discount and sell bearish gaps in premium. When price closes through a gap it inverts (iFVG): wait for the retest into it and a rejection close, then enter with the stop beyond the sweep or the retest wick.'],
    ['model-4', 'Volume profile confirmation', 14, 'Build the profile of the current range only. The POC is where most volume traded; VAH and VAL bound the value area; HVNs hold price and LVNs let it move fast. A gap that lines up with an HVN, or sits at VAL or VAH, is the stronger setup.'],
    ['model-5', 'Targets and trade management', 12, 'Skip any setup that cannot pay 2R before the next obvious level. At 2R take half off and move the stop to breakeven; the rest targets 3R, or DRT 50 then the range extreme, or the next pool of liquidity.'],
  ] },
  { id: 'mind', n: 'Process, mindset and funding', l: [
    ['mind-1', 'Journaling that changes results', 11, 'Log every trade the same day: the setup, whether you followed your plan, and how you felt. Review weekly by setup and by mindset, not by day. The journal here does the maths for you.'],
    ['mind-2', 'Staying tiltproof', 13, 'Know your tilt triggers before they show up. After 2 trades the day is done. After 3 losses in a row, cut size in half and go back to the simulator. Reset every Sunday with a written plan for the week.'],
    ['mind-3', 'Passing an evaluation', 16, 'An evaluation has a profit target, a daily loss limit and a trailing drawdown, and most accounts fail on the drawdown. Size so the drawdown takes 8 to 10 losing trades to reach, and aim for small green days rather than one big one.'],
  ] },
];
export const LESSON_IDS = new Set(TRACKS.flatMap((t) => t.l.map((x) => x[0])));
export const TOTAL = LESSON_IDS.size;

// Live room schedule shown on the Learn page: [days, time, name, description].
// Empty until the team confirms its schedule. LIVE_ROOM_URL is the link the
// "Join the live room" button opens (Zoom, Discord, YouTube...).
export const LIVE = [];
export const liveRoomUrl = () => (/^https:\/\//.test(process.env.LIVE_ROOM_URL || '') ? process.env.LIVE_ROOM_URL : null);

export const SETUPS = ['Sweep + FVG in discount/premium', 'iFVG confirmed retest', 'Balance retest (POC + DRT 50)', 'Opening range breakout', 'CRT (candle range)', 'Other'];
export const EMO = ['Calm', 'Confident', 'Hesitant', 'FOMO', 'Revenge', 'Tired'];
export const MISTAKES = ['Moved stop', 'Chased entry', 'Oversized', 'No setup', 'Exited early', 'Broke the daily limit'];

// The five floors of Blackline House. Thresholds are here so they are easy to change.
export const GOALS = { lessons: TOTAL, trades: 20, sprints: 4, rulesDays: 30, maxTradesPerDay: 2 };
export const STAGES = [
  { id: 'join', n: 'Join', floor: 'Lobby', goal: 'Create your account and journal' },
  { id: 'learn', n: 'Learn', floor: 'Academy', goal: `Finish the ${GOALS.lessons} core lessons` },
  { id: 'compete', n: 'Compete', floor: 'League arena', goal: `Journal ${GOALS.trades} trades and trade in ${GOALS.sprints} weekly sprints` },
  { id: 'live', n: 'Trade live', floor: 'Trading floor', goal: `${GOALS.rulesDays} trading days on the house rules` },
  { id: 'funded', n: 'Get funded', floor: 'The vault', goal: 'Pass an evaluation and track the funded account here' },
];

// ---- schema -----------------------------------------------------------------------
db.exec(`
CREATE TABLE IF NOT EXISTS lessons_done (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lesson TEXT NOT NULL,
  t INTEGER NOT NULL,
  PRIMARY KEY (user_id, lesson)
);
CREATE TABLE IF NOT EXISTS journal (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day TEXT NOT NULL,               -- trade date, YYYY-MM-DD (New York)
  sym TEXT NOT NULL,
  side INTEGER NOT NULL,           -- 1 long, -1 short
  qty INTEGER NOT NULL,
  entry REAL NOT NULL,
  exit REAL NOT NULL,
  pnl REAL NOT NULL,               -- after round-trip fees
  setup TEXT NOT NULL DEFAULT 'Other',
  plan INTEGER,                    -- 1 followed, 0 not, NULL not reviewed yet
  emo TEXT NOT NULL DEFAULT '',
  mistakes TEXT NOT NULL DEFAULT '[]',
  notes TEXT NOT NULL DEFAULT '',
  src TEXT NOT NULL DEFAULT 'manual',  -- manual | sim
  fill_id INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS journal_user ON journal(user_id, day);
CREATE UNIQUE INDEX IF NOT EXISTS journal_fill ON journal(user_id, fill_id) WHERE fill_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS funded_accounts (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  firm TEXT NOT NULL,
  size REAL NOT NULL,
  phase TEXT NOT NULL,             -- Evaluation | Funded
  status TEXT NOT NULL,            -- Active | Passed | Failed | Closed
  start INTEGER NOT NULL,
  bal REAL NOT NULL,
  target REAL NOT NULL,
  dd REAL NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS payouts (
  id INTEGER PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES funded_accounts(id) ON DELETE CASCADE,
  amt REAL NOT NULL,
  t INTEGER NOT NULL
);
`);
if (!all('PRAGMA table_info(users)').some((c) => c.name === 'last_seen')) db.exec('ALTER TABLE users ADD COLUMN last_seen INTEGER');

// ---- helpers ------------------------------------------------------------------------
const nyDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' });
export const today = (t = Date.now()) => nyDay.format(t);
const dayNum = (d) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 864e5;
const numDay = (n) => new Date(n * 864e5).toISOString().slice(0, 10);
const weekday = (d) => { const w = new Date(dayNum(d) * 864e5).getUTCDay(); return w > 0 && w < 6; };
const prevWeekday = (d) => { let n = dayNum(d) - 1; while (!weekday(numDay(n))) n--; return numDay(n); };
const isDay = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && numDay(dayNum(s)) === s;
const num = (v) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN);
const clean = (s, max) => String(s ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max);
const fee = (c, qty) => c.comm * 2 * qty;
const tradePnl = (c, side, qty, entry, exit) => +((exit - entry) * side * qty * pv(c) - fee(c, qty)).toFixed(2);

const coachEmails = () => new Set(String(process.env.COACH_EMAILS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean));
export const isCoach = (u) => !!u && !!u.email && coachEmails().has(String(u.email).toLowerCase());

const seen = new Map();
export function touchUser(userId) {
  const now = Date.now();
  if (now - (seen.get(userId) || 0) < 60e3) return;
  seen.set(userId, now);
  run('UPDATE users SET last_seen = ? WHERE id = ?', now, userId);
}

// ---- lessons ------------------------------------------------------------------------
export const lessonsDone = (userId) => all('SELECT lesson FROM lessons_done WHERE user_id = ?', userId).map((r) => r.lesson).filter((id) => LESSON_IDS.has(id));
export function setLesson(userId, lesson, done) {
  if (!LESSON_IDS.has(lesson)) return { ok: false, msg: 'No such lesson.' };
  if (done) run('INSERT OR IGNORE INTO lessons_done (user_id, lesson, t) VALUES (?,?,?)', userId, lesson, Date.now());
  else run('DELETE FROM lessons_done WHERE user_id = ? AND lesson = ?', userId, lesson);
  return { ok: true, done: lessonsDone(userId) };
}

// ---- journal ------------------------------------------------------------------------
const jrow = (r) => ({ ...r, mistakes: JSON.parse(r.mistakes || '[]'), plan: r.plan == null ? null : !!r.plan });
export const journalList = (userId) => all('SELECT * FROM journal WHERE user_id = ? ORDER BY day DESC, id DESC', userId).map(jrow);

function readTrade(b) {
  const c = CB[b.sym];
  if (!c) return { err: 'Pick a contract.' };
  const side = num(b.side) === -1 ? -1 : 1;
  const qty = Math.round(num(b.qty));
  if (!(qty >= 1 && qty <= 500)) return { err: 'Contracts must be between 1 and 500.' };
  const entry = num(b.entry), exit = num(b.exit);
  if (!(entry > 0 && exit > 0 && entry < 1e6 && exit < 1e6)) return { err: 'Enter the entry and exit price.' };
  if (!isDay(b.day) || b.day > today(Date.now() + 864e5)) return { err: 'Enter the trade date.' };
  const setup = SETUPS.includes(b.setup) ? b.setup : 'Other';
  const plan = b.plan === true || b.plan === 1 || b.plan === '1' ? 1 : b.plan === false || b.plan === 0 || b.plan === '0' ? 0 : null;
  const emo = EMO.includes(b.emo) ? b.emo : '';
  const mistakes = Array.isArray(b.mistakes) ? MISTAKES.filter((m) => b.mistakes.includes(m)) : [];
  const e = rt(c, entry), x = rt(c, exit);
  return { v: { day: b.day, sym: c.s, side, qty, entry: e, exit: x, pnl: tradePnl(c, side, qty, e, x), setup, plan, emo, mistakes: JSON.stringify(mistakes), notes: clean(b.notes, 1000) } };
}

export function saveTrade(userId, b, id = null) {
  const r = readTrade(b);
  if (r.err) return { ok: false, msg: r.err };
  const v = r.v;
  if (id) {
    const own = get('SELECT id FROM journal WHERE id = ? AND user_id = ?', id, userId);
    if (!own) return { ok: false, msg: 'Trade not found.' };
    run('UPDATE journal SET day=?, sym=?, side=?, qty=?, entry=?, exit=?, pnl=?, setup=?, plan=?, emo=?, mistakes=?, notes=? WHERE id = ?',
      v.day, v.sym, v.side, v.qty, v.entry, v.exit, v.pnl, v.setup, v.plan, v.emo, v.mistakes, v.notes, id);
    return { ok: true, msg: 'Trade updated.' };
  }
  if (get('SELECT COUNT(*) AS n FROM journal WHERE user_id = ?', userId).n >= 5000) return { ok: false, msg: 'Journal is full (5,000 trades).' };
  insert('INSERT INTO journal (user_id, day, sym, side, qty, entry, exit, pnl, setup, plan, emo, mistakes, notes, src, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    userId, v.day, v.sym, v.side, v.qty, v.entry, v.exit, v.pnl, v.setup, v.plan, v.emo, v.mistakes, v.notes, 'manual', Date.now());
  return { ok: true, msg: 'Trade saved.' };
}

export function deleteTrade(userId, id) {
  const r = run('DELETE FROM journal WHERE id = ? AND user_id = ?', id, userId);
  return r.changes ? { ok: true, msg: 'Trade deleted.' } : { ok: false, msg: 'Trade not found.' };
}

// Copies closed simulator trades into the journal once each. The member then adds
// the setup, whether they followed the plan and their mindset.
export function importSim(userId) {
  const fills = all(`SELECT f.* FROM fills f JOIN entries e ON e.id = f.entry_id WHERE e.user_id = ? AND f.pnl != 0
    AND NOT EXISTS (SELECT 1 FROM journal j WHERE j.user_id = ? AND j.fill_id = f.id) ORDER BY f.id LIMIT 500`, userId, userId);
  for (const f of fills) {
    const c = CB[f.sym];
    if (!c) continue;
    const side = -f.side; // the closing fill is opposite to the trade's direction
    const entry = rt(c, f.price - f.pnl / (f.qty * side * pv(c)));
    insert('INSERT INTO journal (user_id, day, sym, side, qty, entry, exit, pnl, setup, plan, emo, mistakes, notes, src, fill_id, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      userId, today(f.t), c.s, side, f.qty, entry, f.price, +(f.pnl - fee(c, f.qty)).toFixed(2), 'Other', null, '', '[]', '', 'sim', f.id, Date.now());
  }
  const n = fills.length;
  return { ok: true, n, msg: n ? `Imported ${n} closed trade${n === 1 ? '' : 's'} from the terminal. Add the setup and whether you followed your plan.` : 'No new closed trades in the terminal yet. Close a trade there first.' };
}

export function journalStats(list) {
  const s = { n: list.length, net: 0, gw: 0, gl: 0, wins: 0, losses: 0, planN: 0, planY: 0, planNet: 0, offN: 0, offNet: 0, setup: {}, emo: {}, day: {} };
  const perDay = {};
  for (const e of list) {
    const p = e.pnl;
    s.net += p;
    if (p > 0) { s.wins++; s.gw += p; } else { s.losses++; s.gl += p; }
    if (e.plan != null) { s.planN++; if (e.plan) { s.planY++; s.planNet += p; } else { s.offN++; s.offNet += p; } }
    (s.setup[e.setup] ||= { n: 0, p: 0 }).n++; s.setup[e.setup].p += p;
    const em = e.emo || 'Not logged';
    (s.emo[em] ||= { n: 0, p: 0 }).n++; s.emo[em].p += p;
    s.day[e.day] = (s.day[e.day] || 0) + p;
    (perDay[e.day] ||= []).push(e);
  }
  s.win = s.n ? (s.wins / s.n) * 100 : 0;
  s.pf = s.gl ? s.gw / -s.gl : null;
  s.avgW = s.wins ? s.gw / s.wins : 0;
  s.avgL = s.losses ? s.gl / s.losses : 0;
  s.adh = s.planN ? (s.planY / s.planN) * 100 : null;
  s.perPlan = s.planY ? s.planNet / s.planY : 0;
  s.perOff = s.offN ? s.offNet / s.offN : 0;
  // A "rules day": 1 or 2 trades, every one of them marked as following the plan.
  s.rulesDays = Object.values(perDay).filter((d) => d.length <= GOALS.maxTradesPerDay && d.every((e) => e.plan === true)).length;
  // Streak: weekdays in a row with at least one journaled trade, ending today or the last weekday.
  let d = today();
  if (!weekday(d) || !perDay[d]) d = prevWeekday(d);
  let n = 0;
  while (perDay[d]) { n++; d = prevWeekday(d); }
  s.streak = n;
  return s;
}

// ---- funded accounts ---------------------------------------------------------------
function accounts(userId) {
  const acc = all('SELECT * FROM funded_accounts WHERE user_id = ? ORDER BY (status = \'Active\') DESC, id DESC', userId);
  const pays = all('SELECT p.* FROM payouts p JOIN funded_accounts a ON a.id = p.account_id WHERE a.user_id = ? ORDER BY p.t', userId);
  for (const a of acc) a.payouts = pays.filter((p) => p.account_id === a.id).map(({ amt, t }) => ({ amt, t }));
  return acc;
}
const fundedCap = (acc) => acc.filter((x) => x.phase === 'Funded' && x.status === 'Active').reduce((s, x) => s + x.size, 0);
const paidOut = (acc) => acc.reduce((s, x) => s + x.payouts.reduce((y, p) => y + p.amt, 0), 0);

export function fundedView(userId) {
  const acc = accounts(userId);
  const fin = acc.filter((x) => x.phase === 'Evaluation' && x.status !== 'Active');
  const tot = get(`SELECT COALESCE(SUM(CASE WHEN phase='Funded' AND status='Active' THEN size END),0) AS cap,
    COUNT(DISTINCT CASE WHEN phase='Funded' AND status='Active' THEN user_id END) AS members FROM funded_accounts`);
  const paid = get('SELECT COALESCE(SUM(amt),0) AS p, COUNT(*) AS n FROM payouts').p;
  return {
    accounts: acc,
    mine: { cap: fundedCap(acc), evalSize: acc.filter((x) => x.phase === 'Evaluation' && x.status === 'Active').reduce((s, x) => s + x.size, 0), paid: paidOut(acc), passed: fin.filter((x) => x.status === 'Passed').length, finished: fin.length },
    coalition: { cap: tot.cap, members: tot.members, paid },
  };
}

export function addAccount(userId, b) {
  const firm = clean(b.firm, 60);
  if (!firm) return { ok: false, msg: 'Enter the firm name.' };
  const size = num(b.size), target = num(b.target), dd = num(b.dd);
  const phase = b.phase === 'Funded' ? 'Funded' : 'Evaluation';
  if (!(size >= 1000 && size <= 1e7)) return { ok: false, msg: 'Enter the account size.' };
  if (!(dd > 0 && dd < size)) return { ok: false, msg: 'Enter the maximum drawdown in dollars.' };
  if (phase === 'Evaluation' && !(target > 0 && target < size)) return { ok: false, msg: 'Enter the profit target in dollars.' };
  if (get("SELECT COUNT(*) AS n FROM funded_accounts WHERE user_id = ?", userId).n >= 200) return { ok: false, msg: 'Too many accounts.' };
  insert('INSERT INTO funded_accounts (user_id, firm, size, phase, status, start, bal, target, dd, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
    userId, firm, size, phase, 'Active', Date.now(), size, phase === 'Funded' ? 0 : target, dd, Date.now());
  return { ok: true, msg: 'Account added.' };
}

export function updateAccount(user, id, b) {
  const a = get('SELECT * FROM funded_accounts WHERE id = ? AND user_id = ?', id, user.id);
  if (!a) return { ok: false, msg: 'Account not found.' };
  const now = Date.now();
  if (b.action === 'balance') {
    const v = num(b.bal);
    if (!(v >= 0 && v <= 1e8)) return { ok: false, msg: 'Enter the balance.' };
    run('UPDATE funded_accounts SET bal = ?, updated_at = ? WHERE id = ?', v, now, id);
    return { ok: true, msg: 'Balance saved.' };
  }
  if (a.status !== 'Active') return { ok: false, msg: 'This account is closed.' };
  if (b.action === 'payout') {
    const v = num(b.amt);
    if (a.phase !== 'Funded') return { ok: false, msg: 'Payouts are logged on funded accounts.' };
    if (!(v > 0 && v <= 1e7)) return { ok: false, msg: 'Enter the payout amount.' };
    insert('INSERT INTO payouts (account_id, amt, t) VALUES (?,?,?)', id, v, now);
    post('payout', `${user.handle} logged a payout.`, user.id);
    return { ok: true, msg: 'Payout logged.' };
  }
  if (b.action === 'pass') {
    if (a.phase !== 'Evaluation') return { ok: false, msg: 'Only evaluations can be passed.' };
    run("UPDATE funded_accounts SET status = 'Passed', updated_at = ? WHERE id = ?", now, id);
    insert('INSERT INTO funded_accounts (user_id, firm, size, phase, status, start, bal, target, dd, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
      user.id, a.firm, a.size, 'Funded', 'Active', now, a.size, 0, a.dd, now);
    post('funded', `${user.handle} passed an evaluation and is now funded.`, user.id);
    return { ok: true, msg: 'Congratulations. Your funded account has been added.' };
  }
  if (b.action === 'fail' || b.action === 'close') {
    run('UPDATE funded_accounts SET status = ?, updated_at = ? WHERE id = ?', b.action === 'fail' ? 'Failed' : 'Closed', now, id);
    return { ok: true, msg: 'Account updated.' };
  }
  return { ok: false, msg: 'Unknown action.' };
}

export function deleteAccount(userId, id) {
  const r = run('DELETE FROM funded_accounts WHERE id = ? AND user_id = ?', id, userId);
  return r.changes ? { ok: true, msg: 'Account deleted.' } : { ok: false, msg: 'Account not found.' };
}

// ---- progress ------------------------------------------------------------------------
const sprintsTraded = (userId) => get(`SELECT COUNT(DISTINCT e.comp_id) AS n FROM entries e JOIN competitions c ON c.id = e.comp_id
  WHERE e.user_id = ? AND c.kind = 'weekly' AND EXISTS (SELECT 1 FROM fills f WHERE f.entry_id = e.id AND f.pnl != 0)`, userId).n;

export function progressOf(userId) {
  const done = lessonsDone(userId).length;
  const list = journalList(userId);
  const s = journalStats(list);
  const acc = accounts(userId);
  const sprints = sprintsTraded(userId);
  const funded = acc.some((x) => x.phase === 'Funded');
  const ev = acc.find((x) => x.phase === 'Evaluation' && x.status === 'Active');
  const parts = [
    { have: 1, need: 1, text: 'Account created' },
    { have: done, need: GOALS.lessons, text: `${done} of ${GOALS.lessons} lessons` },
    { have: Math.min(s.n, GOALS.trades) + Math.min(sprints, GOALS.sprints), need: GOALS.trades + GOALS.sprints, text: `${Math.min(s.n, GOALS.trades)} of ${GOALS.trades} trades journaled · ${Math.min(sprints, GOALS.sprints)} of ${GOALS.sprints} sprints traded`, ok: s.n >= GOALS.trades && sprints >= GOALS.sprints },
    { have: Math.min(s.rulesDays, GOALS.rulesDays), need: GOALS.rulesDays, text: `${s.rulesDays} of ${GOALS.rulesDays} days on the house rules` },
    { have: funded ? 1 : 0, need: 1, text: funded ? 'Funded account tracked' : ev ? `In a ${ev.firm} evaluation, ${Math.round(Math.max(0, Math.min(100, ((ev.bal - ev.size) / ev.target) * 100)))}% to target` : 'No evaluation logged yet' },
  ];
  const stages = STAGES.map((st, i) => {
    const p = parts[i];
    const ok = p.ok ?? p.have >= p.need;
    return { ...st, done: ok, pct: Math.round(Math.min(1, p.have / p.need) * 100), text: p.text };
  });
  const cur = stages.findIndex((x) => !x.done);
  const last20 = list.slice(0, 20).filter((e) => e.plan != null);
  const adh20 = last20.length ? Math.round((last20.filter((e) => e.plan).length / last20.length) * 100) : null;
  return { stages, current: cur < 0 ? stages.length : cur, lessons: done, journal: s, sprints, cap: fundedCap(acc), paid: paidOut(acc), evaluation: ev || null,
    toReview: list.filter((e) => e.plan == null).length, adh20 };
}

export function progressView(user) {
  const p = progressOf(user.id);
  const live = comps.liveWeekly();
  const board = live ? comps.leaderboard(live.id) : null;
  const r = board?.rows.find((x) => x.userId === user.id);
  const div = get('SELECT division FROM users WHERE id = ?', user.id).division;
  const lt = comps.leagueTable(div);
  const lr = lt.rows.find((x) => x.userId === user.id);
  const { setup, emo, day, ...js } = p.journal;
  return { ...p, journal: js, goals: GOALS, total: TOTAL, sprint: r ? { rank: r.rank, of: board.rows.length, ret: r.ret, name: board.comp.name } : null, division: DIVISIONS[div], leagueRank: lr ? { rank: lr.rank, of: lt.rows.length } : null };
}

// Coach view: every real member, with flags that suggest who to check in with.
export function coachView() {
  const users = all('SELECT id, handle, created_at, last_seen FROM users WHERE is_bot = 0 ORDER BY id');
  const weekAgo = today(Date.now() - 7 * 864e5);
  return users.map((u) => {
    const p = progressOf(u.id);
    const j7 = get('SELECT COUNT(*) AS n FROM journal WHERE user_id = ? AND day > ?', u.id, weekAgo).n;
    const adh = p.journal.adh == null ? null : Math.round(p.journal.adh);
    const last = u.last_seen || u.created_at;
    const flags = [adh != null && adh < 60 ? 'Plan followed under 60%' : '', j7 === 0 ? 'No journal this week' : '', Date.now() - last > 3 * 864e5 ? 'Inactive 3+ days' : ''].filter(Boolean);
    return { handle: u.handle, stage: STAGES[Math.min(p.current, STAGES.length - 1)].n, stageIdx: p.current, lessons: p.lessons, j7, adh, cap: p.cap, paid: p.paid, last, flags };
  }).sort((a, b) => b.flags.length - a.flags.length || a.stageIdx - b.stageIdx);
}

// ---- Blackline House: live numbers for the front page ---------------------------------
// Presence: which floor each logged-in member was last active on, from the API they used.
const FLOOR_OF = [
  [/^\/(learn|lessons)/, 'academy'],
  [/^\/(journal|funded)/, 'vault'],
  [/^\/(terminal|order|cancel|flatten|reset|account|league|comps|board|summary)/, 'arena'],
  [/^\/(progress|coach|house|me)/, 'lobby'],
];
const where = new Map(); // userId -> { floor, t }
export function markPresence(userId, path) {
  const hit = FLOOR_OF.find(([re]) => re.test(path));
  if (hit) where.set(userId, { floor: hit[1], t: Date.now() });
}
const HERE_MS = 10 * 60e3;
const STAGE_FLOOR = { join: 'lobby', learn: 'academy', compete: 'arena', live: 'trading-floor', funded: 'vault' };

let cache = null;
function houseShared() {
  if (cache && Date.now() - cache.t < 15e3) return cache.v;
  const now = Date.now();
  const here = {};
  for (const [, w] of where) if (now - w.t < HERE_MS) here[w.floor] = (here[w.floor] || 0) + 1;
  const users = all('SELECT id FROM users WHERE is_bot = 0');
  const onFloor = {};
  for (const u of users) {
    const c = progressOf(u.id).current;
    const f = STAGE_FLOOR[STAGES[Math.min(c, STAGES.length - 1)].id];
    onFloor[f] = (onFloor[f] || 0) + 1;
  }
  const live = comps.liveWeekly();
  const board = live ? comps.leaderboard(live.id) : null;
  const f = fundedView(0).coalition;
  const v = {
    members: users.length,
    online: Object.values(here).reduce((s, n) => s + n, 0),
    here, onFloor,
    sprint: board ? { name: board.comp.name, endsAt: board.comp.ends_at, of: board.rows.length, top: board.rows.slice(0, 3).map((r) => ({ rank: r.rank, handle: r.handle, bot: !!r.bot, ret: r.ret })), rows: board.rows.map((r) => ({ userId: r.userId, rank: r.rank, ret: r.ret })) } : null,
    vault: { journaledWeek: get('SELECT COUNT(*) AS n FROM journal WHERE day > ?', today(now - 7 * 864e5)).n, fundedCap: f.cap, fundedMembers: f.members, paidOut: f.paid },
    live: board ? [{ floor: 'arena', text: `${board.comp.name} is live` }] : [],
    stages: STAGES.map((s) => ({ ...s, floorId: STAGE_FLOOR[s.id] })),
  };
  cache = { t: now, v };
  return v;
}

export function houseView(user) {
  const s = houseShared();
  const { rows, ...sprint } = s.sprint || {};
  let me = null;
  if (user) {
    const p = progressOf(user.id);
    const r = rows?.find((x) => x.userId === user.id);
    me = {
      handle: user.handle, current: p.current,
      stages: p.stages.map(({ n, floor, done, pct, text }) => ({ n, floor, done, pct, text })),
      streak: p.journal.streak, sprintRank: r ? { rank: r.rank, of: rows.length } : null,
      cap: p.cap, evaluation: p.evaluation ? { firm: p.evaluation.firm, pct: Math.round(Math.max(0, Math.min(100, ((p.evaluation.bal - p.evaluation.size) / p.evaluation.target) * 100))) } : null,
    };
  }
  return { ...s, sprint: s.sprint ? sprint : null, me };
}
