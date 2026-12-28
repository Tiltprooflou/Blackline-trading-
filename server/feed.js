// The TradingView feed. TradingView posts closed five-minute bars, and signals from the founder's own
// scripts, to one address. The key in the message can add data and nothing else: it cannot log in, read
// anything back or trade, and there is no order route anywhere in this server.
import crypto from 'node:crypto';
import { db, all, get, run, tx } from './db.js';
import { limited } from './auth.js';
import { DESKS, DESK_KEYS } from '../public/intel/core/instruments.js';
import { slug } from '../public/intel/core/playbook.js';
import { BAR_MIN, stamp } from '../public/intel/core/tape.js';

const STEP = BAR_MIN * 6e4, sha = (x) => crypto.createHash('sha256').update(String(x)).digest(), bad = (msg, code = 400) => { throw Object.assign(new Error(msg), { user: true, code }); };
const ROOTS = Object.entries(DESKS).flatMap(([k, d]) => [[d.micro, k], [k, k]]);
// MNQ1!, CME_MINI:MNQ1!, MNQH2027 and NQ1! all belong to the NQ desk.
export function deskOf(symbol) { const s = String(symbol || '').toUpperCase().split(':').pop(); return ROOTS.find(([r]) => new RegExp(`^${r}([12]!|[FGHJKMNQUVXZ]\\d{1,4})?$`).test(s))?.[1] || null; }

export function newKey(userId) { const key = crypto.randomBytes(24).toString('base64url'); run('INSERT INTO intel_feed_keys (hash, user_id, created_at) VALUES (?,?,?)', sha(key).toString('hex'), userId, new Date().toISOString()); return key; }
const current = () => get('SELECT hash, created_at FROM intel_feed_keys ORDER BY seq DESC LIMIT 1');
function keyOk(key) { const k = current(); return !!k && typeof key === 'string' && key.length <= 100 && crypto.timingSafeEqual(sha(key), Buffer.from(k.hash, 'hex')); }

const ok = (x) => typeof x === 'number' && Number.isFinite(x);
// A bar must be closed, on the five-minute grid and possible. One wrong row rejects nothing else.
export function cleanBars(rows, now) {
  const out = []; let skipped = 0;
  for (const r of rows) { const [t, o, h, l, c, v, dl] = Array.isArray(r) ? r : []; if (![t, o, h, l, c].every(ok) || t % STEP || t + STEP > now + 6e4 || t < now - 400 * 864e5 || l <= 0 || h < Math.max(o, c) || l > Math.min(o, c) || h > l * 1.2) { skipped++; continue; } out.push({ t, o, h, l, c, v: ok(v) && v >= 0 ? v : 0, dl: ok(dl) && Math.abs(dl) <= (ok(v) ? v : 0) ? dl : null }); }
  return { bars: out, skipped };
}
export function addBars(desk, bars) {
  let added = 0, changed = 0; const at = new Date().toISOString(), put = db.prepare('INSERT OR IGNORE INTO intel_bars (desk, t, o, h, l, c, v, dl, at) VALUES (?,?,?,?,?,?,?,?,?)'), old = db.prepare('SELECT c FROM intel_bars WHERE desk = ? AND t = ?');
  tx(() => { for (const b of bars) if (put.run(desk, b.t, b.o, b.h, b.l, b.c, b.v, b.dl, at).changes) added++; else if (old.get(desk, b.t).c !== b.c) changed++; }); return { added, changed };
}
export function addSignal(m, now) {
  const desk = deskOf(m.symbol), D = DESKS[desk], side = m.side === 'long' ? 1 : m.side === 'short' ? -1 : 0, name = String(m.strategy || '').trim().slice(0, 40), t = ok(m.time) ? Math.floor(m.time / STEP) * STEP : Math.floor(now / STEP) * STEP, q = (x) => (ok(x) ? Math.round(x / D.tick) * D.tick : null);
  if (!desk) bad('Unknown symbol.'); if (!name || slug(name) === 'tv-') bad('Name the strategy.'); if (!side) bad('Side must be long or short.'); const [entry, stop, t1, t2] = [m.entry, m.stop, m.t1, m.t2].map(q);
  if (entry === null || stop === null || t1 === null) bad('A signal needs entry, stop and t1.'); if ((entry - stop) * side <= 0) bad('The stop is on the wrong side of the entry.'); if ((t1 - entry) * side <= 0) bad('The target is on the wrong side of the entry.'); if (Math.abs(entry - stop) > entry * 0.03) bad('The stop is more than 3% away.'); if (t > now + 6e4 || t < now - 864e5) bad('The signal time is not recent.');
  const strategy = slug(name), id = `${strategy}-${desk}-${t}-${side}`, r = run('INSERT OR IGNORE INTO intel_signals (id, strategy, name, desk, t, side, entry, stop, t1, t2, note, at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)', id, strategy, name, desk, t, side, entry, stop, t1, t2 !== null && (t2 - t1) * side > 0 ? t2 : null, String(m.note || '').slice(0, 160), new Date().toISOString());
  return { id, desk, strategy, t, added: r.changes };
}
export const signals = (from = 0) => all('SELECT id AS key, strategy AS id, name, desk, t, side, entry, stop, t1, t2, note FROM intel_signals WHERE t >= ? ORDER BY t', from).map((x) => ({ ...x, risk: Math.abs(x.entry - x.stop) }));

const KEEP = 86 * 864e5; // about sixty sessions
// Starts on a whole trade date, so a replay later the same day sees the same past.
export function feedBars(desk) {
  const z = get('SELECT MIN(t) AS a, MAX(t) AS z FROM intel_bars WHERE desk = ?', desk); if (!z.z) return []; const from = z.z - KEEP, b = stamp(all('SELECT t, o, h, l, c, v, dl FROM intel_bars WHERE desk = ? AND t >= ? ORDER BY t', desk, from));
  return z.a >= from ? b : b.slice(b.findIndex((x) => x.d !== b[0].d));
}
export function feedStatus(now = Date.now()) {
  const desks = Object.fromEntries(DESK_KEYS.map((k) => { const r = get('SELECT COUNT(*) AS n, MIN(t) AS a, MAX(t) AS z, SUM(dl IS NOT NULL) AS d FROM intel_bars WHERE desk = ?', k); return [k, { bars: r.n, from: r.a, last: r.z, delta: r.n ? r.d / r.n : 0, age: r.z ? Math.max(0, Math.round((now - r.z - STEP) / 6e4)) : null }]; }));
  return { key: !!current(), keyMade: current()?.created_at || null, desks };
}

// One request in, a short answer out. TradingView drops a request after three seconds, so the War Room
// starts after the answer has gone.
export function receive(m, ip, now, after) {
  if (!m || typeof m !== 'object' || !keyOk(m.key)) { if (limited(`tv${ip}`, 30)) bad('Too many wrong keys.', 429); bad('Wrong key.', 401); }
  if (m.type === 'signal') { const s = addSignal(m, now); if (s.added) after?.({ desk: s.desk, t: s.t - STEP, signal: s }); return { ok: true, added: s.added }; }
  if (m.type !== 'bars') bad('Type must be bars or signal.'); if (String(m.tf) !== '5') bad('Send five-minute bars.'); const desk = deskOf(m.symbol); if (!desk) bad('Unknown symbol.'); if (!Array.isArray(m.bars) || !m.bars.length || m.bars.length > 1000) bad('Send 1 to 1000 bars.');
  const { bars, skipped } = cleanBars(m.bars, now), r = addBars(desk, bars), last = bars.reduce((a, b) => Math.max(a, b.t), 0); if (r.added && now - last - STEP < 6e5) after?.({ desk, t: last }); return { ok: true, desk, ...r, skipped };
}
