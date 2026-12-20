// Server-side trading engine. The server is the only place fills, P&L and
// rule checks happen, so a competitor cannot change results from the browser.
import { run, get, all, insert } from './db.js';
import { CB, pv, tickOf, rt, dayKey } from './contracts.js';
import { mk } from './market.js';
import { post } from './activity.js';

const accs = new Map(); // entry id -> live account
const listeners = new Set();
const changed = new Set();
let ocoSeq = (get('SELECT MAX(oco) AS m FROM orders')?.m ?? 0) + 1;

export const onAccount = (fn) => listeners.add(fn);
const touch = (a) => changed.add(a);
export function flushChanges() {
  for (const a of changed) for (const fn of listeners) fn(a);
  changed.clear();
}

const last = (sym) => mk[CB[sym].m].last;
const bid = (c) => mk[c.m].last;
const ask = (c) => +(mk[c.m].last + tickOf(c)).toFixed(2);
const fp = (c, v) => v.toFixed(tickOf(c) === 0.1 ? 1 : 2);
const money = (n) => (n < 0 ? '−' : '') + '$' + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const parseComp = (c) => ({ ...c, products: JSON.parse(c.products) });

function load(entryId) {
  const e = get('SELECT * FROM entries WHERE id = ?', entryId);
  if (!e) return null;
  const comp = parseComp(get('SELECT * FROM competitions WHERE id = ?', e.comp_id));
  const u = get('SELECT id, handle, is_bot FROM users WHERE id = ?', e.user_id);
  const a = {
    id: e.id, comp, userId: u.id, handle: u.handle, isBot: !!u.is_bot,
    bal: e.balance, peak: e.peak, day0: e.day0, dayKey: e.day_key,
    status: e.status, why: e.why, resets: e.resets, milestone: e.milestone,
    trades: get('SELECT COUNT(*) AS n FROM fills WHERE entry_id = ? AND pnl != 0', e.id).n,
    pos: {}, ord: [],
  };
  for (const p of all('SELECT sym, q, avg FROM positions WHERE entry_id = ?', e.id)) a.pos[p.sym] = { q: p.q, avg: p.avg };
  a.ord = all('SELECT * FROM orders WHERE entry_id = ? ORDER BY id', e.id).map((o) => ({ ...o, reduce: !!o.reduce }));
  accs.set(e.id, a);
  return a;
}
export const getAcc = (entryId) => accs.get(entryId) || load(entryId);
export const unload = (entryId) => accs.delete(entryId);
export const liveAccs = () => [...accs.values()].filter((a) => a.comp.status === 'live');
export function loadComp(compId) {
  for (const e of all('SELECT id FROM entries WHERE comp_id = ?', compId)) {
    const a = getAcc(e.id);
    a.comp = parseComp(get('SELECT * FROM competitions WHERE id = ?', compId));
  }
}

export const openPL = (a) => Object.entries(a.pos).reduce((s, [sym, p]) => s + (p.q ? (last(sym) - p.avg) * p.q * pv(CB[sym]) : 0), 0);
export const equity = (a) => a.bal + openPL(a);
export const floorOf = (a) => Math.min(a.peak - a.comp.tdd, a.comp.start_balance);

function saveEntry(a) {
  run('UPDATE entries SET balance=?, peak=?, day0=?, day_key=?, status=?, why=?, resets=?, milestone=? WHERE id=?',
    a.bal, a.peak, a.day0, a.dayKey, a.status, a.why, a.resets, a.milestone, a.id);
}
export const saveAll = () => { for (const a of accs.values()) saveEntry(a); };

function savePos(a, sym) {
  const p = a.pos[sym];
  if (!p || !p.q) { delete a.pos[sym]; run('DELETE FROM positions WHERE entry_id=? AND sym=?', a.id, sym); }
  else run('INSERT INTO positions (entry_id, sym, q, avg) VALUES (?,?,?,?) ON CONFLICT(entry_id, sym) DO UPDATE SET q=excluded.q, avg=excluded.avg', a.id, sym, p.q, p.avg);
}

function addOrder(a, o) {
  o.created_at = Date.now();
  o.id = insert('INSERT INTO orders (entry_id, sym, side, type, qty, price, oco, reduce, tp, sl, tag, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
    a.id, o.sym, o.side, o.type, o.qty, o.price, o.oco ?? null, o.reduce ? 1 : 0, o.tp ?? null, o.sl ?? null, o.tag || '', o.created_at);
  a.ord.push(o);
}
function dropOrders(a, pred) {
  const gone = a.ord.filter(pred);
  if (!gone.length) return 0;
  a.ord = a.ord.filter((o) => !pred(o));
  for (const o of gone) run('DELETE FROM orders WHERE id = ?', o.id);
  return gone.length;
}

function fill(a, c, side, qty, price) {
  const p = a.pos[c.s] || (a.pos[c.s] = { q: 0, avg: 0 });
  const comm = c.comm * qty;
  let pnl = 0;
  if (!p.q || Math.sign(p.q) === side) {
    p.avg = (p.avg * Math.abs(p.q) + price * qty) / (Math.abs(p.q) + qty);
    p.q += side * qty;
  } else {
    const closed = Math.min(qty, Math.abs(p.q));
    pnl = (price - p.avg) * closed * Math.sign(p.q) * pv(c);
    p.q += side * qty;
    if (!p.q) p.avg = 0;
    else if (Math.sign(p.q) === side) p.avg = price; // flipped through zero
  }
  a.bal += pnl - comm;
  if (pnl) a.trades++;
  insert('INSERT INTO fills (entry_id, sym, side, qty, price, pnl, comm, t) VALUES (?,?,?,?,?,?,?,?)', a.id, c.s, side, qty, price, pnl, comm, Date.now());
  savePos(a, c.s);
  if (!a.pos[c.s]) dropOrders(a, (o) => o.reduce && o.sym === c.s);
  saveEntry(a);
  touch(a);
  return pnl;
}

function bracket(a, c, side, qty, px, tp, sl) {
  const g = ocoSeq++;
  if (tp) addOrder(a, { sym: c.s, side: -side, type: 'LMT', qty, price: rt(c, px + side * tp * tickOf(c)), oco: g, reduce: true, tag: 'Target' });
  if (sl) addOrder(a, { sym: c.s, side: -side, type: 'STP', qty, price: rt(c, px - side * sl * tickOf(c)), oco: g, reduce: true, tag: 'Stop' });
}

function execOrder(a, o, px) {
  const c = CB[o.sym];
  dropOrders(a, (x) => x === o);
  let q = o.qty;
  if (o.reduce) {
    const p = a.pos[o.sym];
    if (!p || !p.q || Math.sign(p.q) === o.side) return;
    q = Math.min(q, Math.abs(p.q));
  }
  if (o.oco) dropOrders(a, (x) => x.oco === o.oco);
  fill(a, c, o.side, q, px);
  if (o.tp || o.sl) bracket(a, c, o.side, q, px, o.tp, o.sl);
}

function workOrders(a) {
  for (const o of [...a.ord]) {
    if (!a.ord.includes(o)) continue;
    const c = CB[o.sym], b = bid(c), k = ask(c);
    let px = null;
    if (o.side > 0) {
      if (o.type === 'LMT' && k <= o.price) px = Math.min(k, o.price);
      if (o.type === 'STP' && k >= o.price) px = k;
    } else {
      if (o.type === 'LMT' && b >= o.price) px = Math.max(b, o.price);
      if (o.type === 'STP' && b <= o.price) px = b;
    }
    if (px !== null) execOrder(a, o, px);
  }
}

export function closeAll(a) {
  dropOrders(a, () => true);
  for (const sym of Object.keys(a.pos)) {
    const p = a.pos[sym], c = CB[sym];
    if (p.q) fill(a, c, -Math.sign(p.q), Math.abs(p.q), p.q > 0 ? bid(c) : ask(c));
  }
  touch(a);
}

const MILESTONES = [0.02, 0.05, 0.1, 0.2];
export function processTick() {
  const dk = dayKey();
  for (const a of accs.values()) {
    if (a.comp.status !== 'live') continue;
    if (a.dayKey !== dk) { a.day0 = equity(a); a.dayKey = dk; saveEntry(a); touch(a); }
    if (a.ord.length) workOrders(a);
    if (a.status !== 'active') continue;
    const e = equity(a);
    if (e > a.peak) a.peak = e;
    const hitDD = e <= floorOf(a), hitDay = e <= a.day0 - a.comp.dll;
    if (hitDD || hitDay) {
      a.status = 'breached';
      a.why = hitDD ? 'trailing drawdown floor' : 'daily loss limit';
      closeAll(a);
      saveEntry(a);
      post('breach', `${a.handle} hit the ${a.why} in ${a.comp.name}.`, a.userId);
      continue;
    }
    const ret = (e - a.comp.start_balance) / a.comp.start_balance;
    const m = MILESTONES.filter((x) => ret >= x).pop();
    if (m && m > a.milestone) {
      a.milestone = m;
      saveEntry(a);
      post('milestone', `${a.handle} is up ${Math.round(m * 100)}% in ${a.comp.name}.`, a.userId);
    }
  }
}

// ---- actions a trader can take ---------------------------------------------
const err = (msg) => ({ ok: false, msg });

export function placeOrder(a, body) {
  if (a.comp.status !== 'live') return err('This competition is not live.');
  if (a.status !== 'active') return err('Trading is stopped on this account. Restart it to keep going.');
  const c = CB[body.sym];
  if (!c) return err('Unknown contract.');
  if (!a.comp.products.includes(c.s)) return err(`${c.s} is not traded in ${a.comp.name}.`);
  const side = body.side === 1 ? 1 : body.side === -1 ? -1 : 0;
  const type = ['MKT', 'LMT', 'STP'].includes(body.type) ? body.type : null;
  const qty = Number(body.qty);
  if (!side || !type) return err('Bad order.');
  if (!Number.isInteger(qty) || qty < 1 || qty > c.max) return err(`Quantity must be 1 to ${c.max}.`);
  const cur = a.pos[c.s]?.q || 0;
  if (Math.abs(cur + side * qty) > c.max) return err(`Rejected: max position is ${c.max} ${c.s}.`);
  const ticks = (v) => (v == null || v === '' ? null : Number.isInteger(+v) && +v >= 1 && +v <= 4000 ? +v : NaN);
  const tp = ticks(body.tp), sl = ticks(body.sl);
  if (Number.isNaN(tp) || Number.isNaN(sl)) return err('Target and stop must be whole numbers of ticks.');

  if (type === 'MKT') {
    const px = side > 0 ? ask(c) : bid(c);
    const pnl = fill(a, c, side, qty, px);
    if (tp || sl) bracket(a, c, side, qty, px, tp, sl);
    return { ok: true, msg: `Filled: ${side > 0 ? 'bought' : 'sold'} ${qty} ${c.s} @ ${fp(c, px)}${pnl ? ' · ' + (pnl > 0 ? '+' : '') + money(pnl) : ''}` };
  }
  const price = rt(c, Number(body.price));
  if (!(price > 0)) return err('Enter a price.');
  if (type === 'STP' && (side > 0 ? price <= ask(c) : price >= bid(c)))
    return err(`A ${side > 0 ? 'buy' : 'sell'} stop must be ${side > 0 ? 'above the ask' : 'below the bid'}.`);
  addOrder(a, { sym: c.s, side, type, qty, price, tp, sl, tag: '' });
  workOrders(a);
  touch(a);
  return { ok: true, msg: `Working: ${side > 0 ? 'buy' : 'sell'} ${type === 'LMT' ? 'limit' : 'stop'} ${qty} ${c.s} @ ${fp(c, price)}` };
}

export function cancelOrders(a, { id, sym }) {
  const n = dropOrders(a, (o) => (id ? o.id === Number(id) : sym ? o.sym === sym : true));
  touch(a);
  return { ok: true, msg: n ? `${n} order${n === 1 ? '' : 's'} cancelled.` : 'Nothing to cancel.' };
}

export function flatten(a, sym) {
  if (a.comp.status !== 'live') return err('This competition is not live.');
  const p = a.pos[sym], c = CB[sym];
  dropOrders(a, (o) => o.sym === sym);
  if (!c || !p || !p.q) { touch(a); return { ok: true, msg: `No open ${sym} position.` }; }
  const q = Math.abs(p.q), side = -Math.sign(p.q), px = side > 0 ? ask(c) : bid(c);
  const pnl = fill(a, c, side, q, px);
  return { ok: true, msg: `Closed ${q} ${sym} @ ${fp(c, px)} · ${(pnl >= 0 ? '+' : '') + money(pnl)}` };
}

export function resetAccount(a) {
  if (a.comp.status !== 'live') return err('This competition is not live.');
  dropOrders(a, () => true);
  for (const sym of Object.keys(a.pos)) { a.pos[sym].q = 0; savePos(a, sym); }
  a.bal = a.peak = a.day0 = a.comp.start_balance;
  a.dayKey = dayKey();
  a.status = 'active'; a.why = ''; a.milestone = 0; a.resets++;
  saveEntry(a);
  touch(a);
  return { ok: true, msg: `Account restarted at ${money(a.comp.start_balance)}.` };
}

export function view(a) {
  const c = a.comp;
  return {
    entryId: a.id,
    comp: { id: c.id, name: c.name, kind: c.kind, products: c.products, ends_at: c.ends_at, starts_at: c.starts_at, start_balance: c.start_balance, dll: c.dll, tdd: c.tdd, status: c.status },
    bal: a.bal, peak: a.peak, day0: a.day0, floor: floorOf(a), status: a.status, why: a.why, resets: a.resets, trades: a.trades,
    pos: Object.entries(a.pos).filter(([, p]) => p.q).map(([sym, p]) => ({ sym, q: p.q, avg: p.avg })),
    ord: a.ord.map(({ id, sym, side, type, qty, price, oco, reduce, tag, tp, sl }) => ({ id, sym, side, type, qty, price, oco, reduce, tag, tp, sl })),
    fills: all('SELECT sym, side, qty, price, pnl, comm, t FROM fills WHERE entry_id = ? ORDER BY id DESC LIMIT 60', a.id),
  };
}
