import express from 'express';
import http from 'node:http';
import path from 'node:path';
import { WebSocketServer } from 'ws';
import { get, all, insert } from './db.js';
import { CONTRACTS, MARKETS, DIVISIONS, RULES, tickOf } from './contracts.js';
import { initMarkets, stepAll, persistPrices, tickMessage, flowSnapshot, flowMessage, mk, TICK, BAR } from './market.js';
import * as engine from './engine.js';
import * as comps from './comps.js';
import * as bots from './bots.js';
import { post, feed } from './activity.js';
import * as co from './coalition.js';
import { deskView } from './desk.js';
import { hashPassword, checkPassword, userFromCookie, startSession, endSession, limited } from './auth.js';

const PORT = Number(process.env.PORT) || 3000;

initMarkets();
comps.boot();
bots.ensureBots();

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'X-Frame-Options': 'DENY' });
  next();
});
app.use(express.json({ limit: '10kb' }));
app.use('/api', (req, res, next) => {
  if (req.method === 'POST' && !req.is('application/json')) return res.status(415).json({ ok: false, msg: 'Send JSON.' });
  req.user = userFromCookie(req.headers.cookie);
  if (req.user) { co.touchUser(req.user.id); co.markPresence(req.user.id, req.path); }
  next();
});
const needUser = (req, res, next) => (req.user ? next() : res.status(401).json({ ok: false, msg: 'Log in first.' }));
const me = (u) => (u ? { id: u.id, handle: u.handle, division: u.division, divisionName: DIVISIONS[u.division], coach: co.isCoach(u) } : null);
const idOf = (req) => Number(req.params.id) || 0;

// ---- accounts -----------------------------------------------------------------
app.get('/api/me', (req, res) => res.json({ user: me(req.user) }));

app.post('/api/signup', (req, res) => {
  if (limited('s' + req.ip, 8)) return res.status(429).json({ ok: false, msg: 'Too many attempts. Try again in a few minutes.' });
  const email = String(req.body.email || '').trim().toLowerCase();
  const handle = String(req.body.handle || '').trim();
  const pw = String(req.body.password || '');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) return res.json({ ok: false, msg: 'Enter a valid email address.' });
  if (!/^[A-Za-z0-9_.]{3,20}$/.test(handle)) return res.json({ ok: false, msg: 'Trader name: 3 to 20 letters, numbers, dots or underscores.' });
  if (pw.length < 8 || pw.length > 200) return res.json({ ok: false, msg: 'Password must be at least 8 characters.' });
  if (get('SELECT id FROM users WHERE email = ?', email)) return res.json({ ok: false, msg: 'That email already has an account. Log in instead.' });
  if (get('SELECT id FROM users WHERE handle = ?', handle)) return res.json({ ok: false, msg: 'That trader name is taken.' });
  const id = insert('INSERT INTO users (email, handle, pass, division, created_at) VALUES (?,?,?,?,?)', email, handle, hashPassword(pw), 0, Date.now());
  const live = comps.liveWeekly();
  if (live) comps.enter(live.id, id);
  post('join', `${handle} joined Blackline and starts in Bronze.`, id);
  startSession(req, res, id);
  res.json({ ok: true });
});

app.post('/api/login', (req, res) => {
  if (limited('l' + req.ip, 10)) return res.status(429).json({ ok: false, msg: 'Too many attempts. Try again in a few minutes.' });
  const u = get('SELECT id, pass FROM users WHERE email = ? AND is_bot = 0', String(req.body.email || '').trim().toLowerCase());
  if (!u || !checkPassword(String(req.body.password || ''), u.pass)) return res.json({ ok: false, msg: 'Email or password is wrong.' });
  startSession(req, res, u.id);
  res.json({ ok: true });
});

app.post('/api/logout', (req, res) => { endSession(req, res); res.json({ ok: true }); });

// ---- hub data ---------------------------------------------------------------------
function myEntry(compId, userId) {
  const e = get('SELECT id FROM entries WHERE comp_id = ? AND user_id = ?', compId, userId);
  return e ? engine.getAcc(e.id) : null;
}

app.get('/api/summary', (req, res) => {
  const live = comps.liveWeekly();
  const board = live ? comps.leaderboard(live.id) : null;
  let mine = null;
  if (req.user && live) {
    const a = myEntry(live.id, req.user.id);
    const row = board.rows.find((r) => r.userId === req.user.id);
    if (a && row) mine = { rank: row.rank, of: board.rows.length, equity: row.equity, ret: row.ret, today: engine.equity(a) - a.day0, status: a.status, why: a.why, trades: a.trades };
  }
  const division = req.user ? get('SELECT division FROM users WHERE id = ?', req.user.id).division : 0;
  res.json({
    user: me(req.user),
    live: board ? { ...board.comp, top: board.rows.slice(0, 10), you: board.rows.find((r) => r.userId === req.user?.id) || null } : null,
    mine,
    events: eventsFor(req.user?.id).slice(0, 6),
    league: comps.leagueTable(division),
    feed: feed(25),
  });
});

function eventsFor(userId) {
  const order = { live: 0, upcoming: 1, final: 2 };
  return all('SELECT * FROM competitions ORDER BY id DESC LIMIT 40')
    .map((c) => comps.compView(c, userId))
    .sort((a, b) => order[a.status] - order[b.status] || (a.status === 'final' ? b.ends_at - a.ends_at : a.starts_at - b.starts_at));
}

app.get('/api/comps', (req, res) => res.json({ user: me(req.user), comps: eventsFor(req.user?.id) }));
app.post('/api/comps/:id/join', needUser, (req, res) => {
  const ok = comps.enter(Number(req.params.id), req.user.id);
  res.json(ok ? { ok: true, msg: 'You are in.' } : { ok: false, msg: 'This event is closed.' });
});
app.post('/api/comps/:id/leave', needUser, (req, res) => {
  const ok = comps.leave(Number(req.params.id), req.user.id);
  res.json(ok ? { ok: true, msg: 'Registration withdrawn.' } : { ok: false, msg: 'You can only withdraw before an event starts.' });
});
app.get('/api/board/:id', (req, res) => {
  const b = comps.leaderboard(Number(req.params.id));
  b ? res.json(b) : res.status(404).json({ ok: false, msg: 'No such event.' });
});
app.get('/api/league', (req, res) => {
  const d = Math.max(0, Math.min(DIVISIONS.length - 1, Number(req.query.d) || 0));
  res.json({ user: me(req.user), ...comps.leagueTable(d) });
});

// ---- terminal -----------------------------------------------------------------------
app.get('/api/terminal', needUser, (req, res) => {
  const entries = all(`SELECT c.* FROM entries e JOIN competitions c ON c.id = e.comp_id WHERE e.user_id = ? AND c.status = 'live' ORDER BY c.kind = 'weekly' DESC, c.id`, req.user.id)
    .map((c) => comps.compView(c, req.user.id));
  res.json({ user: me(req.user), contracts: CONTRACTS, markets: MARKETS, bar: BAR, rules: RULES, comps: entries });
});

function accFor(req, res) {
  const a = myEntry(Number(req.body?.comp ?? req.params.comp), req.user.id);
  if (!a) res.status(404).json({ ok: false, msg: 'You are not entered in that event.' });
  return a;
}
const done = (a, r, res) => { engine.flushChanges(); res.json({ ...r, acct: engine.view(a) }); };
app.get('/api/account/:comp', needUser, (req, res) => { const a = accFor(req, res); if (a) res.json(engine.view(a)); });
app.post('/api/order', needUser, (req, res) => { const a = accFor(req, res); if (a) done(a, engine.placeOrder(a, req.body), res); });
app.post('/api/cancel', needUser, (req, res) => { const a = accFor(req, res); if (a) done(a, engine.cancelOrders(a, req.body), res); });
app.post('/api/flatten', needUser, (req, res) => { const a = accFor(req, res); if (a) done(a, engine.flatten(a, String(req.body.sym)), res); });
app.post('/api/reset', needUser, (req, res) => { const a = accFor(req, res); if (a) done(a, engine.resetAccount(a), res); });

// ---- flow: research screens -----------------------------------------------------------
app.get('/api/desk/:fn', needUser, async (req, res) => {
  if (limited('d' + req.user.id, 240)) return res.status(429).json({ ok: false, msg: 'Too many lookups. Try again in a few minutes.' });
  const [status, body] = await deskView(req.params.fn.toUpperCase(), String(req.query.sym || '').toUpperCase());
  res.status(status).json(body);
});

// ---- coalition: learn, journal, funded, progress ---------------------------------------
app.get('/api/learn', (req, res) => res.json({
  user: me(req.user), tracks: co.TRACKS, total: co.TOTAL, live: co.LIVE,
  liveRoom: req.user ? co.liveRoomUrl() : null, done: req.user ? co.lessonsDone(req.user.id) : [],
}));
app.post('/api/lessons', needUser, (req, res) => res.json(co.setLesson(req.user.id, String(req.body.lesson || ''), !!req.body.done)));

app.get('/api/journal', needUser, (req, res) => {
  const list = co.journalList(req.user.id);
  res.json({
    user: me(req.user), list, stats: co.journalStats(list), today: co.today(),
    setups: co.SETUPS, emo: co.EMO, mistakes: co.MISTAKES,
    contracts: CONTRACTS.map((c) => ({ s: c.s, n: c.n, tick: tickOf(c), tv: c.tv, comm: c.comm })),
  });
});
app.post('/api/journal', needUser, (req, res) => res.json(co.saveTrade(req.user.id, req.body)));
app.post('/api/journal/import', needUser, (req, res) => res.json(co.importSim(req.user.id)));
app.post('/api/journal/:id', needUser, (req, res) => res.json(co.saveTrade(req.user.id, req.body, idOf(req))));
app.post('/api/journal/:id/delete', needUser, (req, res) => res.json(co.deleteTrade(req.user.id, idOf(req))));

app.get('/api/funded', needUser, (req, res) => res.json({ user: me(req.user), ...co.fundedView(req.user.id) }));
app.post('/api/funded', needUser, (req, res) => res.json(co.addAccount(req.user.id, req.body)));
app.post('/api/funded/:id', needUser, (req, res) => res.json(co.updateAccount(req.user, idOf(req), req.body)));
app.post('/api/funded/:id/delete', needUser, (req, res) => res.json(co.deleteAccount(req.user.id, idOf(req))));

app.get('/api/house', (req, res) => res.json({ user: me(req.user), ...co.houseView(req.user) }));
app.get('/api/progress', needUser, (req, res) => res.json({ user: me(req.user), ...co.progressView(req.user) }));
app.get('/api/coach', needUser, (req, res) => {
  if (!co.isCoach(req.user)) return res.status(403).json({ ok: false, msg: 'Coaches only.' });
  res.json({ user: me(req.user), members: co.coachView(), stages: co.STAGES });
});

app.use('/api', (req, res) => res.status(404).json({ ok: false, msg: 'Not found.' }));
app.use(express.static(path.join(process.cwd(), 'public'), { extensions: ['html'] }));

// ---- live stream ---------------------------------------------------------------------
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4096 });

wss.on('connection', (ws, req) => {
  ws.user = userFromCookie(req.headers.cookie);
  ws.alive = true;
  ws.on('pong', () => (ws.alive = true));
  ws.on('message', (raw) => {
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (m.sub && mk[m.sub]) ws.send(JSON.stringify({ k: 'bars', m: m.sub, bars: mk[m.sub].bars.slice(-1440) }));
    if ('flow' in m) { // which market's order flow this page shows, or null for none
      ws.flow = typeof m.flow === 'string' && Object.hasOwn(mk, m.flow) ? m.flow : null;
      const now = Date.now();
      if (ws.flow && now - (ws.flowAt || 0) > 300) { ws.flowAt = now; ws.send(flowSnapshot(ws.flow)); }
    }
    if (m.comp && ws.user) {
      const a = myEntry(Number(m.comp), ws.user.id);
      ws.entryId = a ? a.id : null;
      if (a) ws.send(JSON.stringify({ k: 'acct', acct: engine.view(a) }));
    }
  });
});

engine.onAccount((a) => {
  let msg = null;
  for (const ws of wss.clients) {
    if (ws.entryId !== a.id || ws.readyState !== 1) continue;
    msg ||= JSON.stringify({ k: 'acct', acct: engine.view(a) });
    ws.send(msg);
  }
});

setInterval(() => {
  stepAll();
  engine.processTick();
  engine.flushChanges();
  const msg = tickMessage();
  for (const ws of wss.clients) if (ws.readyState === 1) ws.send(msg);
  const flow = {};
  for (const ws of wss.clients) {
    // A page that cannot keep up skips book updates; the next one is complete anyway.
    if (!ws.flow || ws.readyState !== 1 || ws.bufferedAmount > 1e6) continue;
    ws.send(flow[ws.flow] ||= flowMessage(ws.flow));
  }
}, TICK);
setInterval(() => { bots.act(); engine.flushChanges(); }, 1500);
setInterval(() => { comps.schedule(); engine.flushChanges(); }, 5000);
setInterval(() => { persistPrices(); engine.saveAll(); }, 10000);
setInterval(() => {
  for (const ws of wss.clients) { if (!ws.alive) ws.terminate(); else { ws.alive = false; ws.ping(); } }
}, 30000);

const shutdown = () => { persistPrices(); engine.saveAll(); process.exit(0); };
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

server.listen(PORT, () => console.log(`Blackline running on http://localhost:${PORT}`));
