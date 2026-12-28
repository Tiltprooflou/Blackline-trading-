// BLACKLINE Intelligence on the server: records, audit trail, approvals, schedule and the optional
// language model layer. Calculations stay in public/intel/core. There is no order route here.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import express from 'express';
import Anthropic from '@anthropic-ai/sdk';
import { db, all, get, run, tx } from './db.js';
import { isCoach } from './coalition.js';
import { limited } from './auth.js';
import { bootMean, et, seal, hm } from '../public/intel/core/util.js';
import { dayPlan, nextJob } from '../public/intel/core/calendar.js';
import { DESK_KEYS } from '../public/intel/core/instruments.js';
import { parseCsv, fromFiles } from '../public/intel/core/tape.js';
import { runWarRoom, scoreRun } from '../public/intel/core/warroom.js';
import { STRATEGIES, signalsOf, proofOf, boardOf } from '../public/intel/core/playbook.js';
import { feedBars, feedStatus, newKey, receive, signals } from './feed.js';
import { council, forecasts } from '../public/intel/core/council.js';
import { threat } from '../public/intel/core/threat.js';
import { agent, systemPrompt } from '../public/intel/core/org.js';
import { digest } from '../public/intel/ui/store.js';

db.exec(fs.readFileSync(new URL('../intel/schema.sql', import.meta.url), 'utf8'));
const HERE = new URL('../public/intel/data/', import.meta.url), data = (f) => JSON.parse(fs.readFileSync(new URL(f, HERE), 'utf8'));
const on = (k) => String(process.env[k] || '').toLowerCase() === 'on', now = () => new Date().toISOString(), clock = () => useClock.ms ?? Date.now(), J = JSON.stringify;
export const isFounder = (u) => { const l = String(process.env.FOUNDER_EMAILS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean); return l.length ? !!u?.email && l.includes(String(u.email).toLowerCase()) : isCoach(u); };

export const useClock = { ms: null }; // tests set this; nothing else does

/* ---- audit ------------------------------------------------------------------------------------- */
export function audit(actor, action, ref, body) {
  const prev = get('SELECT seq, hash FROM intel_audit ORDER BY seq DESC LIMIT 1'), row = { seq: (prev?.seq || 0) + 1, at: now(), actor: String(actor), action, ref: String(ref), body_hash: seal(body ?? null), prev: prev?.hash || 'start' };
  run('INSERT INTO intel_audit (seq, at, actor, action, ref, body_hash, prev, hash) VALUES (?,?,?,?,?,?,?,?)', row.seq, row.at, row.actor, row.action, row.ref, row.body_hash, row.prev, seal(row));
}
export function verifyAudit() {
  let prev = 'start', n = 0;
  for (const { hash, ...r } of all('SELECT seq, at, actor, action, ref, body_hash, prev, hash FROM intel_audit ORDER BY seq')) { n++; if (r.seq !== n || r.prev !== prev || seal({ ...r }) !== hash) return { ok: false, rows: n, brokenAt: r.seq }; prev = hash; }
  return { ok: true, rows: n, head: prev };
}

/* ---- records ------------------------------------------------------------------------------------ */
const ID = /^[\w.:-]{1,80}$/, bad = (msg) => { throw Object.assign(new Error(msg), { user: true }); }, num = (x) => (Number.isFinite(x) ? x : null);
const TYPES = {
  runs: {
    put(id, r, actor) {
      const { score, seal: given, ...rest } = r; if (!r.seals || !Array.isArray(r.decisions) || !r.source) bad('That is not a War Room record.'); if (seal({ ...rest, score: score ?? null }) !== given) bad('The seal does not match the record.');
      const old = get('SELECT body FROM intel_runs WHERE id = ?', id);
      if (old) { const o = JSON.parse(old.body); if (seal([o.seals, o.decisions]) !== seal([r.seals, r.decisions])) bad('A sealed run cannot change.'); if (o.score || !score) return 'kept'; run('UPDATE intel_runs SET body = ?, seal = ? WHERE id = ?', J(r), given, id); } else {
        run('INSERT INTO intel_runs (id, trade_date, minute, source, real, seal, body, created_at) VALUES (?,?,?,?,?,?,?,?)', id, String(r.date), r.min | 0, String(r.source).slice(0, 120), r.real ? 1 : 0, given, J(r), now());
        for (const d of r.decisions) run('INSERT INTO intel_decisions (run_id, desk, call, agent, side, entry, stop, target, strength, reaper) VALUES (?,?,?,?,?,?,?,?,?,?)', id, String(d.desk), String(d.call), d.agent ? String(d.agent) : null, d.side | 0, num(d.entry), num(d.stop), num(d.target), d.strength | 0, String(r.candidates?.find((c) => c.desk === d.desk)?.verdict || '') || null);
        for (const m of r.minority || []) run('INSERT OR IGNORE INTO intel_minority (run_id, desk, agent, side, quality) VALUES (?,?,?,?,?)', id, String(m.desk), String(m.agent), m.side | 0, m.quality | 0);
      }
      for (const s of score || []) run('INSERT OR IGNORE INTO intel_outcomes (run_id, desk, agent, side, state, r, filled, is_primary, is_minority) VALUES (?,?,?,?,?,?,?,?,?)', id, String(s.desk), String(s.agent), s.side | 0, String(s.state), num(s.r) ?? 0, s.filled ? 1 : 0, s.primary ? 1 : 0, s.minority ? 1 : 0);
      audit(actor, score ? 'run scored' : 'run sealed', id, r);
    }, list: () => all('SELECT body FROM intel_runs ORDER BY created_at DESC LIMIT 60').map((r) => JSON.parse(r.body)),
  },
  forecasts: { put(id, r, actor) { if (!/^[0-9a-f]{64}$/.test(r.seal || '')) bad('A forecast needs its seal.'); const f = forecasts(data('macro.json')).find((x) => x.seal === r.seal), n = et(clock()); if (!f) bad('No sealed forecast matches.'); if (`${n.date} ${n.hm}` < f.resolves) bad(`That figure is not published until ${f.resolves} New York.`); if (!Number.isFinite(r.actual)) bad('Send the published figure.'); if (get('SELECT id FROM intel_forecasts WHERE id = ?', id)) bad('This forecast is already scored.'); run('INSERT INTO intel_forecasts (id, seal, body, created_at) VALUES (?,?,?,?)', id, r.seal, J(r), now()); audit(actor, 'forecast scored', id, r); }, list: () => all('SELECT body FROM intel_forecasts ORDER BY created_at DESC').map((r) => JSON.parse(r.body)) },
  league: { put(id, r, actor) { run('INSERT INTO intel_league (id, body, created_at) VALUES (?,?,?)', id, J(r), now()); audit(actor, 'league test', id, r); }, list: () => all('SELECT body FROM intel_league ORDER BY created_at DESC LIMIT 20').map((r) => JSON.parse(r.body)) },
  approvals: { put(id, r, actor) { if (!['approved', 'declined'].includes(r.choice)) bad('Approve or decline.'); run('INSERT INTO intel_approvals (id, key, choice, user_id, created_at) VALUES (?,?,?,?,?)', id, String(r.key).slice(0, 80), r.choice, Number(actor) || 0, now()); audit(actor, `founder ${r.choice}`, r.key, r); }, list: () => all('SELECT id, key, choice, created_at AS at FROM intel_approvals WHERE seq IN (SELECT MAX(seq) FROM intel_approvals GROUP BY id) ORDER BY seq DESC') },
};
export const put = (type, id, rec, actor) => tx(() => TYPES[type].put(id, rec, actor));

/* ---- schedule: off unless INTEL_SCHEDULE=on. Prepares reports, never orders. ---------------------- */
// The live feed first; a folder of files only for markets the feed does not cover.
export function loadBars(dir = process.env.INTEL_BARS_DIR) {
  const files = {}; let live = 0; for (const k of DESK_KEYS) { const b = feedBars(k); if (b.length >= 300) { files[k] = { bars: b }; live++; continue; } const f = dir && path.join(dir, `${k}.csv`); if (f && fs.existsSync(f)) files[k] = parseCsv(fs.readFileSync(f, 'utf8')); }
  return Object.keys(files).length ? fromFiles(files, live ? 'TradingView feed' : 'Your bars') : null;
}
// Which strategies are on the board is a founder decision, read from the approvals log every time.
const REAL = data('real.json');
export function bookOf(at = clock()) {
  return { focus: 'NQ', board: boardOf(Object.fromEntries(TYPES.approvals.list().map((r) => [r.key, r.choice]))), extra: signals(at - 70 * 864e5), proof: proofOf(REAL) };
}
const trackOf = (day) => ran(all('SELECT o.desk, o.agent, o.r FROM intel_outcomes o JOIN intel_runs u ON u.id = o.run_id WHERE u.real = 1 AND u.trade_date < ? AND o.filled = 1 AND o.state <> ?', day, 'OPEN'));
// Runs when one of the founder's rules fires on a bar that has just closed.
export function onFire({ desk, t }) {
  const tape = loadBars(); if (!tape?.m[desk]?.length) return null; const bars = tape.m[desk], i = bars.findLastIndex((b) => b.t <= t); if (i < 0 || bars[i].t !== t) return null;
  const book = bookOf(), fired = Object.keys(STRATEGIES).filter((id) => !STRATEGIES[id].hidden && signalsOf(bars, desk, id).signals.some((s) => s.i === i)).map((id) => STRATEGIES[id].name).concat(book.extra.filter((x) => x.desk === desk && x.t === t + 3e5).map((x) => x.name)); if (!fired.length) return null;
  const b = bars[i], r = runWarRoom(tape, { date: b.d, min: (b.min + 5) % 1440, track: trackOf(b.d), book }); if (r.error) return null; const why = `${desk}: ${fired.join(', ')}`; if (!get('SELECT 1 AS x FROM intel_runs WHERE id = ?', r.id)) { put('runs', r.id, digest(r, null), 'feed'); audit('feed', 'rule fired', r.id, why); } return { id: r.id, fired, say: r.atlas.say };
}
const waiting = new Set(); // let the other markets deliver the same bar first
const later = (x) => { const k = `${x.desk}${x.t}`; if (waiting.has(k)) return; waiting.add(k); setTimeout(() => { waiting.delete(k); try { onFire(x); } catch (e) { console.error('intel feed', e); } }, Number(process.env.INTEL_FEED_WAIT_MS ?? 8000)).unref(); };
const ran = (rows) => Object.fromEntries(Object.entries(Object.groupBy(rows, (r) => `${r.desk}.${r.agent}`)).map(([k, l]) => [k, { n: l.length, exp: l.reduce((a, x) => a + x.r, 0) / l.length, ci: l.length >= 30 ? bootMean(l.map((x) => x.r)) : null }]));
const JOBS = {
  debate(day, j) { const t = loadBars(); if (!t) return ['NO DATA', 'No bar feed is connected, so there was nothing to debate. Simulated prices are never used on the schedule.']; const r = runWarRoom(t, { date: day, min: j.at, track: trackOf(day), book: bookOf() }); if (r.error) return ['NO DATA', r.error]; put('runs', r.id, digest(r, null), 'schedule'); return ['DONE', r.atlas.say, { run: r.id }]; },
  council() { const m = data('macro.json'), s = data('stress.json'), c = council(m), t = threat(m, s), old = Math.round((Date.now() - Date.parse(c.asOf)) / 864e5); return ['DONE', `${old > 3 ? `The published data file is ${old} days old. ` : ''}${c.say} Threat index ${t.score}, ${t.level.toLowerCase()}.`, { asOf: c.asOf, bias: c.bias, threat: { score: t.score, range: t.range, coverage: t.coverage } }]; },
  recon(day) { const t = loadBars(), open = all('SELECT id, trade_date, minute, body FROM intel_runs WHERE real = 1 AND trade_date <= ? AND id NOT IN (SELECT run_id FROM intel_outcomes)', day); if (!t) return ['NO DATA', 'No bar feed is connected, so no trades could be scored.']; let n = 0; for (const o of open) { const was = JSON.parse(o.body), r = runWarRoom(t, { date: o.trade_date, min: o.minute, track: was.track || {}, book: was.board ? { ...bookOf(), board: was.board, focus: was.focus } : null }); if (r.error) continue; const old = JSON.parse(o.body), again = digest(r, null); if (seal(old.seals) !== seal(again.seals)) continue; const { seal: _, ...b } = old, sc = { ...b, score: digest(r, scoreRun(r, t)).score }; put('runs', o.id, { ...sc, seal: seal(sc) }, 'schedule'); n++; } return ['DONE', `Scored ${n} of ${open.length} open runs.`]; },
};
const HANDLER = { 'war-ny': JOBS.debate, 'opp-ny': JOBS.debate, 'war-asia': JOBS.debate, 'opp-asia': JOBS.debate, council: JOBS.council, 'asia-prep': JOBS.council, week: JOBS.council, recon: JOBS.recon };
export function tick(ms = Date.now()) {
  const n = et(ms), done = [];
  for (const j of dayPlan(n.date).jobs) {
    if (n.min < j.at || n.min > j.at + 10 || get('SELECT 1 AS x FROM intel_jobs WHERE day = ? AND job = ?', n.date, j.id)) continue; // ten minutes of grace, then it is missed
    let r; const day = j.at >= 1080 && j.id !== 'week' ? nextDay(n.date) : n.date; try { r = HANDLER[j.id] ? HANDLER[j.id](day, j) : ['BY HAND', 'This report is not automated yet.']; } catch (e) { r = ['FAILED', e.message]; }
    run('INSERT INTO intel_jobs (day, job, status, detail, body, created_at) VALUES (?,?,?,?,?,?)', n.date, j.id, r[0], r[1], r[2] ? J(r[2]) : null, now()); audit('schedule', `job ${r[0].toLowerCase()}`, `${n.date} ${j.id}`, r); done.push([j.id, ...r]);
  }
  return done;
}
const nextDay = (d) => new Date(Date.parse(d + 'T12:00:00Z') + 864e5).toISOString().slice(0, 10);

/* ---- language model layer: off unless INTEL_AI=on. Explains, never calculates. --------------------- */
const MODEL = 'claude-opus-5-6', MAX_OUT = 8000, PRICE = { in: 4, write: 5, read: 0.2, out: 20 }, budget = () => Number(process.env.INTEL_AI_DAILY_USD || 2); let client = null, held = 0;
export const cost = (u, model = MODEL) => { const k = model === MODEL ? 1 : 1.25; return (k * ((u.input_tokens || 0) * PRICE.in + (u.cache_creation_input_tokens || 0) * PRICE.write + (u.cache_read_input_tokens || 0) * PRICE.read * (k > 1 ? 2 : 1) + (u.output_tokens || 0) * PRICE.out)) / 1e6; };
export const spent = (day = et(Date.now()).date) => get('SELECT COALESCE(SUM(usd), 0) AS s FROM intel_ai_calls WHERE day = ?', day).s;
export function useClient(c) { client = c; }
export async function ask(id, question, facts) {
  const a = agent(id), day = et(Date.now()).date; if (!a) bad('No such agent.'); if (!question || question.length > 400) bad('Ask a question of up to 400 characters.'); if (String(facts).length > 12000) bad('Too much data for one question.');
  const worst = ((systemPrompt(a).length + String(facts).length + question.length) / 2.5 * PRICE.write + MAX_OUT * PRICE.out) / 1e6; // assume the longest answer until the bill is known
  if (spent(day) + held + worst > budget()) bad(`This question could pass today's limit of $${budget().toFixed(2)}. Raise INTEL_AI_DAILY_USD or ask tomorrow.`);
  held += worst;
  try {
    client ||= new Anthropic({ timeout: 120000 });
    const r = await client.beta.messages.create({ model: MODEL, max_tokens: MAX_OUT, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default', output_config: { effort: 'medium' }, system: [{ type: 'text', text: systemPrompt(a), cache_control: { type: 'ephemeral' } }], messages: [{ role: 'user', content: `<data>\n${facts}\n</data>\n\nThe founder asks: ${question}` }] });
    const usd = cost(r.usage, r.model); run('INSERT INTO intel_ai_calls (day, agent, model, stop, tokens_in, tokens_cached, tokens_out, usd, created_at) VALUES (?,?,?,?,?,?,?,?,?)', day, id, r.model, r.stop_reason || '', (r.usage.input_tokens || 0) + (r.usage.cache_creation_input_tokens || 0), r.usage.cache_read_input_tokens || 0, r.usage.output_tokens || 0, usd, now()); audit('founder', 'asked an agent', id, { question, usd });
    if (r.stop_reason === 'refusal') bad('The model declined to answer that.');
    const text = r.content.filter((b) => b.type === 'text').map((b) => b.text).join('').trim(); if (!text) bad('No answer came back. Try again.'); return { text: r.stop_reason === 'max_tokens' ? `${text}\n\n(The answer was cut off at its length limit.)` : text, usd, left: Math.max(0, budget() - spent(day)) };
  } catch (e) {
    if (e.user) throw e; if (e instanceof Anthropic.AuthenticationError) bad('The server has no valid Claude credentials.'); if (e instanceof Anthropic.RateLimitError) bad('The model is busy. Try again in a minute.'); if (e instanceof Anthropic.APIConnectionError) bad('The model could not be reached.'); if (e instanceof Anthropic.APIError) { console.error('intel ask', e.status, e.message); bad('The model returned an error. Details are in the server log.'); } if (/api ?key|auth/i.test(e.message)) bad('The server has no Claude credentials.'); throw e;
  } finally { held -= worst; }
}

/* ---- routes ------------------------------------------------------------------------------------------ */
export const intel = express.Router(); // TradingView cannot log in, so its one route checks the feed key instead
intel.post('/tv', (req, res) => { try { res.json(receive(req.body, req.ip, clock(), later)); } catch (e) { if (!e.user) console.error('intel feed', e); res.status(e.user ? e.code : 500).json({ ok: false, msg: e.user ? e.message : 'Server error.' }); } });
 const founder = (req, res, next) => (isFounder(req.user) ? next() : res.status(req.user ? 403 : 401).json({ ok: false, msg: 'Only the founder can open this.' })), safe = (fn) => async (req, res) => { try { res.json(await fn(req)); } catch (e) { if (!e.user) console.error('intel', e); res.status(e.user ? 400 : 500).json({ ok: false, msg: e.user ? e.message : 'Server error.' }); } };
intel.get('/status', (req, res) => { const f = isFounder(req.user), n = nextJob(); res.json({ ok: true, founder: f, schedule: on('INTEL_SCHEDULE'), ai: f && on('INTEL_AI'), execution: 'NOT BUILT', bars: f ? !!process.env.INTEL_BARS_DIR || Object.values(feedStatus().desks).some((d) => d.bars) : undefined, feed: f ? feedStatus(clock()) : undefined, next: n && { what: n.what, date: n.date, at: hm(n.at) }, spend: f ? { today: spent(), limit: budget() } : undefined }); });
intel.post('/feed/key', founder, safe((req) => { const key = newKey(req.user.id); audit(req.user.id, 'feed key made', 'feed', null); return { ok: true, key }; }));
intel.get('/feed', founder, safe(() => ({ ok: true, ...feedStatus(clock()), signals: signals(clock() - 14 * 864e5).reverse().slice(0, 30) })));
intel.get('/bars', founder, (req, res) => { const from = Number(req.query.since) || 0, row = (b) => [b.t, b.o, b.h, b.l, b.c, b.v, b.dl], body = J({ ok: true, desks: Object.fromEntries(DESK_KEYS.map((k) => [k, feedBars(k).filter((b) => b.t > from).map(row)])), signals: signals(clock() - 70 * 864e5) }); res.set({ 'Content-Type': 'application/json', 'Content-Encoding': 'gzip', 'Cache-Control': 'no-store' }).send(zlib.gzipSync(body)); });
intel.get('/audit', founder, safe(() => ({ ok: true, chain: verifyAudit(), rows: all('SELECT seq, at, actor, action, ref, hash FROM intel_audit ORDER BY seq DESC LIMIT 50') })));
intel.get('/jobs', founder, safe(() => ({ ok: true, rows: all('SELECT day, job, status, detail, created_at AS at FROM intel_jobs ORDER BY created_at DESC LIMIT 40') })));
intel.get('/log/:type', founder, safe((req) => { const t = Object.hasOwn(TYPES, req.params.type) && TYPES[req.params.type]; if (!t) bad('Unknown record type.'); return { ok: true, rows: t.list() }; }));
intel.post('/log/:type', founder, safe((req) => { const { id, record } = req.body; if (!Object.hasOwn(TYPES, req.params.type)) bad('Unknown record type.'); if (!ID.test(id || '') || !record || typeof record !== 'object') bad('Send an id and a record.'); put(req.params.type, id, record, req.user.id); return { ok: true }; }));
intel.post('/ask', founder, safe(async (req) => { if (!on('INTEL_AI')) bad('The language model layer is off.'); if (limited(`ask${req.user.id}`, 30)) bad('Too many questions. Try again in a few minutes.'); return { ok: true, ...(await ask(String(req.body.agent || ''), String(req.body.question || '').trim(), String(req.body.facts || ''))) }; }));
export function startSchedule() { if (!on('INTEL_SCHEDULE')) return false; tick(); setInterval(() => { try { tick(); } catch (e) { console.error('intel schedule', e); } }, 20000).unref(); return true; }
