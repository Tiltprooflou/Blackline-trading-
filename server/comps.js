// Seasons, weekly league competitions, special events, settlement and standings.
import { run, get, all, insert, tx, kvGet, kvSet } from './db.js';
import { CONTRACTS, DIVISIONS, POINTS, MOVE, RULES, dayKey } from './contracts.js';
import * as engine from './engine.js';
import { post } from './activity.js';

export const WEEK = 7 * 864e5;
const SEASON_WEEKS = 8;
const ALL = CONTRACTS.map((c) => c.s);

export const mondayUTC = (t) => {
  const d = new Date(t);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
};
export const currentSeason = () => get('SELECT * FROM seasons WHERE closed = 0 ORDER BY id DESC LIMIT 1');
export const weekOf = (s, t = Date.now()) => Math.floor((t - s.starts_at) / WEEK) + 1;
export const liveWeekly = () => get("SELECT * FROM competitions WHERE kind='weekly' AND status='live' ORDER BY id DESC LIMIT 1");

function createComp(c) {
  return insert(`INSERT INTO competitions (slug, name, kind, blurb, products, starts_at, ends_at, start_balance, dll, tdd, season_id, week, status)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    c.slug, c.name, c.kind, c.blurb || '', JSON.stringify(c.products), c.starts_at, c.ends_at,
    RULES.start, RULES.dll, RULES.tdd, c.season_id ?? null, c.week ?? null, c.starts_at <= Date.now() ? 'live' : 'upcoming');
}

export function enter(compId, userId) {
  const c = get('SELECT * FROM competitions WHERE id = ?', compId);
  if (!c || c.status === 'final') return null;
  const ex = get('SELECT id FROM entries WHERE comp_id = ? AND user_id = ?', compId, userId);
  if (ex) return ex.id;
  const id = insert(`INSERT INTO entries (comp_id, user_id, balance, peak, day0, day_key, joined_at) VALUES (?,?,?,?,?,?,?)`,
    compId, userId, c.start_balance, c.start_balance, c.start_balance, dayKey(), Date.now());
  if (c.status === 'live') engine.getAcc(id);
  return id;
}

export function leave(compId, userId) {
  const c = get('SELECT status FROM competitions WHERE id = ?', compId);
  if (!c || c.status !== 'upcoming') return false;
  run('DELETE FROM entries WHERE comp_id = ? AND user_id = ?', compId, userId);
  return true;
}

function ensureSeason(now) {
  let s = currentSeason();
  if (!s) {
    const n = (get('SELECT COUNT(*) AS n FROM seasons').n || 0) + 1;
    const id = insert('INSERT INTO seasons (name, starts_at, weeks) VALUES (?,?,?)', `Season ${n}`, mondayUTC(now), SEASON_WEEKS);
    s = get('SELECT * FROM seasons WHERE id = ?', id);
    post('season', `${s.name} has started: ${SEASON_WEEKS} weekly Index Sprints, five divisions.`);
  }
  return s;
}

function ensureWeekly(s, now) {
  const w = weekOf(s, now);
  if (w > s.weeks) return;
  const slug = `s${s.id}-w${w}`;
  if (get('SELECT id FROM competitions WHERE slug = ?', slug)) return;
  const starts = s.starts_at + (w - 1) * WEEK;
  const id = createComp({
    slug, name: `Index Sprint · Week ${w}`, kind: 'weekly', products: ALL, starts_at: starts, ends_at: starts + WEEK,
    season_id: s.id, week: w, blurb: `${s.name} league week. Every member is entered automatically.`,
  });
  for (const u of all('SELECT id FROM users')) enter(id, u.id);
  post('start', `Index Sprint · Week ${w} of ${s.name} is live.`);
}

// One-off events beside the league, created the first time the server starts.
function ensureSpecials(now) {
  if (kvGet('specials')) return;
  const day = (n, h) => Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), new Date(now).getUTCDate() + n, h);
  createComp({ slug: 'crude-oil-cup-1', name: 'Crude Oil Cup', kind: 'special', products: ['MCL'], starts_at: day(4, 13), ends_at: day(7, 21), blurb: 'Three days of Micro WTI only. Max 50 contracts.' });
  createComp({ slug: 'metals-open-1', name: 'Metals Open', kind: 'special', products: ['MGC'], starts_at: day(11, 13), ends_at: day(16, 21), blurb: 'Micro Gold only, five sessions.' });
  kvSet('specials', '1');
}

function rankEntries(compId, live) {
  const rows = all('SELECT e.id, e.user_id, e.status, e.final_equity, u.handle, u.division, u.is_bot FROM entries e JOIN users u ON u.id = e.user_id WHERE e.comp_id = ?', compId)
    .map((r) => {
      const a = live ? engine.getAcc(r.id) : null;
      return { ...r, equity: a ? engine.equity(a) : r.final_equity ?? 0, status: a ? a.status : r.status, trades: a ? a.trades : null };
    });
  return rows.sort((x, y) => (x.status === 'breached') - (y.status === 'breached') || y.equity - x.equity);
}

function settle(c) {
  const comp = engine.parseComp(c);
  engine.loadComp(c.id);
  const rows = all('SELECT id FROM entries WHERE comp_id = ?', c.id).map((r) => engine.getAcc(r.id));
  rows.forEach(engine.closeAll);
  engine.flushChanges();
  const ranked = rankEntries(c.id, true);
  tx(() => {
    ranked.forEach((r, i) => run('UPDATE entries SET final_rank = ?, final_equity = ? WHERE id = ?', i + 1, r.equity, r.id));
    run("UPDATE competitions SET status = 'final' WHERE id = ?", c.id);
    if (comp.kind === 'weekly') {
      const byDiv = {};
      for (const r of ranked) (byDiv[r.division] ||= []).push(r);
      for (const [d, list] of Object.entries(byDiv))
        list.forEach((r, i) => run('INSERT OR REPLACE INTO league_points (season_id, user_id, week, division, rank, points) VALUES (?,?,?,?,?,?)',
          comp.season_id, r.user_id, comp.week, Number(d), i + 1, POINTS[i] ?? 0));
    }
  });
  for (const r of rows) engine.unload(r.id);
  const w = ranked[0];
  if (w) post('result', `${w.handle} won ${comp.name} at ${pct((w.equity - comp.start_balance) / comp.start_balance * 100)}.`, w.user_id);
}

function closeSeason(s) {
  const moves = [];
  for (let d = 0; d < DIVISIONS.length; d++) {
    const t = seasonTotals(s.id, d);
    if (t.length < MOVE * 2) continue;
    if (d < DIVISIONS.length - 1) t.slice(0, MOVE).forEach((r) => moves.push([r.id, d + 1, r.handle]));
    if (d > 0) t.slice(-MOVE).forEach((r) => moves.push([r.id, d - 1, r.handle]));
  }
  tx(() => {
    for (const [id, d] of moves) run('UPDATE users SET division = ? WHERE id = ?', d, id);
    run('UPDATE seasons SET closed = 1 WHERE id = ?', s.id);
  });
  for (const [id, d, h] of moves) post('division', `${h} moves to ${DIVISIONS[d]} for next season.`, id);
  post('season', `${s.name} is over. Promotions and relegations are in.`);
}

function seasonTotals(seasonId, division) {
  return all(`SELECT u.id, u.handle, COALESCE(SUM(p.points), 0) AS pts FROM users u
    LEFT JOIN league_points p ON p.user_id = u.id AND p.season_id = ? WHERE u.division = ? GROUP BY u.id ORDER BY pts DESC, u.id`, seasonId, division);
}

export function schedule() {
  const now = Date.now();
  for (const c of all("SELECT * FROM competitions WHERE status = 'upcoming' AND starts_at <= ?", now)) {
    run("UPDATE competitions SET status = 'live' WHERE id = ?", c.id);
    engine.loadComp(c.id);
    if (c.kind !== 'weekly') post('start', `${c.name} is live.`);
  }
  for (const c of all("SELECT * FROM competitions WHERE status = 'live' AND ends_at <= ?", now)) settle(c);
  let s = ensureSeason(now);
  if (weekOf(s, now) > s.weeks && !get("SELECT id FROM competitions WHERE season_id = ? AND status != 'final'", s.id)) {
    closeSeason(s);
    s = ensureSeason(now);
  }
  ensureWeekly(s, now);
  ensureSpecials(now);
}

export function boot() {
  schedule();
  for (const c of all("SELECT id FROM competitions WHERE status = 'live'")) engine.loadComp(c.id);
}

// ---- read models for pages --------------------------------------------------
const pct = (n) => (n >= 0 ? '+' : '−') + Math.abs(n).toFixed(2) + '%';
const boardCache = new Map();

export function leaderboard(compId) {
  const c = get('SELECT * FROM competitions WHERE id = ?', compId);
  if (!c) return null;
  const hit = boardCache.get(compId);
  if (hit && Date.now() - hit.t < 1000) return hit.v;
  const rows = rankEntries(compId, c.status === 'live').map((r, i) => ({
    rank: i + 1, userId: r.user_id, handle: r.handle, bot: !!r.is_bot, division: DIVISIONS[r.division],
    equity: r.equity, ret: (r.equity - c.start_balance) / c.start_balance * 100, trades: r.trades, status: r.status,
  }));
  const v = { comp: compView(c), rows };
  boardCache.set(compId, { t: Date.now(), v });
  return v;
}

export function compView(c, userId) {
  const n = get('SELECT COUNT(*) AS n FROM entries WHERE comp_id = ?', c.id).n;
  const mine = userId ? get('SELECT id, final_rank FROM entries WHERE comp_id = ? AND user_id = ?', c.id, userId) : null;
  let winner = null;
  if (c.status === 'final') {
    const w = get('SELECT u.handle, e.final_equity FROM entries e JOIN users u ON u.id = e.user_id WHERE e.comp_id = ? AND e.final_rank = 1', c.id);
    if (w) winner = { handle: w.handle, ret: (w.final_equity - c.start_balance) / c.start_balance * 100 };
  }
  return {
    id: c.id, slug: c.slug, name: c.name, kind: c.kind, blurb: c.blurb, products: JSON.parse(c.products),
    starts_at: c.starts_at, ends_at: c.ends_at, status: c.status, start_balance: c.start_balance, dll: c.dll, tdd: c.tdd,
    week: c.week, entrants: n, joined: !!mine, myRank: mine?.final_rank ?? null, winner,
  };
}

export function leagueTable(division) {
  const s = currentSeason();
  if (!s) return null;
  const week = Math.min(weekOf(s), s.weeks);
  const pts = all('SELECT user_id, week, points FROM league_points WHERE season_id = ? AND division = ?', s.id, division);
  const members = all('SELECT id, handle, is_bot FROM users WHERE division = ?', division);
  const live = liveWeekly();
  const proj = {};
  if (live) leaderboard(live.id).rows.filter((r) => r.division === DIVISIONS[division]).forEach((r, i) => (proj[r.userId] = POINTS[i] ?? 0));
  const rows = members.map((m) => {
    const weeks = Array.from({ length: s.weeks }, (_, i) => pts.find((p) => p.user_id === m.id && p.week === i + 1)?.points ?? null);
    const banked = weeks.reduce((x, y) => x + (y || 0), 0);
    return { userId: m.id, handle: m.handle, bot: !!m.is_bot, weeks, live: proj[m.id] ?? null, banked, total: banked + (proj[m.id] ?? 0) };
  }).sort((a, b) => b.total - a.total || b.banked - a.banked);
  const n = rows.length, canMove = n >= MOVE * 2;
  rows.forEach((r, i) => {
    r.rank = i + 1;
    r.zone = canMove && i < MOVE && division < DIVISIONS.length - 1 ? 'up' : canMove && i >= n - MOVE && division > 0 ? 'down' : '';
  });
  return { season: { id: s.id, name: s.name, week, weeks: s.weeks, starts_at: s.starts_at, ends_at: s.starts_at + s.weeks * WEEK }, division, divisionName: DIVISIONS[division], divisions: DIVISIONS, points: POINTS, move: MOVE, rows };
}
