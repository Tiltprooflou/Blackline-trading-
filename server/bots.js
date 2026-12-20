// Practice bots: house accounts that trade through the same engine as people,
// so the leaderboards and leagues have competition from day one.
// They are labelled "bot" everywhere. Turn them off with BOTS=off.
import { all, get, insert } from './db.js';
import { CB } from './contracts.js';
import * as engine from './engine.js';
import * as comps from './comps.js';
import { rnd } from './market.js';

export const enabled = process.env.BOTS !== 'off';

const NAMES = [
  'tapereader', 'kestrel_fx', 'ghostbid', 'deltaneutral', 'LunaScalps', 'vwap_vic', 'ironcondor9', 'orderflow_oz',
  'quietfills', 'prop_hunter', 'tickmonk', 'gamma_gale', 'redline_rx', 'sixteenth', 'thetaburn', 'onebarlate',
  'fadethegap', 'pivotpaul', 'mae_mfe', 'spreadsheet_sam', 'slowhands', 'bidwhacker', 'nightsession', 'curvefit',
];
// 14 bots start in Bronze (where new members land), 6 in Silver, 4 in Gold.
const divisionFor = (i) => (i < 14 ? 0 : i < 20 ? 1 : 2);

const style = new Map(); // user id -> trading temperament
function temperament(id) {
  if (!style.has(id)) {
    const r = (id * 2654435761) % 1000 / 1000;
    style.set(id, { rate: 0.02 + r * 0.05, size: 1 + Math.floor(r * 6), full: r > 0.8, tp: 10 + Math.floor(r * 40), sl: 8 + Math.floor((1 - r) * 24) });
  }
  return style.get(id);
}

export function ensureBots() {
  if (!enabled || get('SELECT id FROM users WHERE is_bot = 1 LIMIT 1')) return;
  NAMES.forEach((n, i) => {
    const id = insert('INSERT INTO users (handle, is_bot, division, created_at) VALUES (?,?,?,?)', n, 1, divisionFor(i), Date.now());
    for (const c of all("SELECT id, kind FROM competitions WHERE status != 'final'"))
      if (c.kind === 'weekly' || i % 3 !== 0) comps.enter(c.id, id);
  });
}

export function act() {
  if (!enabled) return;
  for (const a of engine.liveAccs()) {
    if (!a.isBot || a.status !== 'active') continue;
    const t = temperament(a.userId);
    if (rnd() > t.rate) continue;
    const open = Object.keys(a.pos).filter((s) => a.pos[s].q);
    if (open.length && rnd() < 0.35) { engine.flatten(a, open[Math.floor(rnd() * open.length)]); continue; }
    if (open.length >= 2) continue;
    const prods = a.comp.products.filter((s) => t.full || s.startsWith('M'));
    const sym = (prods.length ? prods : a.comp.products)[Math.floor(rnd() * (prods.length || a.comp.products.length))];
    const c = CB[sym];
    const qty = Math.min(c.max, c.max <= 5 ? Math.max(1, Math.ceil(t.size / 3)) : t.size);
    engine.placeOrder(a, { sym, side: rnd() < 0.5 ? 1 : -1, type: 'MKT', qty, tp: t.tp, sl: t.sl });
  }
}
