// Data feeds for the Flow page. Each feed turns its source into the same callbacks:
//   onReset(tick)  onCol(t, bestBid, bestAsk, lo, sizes, trades, live, exact)  onState(text)
// Trades are [level, size, side, time?, exact price?]. `exact` is the ungrouped { bid, ask }.
export const CRYPTO = { BTC: 'BTC-USD', ETH: 'ETH-USD', SOL: 'SOL-USD' };
const COINBASE = 'wss://ws-feed.exchange.coinbase.com';
const N = 250; // levels kept on each side

// A socket that reconnects with growing pauses until stopped.
function keepOpen(url, { open, message, state }) {
  let ws, wait = 500, stopped = false, timer;
  const go = () => {
    ws = new WebSocket(url);
    ws.onopen = () => { open(ws); };
    ws.onmessage = (e) => { wait = 500; let m; try { m = JSON.parse(e.data); } catch { return; } message(m, ws); };
    ws.onclose = () => { if (stopped) return; state('Reconnecting…'); timer = setTimeout(go, wait); wait = Math.min(wait * 2, 15000); };
  };
  go();
  return {
    send: (o) => { if (ws.readyState === 1) ws.send(JSON.stringify(o)); },
    restart: () => ws.close(),
    stop: () => { stopped = true; clearTimeout(timer); ws.close(); },
  };
}

// ---- Blackline server: simulated markets, quotes for all of them, and the account ----
export function simFeed({ onQuotes, onAccount, onState, onReset, onCol }) {
  let market = null, comp = null;
  const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
  const sock = keepOpen(url, {
    state: (s) => market && onState(s),
    open: (ws) => { if (market) ws.send(JSON.stringify({ flow: market })); if (comp) ws.send(JSON.stringify({ comp })); },
    message: (m) => {
      if (m.k === 't') onQuotes(m);
      else if (m.k === 'acct') onAccount(m.acct);
      else if (m.k === 'fs' && m.m === market) {
        onReset(m.tick);
        let k = 0;
        for (const [t, b, lo, s] of m.cols) {
          const tr = [];
          while (k < m.trades.length && m.trades[k][0] <= t) { const [at, i, q, side] = m.trades[k++]; tr.push([i, q, side, at]); }
          onCol(t, b, b + 1, lo, s, tr, false);
        }
        onState('');
      } else if (m.k === 'f' && m.m === market) onCol(m.t, m.b, m.b + 1, m.lo, m.s, m.tr, true);
    },
  });
  return {
    show: (m) => { market = m; sock.send({ flow: m }); },
    account: (id) => { comp = id; sock.send({ comp: id }); },
  };
}

// ---- Coinbase Exchange: real public market data -----------------------------------------
// Groups cent-by-cent prices into levels about 0.002% wide, on a 1-2-5 scale.
export function levelSize(price, min = 0.01) {
  const want = price * 2e-5, p = 10 ** Math.floor(Math.log10(want));
  const step = [1, 2, 5, 10].map((k) => k * p).find((x) => x >= want * 0.999);
  return Math.max(min, +step.toPrecision(1));
}

export class CoinbaseBook {
  constructor() { this.bid = new Map(); this.ask = new Map(); this.tick = 0; this.pending = []; this.ready = false; }
  // Bids round down and asks round up, so grouped sides never overlap.
  low(p) { return Math.floor(p / this.tick + 1e-6); }
  high(p) { return Math.ceil(p / this.tick - 1e-6); }
  handle(m) {
    if (m.type === 'snapshot') {
      this.bid = new Map(m.bids.map(([p, q]) => [+p, +q])); this.ask = new Map(m.asks.map(([p, q]) => [+p, +q]));
      if (!this.tick) this.tick = levelSize(+m.bids[0][0]);
      this.ready = true;
      return 'reset';
    }
    if (m.type === 'l2update') {
      for (const [side, p, q] of m.changes) {
        const b = side === 'buy' ? this.bid : this.ask;
        if (+q) b.set(+p, +q); else b.delete(+p);
      }
    } else if (m.type === 'match' && this.tick) {
      // Coinbase reports the resting order's side, so a "sell" match is a buyer lifting the ask.
      const up = m.side === 'sell';
      this.pending.push([up ? this.high(+m.price) : this.low(+m.price), +m.size, up ? 1 : -1, undefined, +m.price]);
    }
    return null;
  }
  // The grouped book now, plus the trades since the last call.
  column() {
    if (!this.ready) return null;
    let bb = -Infinity, ba = Infinity;
    for (const p of this.bid.keys()) if (p > bb) bb = p;
    for (const p of this.ask.keys()) if (p < ba) ba = p;
    if (!isFinite(bb) || !isFinite(ba)) return null;
    const b = this.low(bb), a = this.high(ba), lo = b - N, s = new Float32Array(a - b + 2 * N + 1);
    if (bb >= ba || a - b > 2000) return { crossed: true };
    for (const [p, q] of this.bid) { const k = this.low(p) - lo; if (k >= 0) s[k] += q; }
    for (const [p, q] of this.ask) { const k = this.high(p) - lo; if (k < s.length) s[k] += q; }
    const trades = this.pending; this.pending = [];
    return { b, a, lo, s, trades, exact: { bid: bb, ask: ba } };
  }
}

export function coinbaseFeed(product, { onReset, onCol, onState }) {
  let book = new CoinbaseBook(), heard = 0, bad = 0, first = true;
  onState('Connecting to Coinbase…');
  const sock = keepOpen(COINBASE, {
    state: onState,
    open: (ws) => {
      const tick = book.tick;
      book = new CoinbaseBook(); book.tick = tick; heard = Date.now();
      ws.send(JSON.stringify({ type: 'subscribe', product_ids: [product], channels: ['level2_batch', 'matches', 'heartbeat'] }));
    },
    message: (m) => {
      heard = Date.now();
      if (m.type === 'error') onState(`Coinbase: ${m.message || 'subscription refused'}`);
      else if (book.handle(m) === 'reset') { if (first) onReset(book.tick); first = false; onState(''); }
    },
  });
  const timer = setInterval(() => {
    if (Date.now() - heard > 8000) { if (heard) { heard = 0; onState('No data from Coinbase. Reconnecting…'); sock.restart(); } return; }
    let c;
    try { c = book.column(); } catch { c = { crossed: true }; }
    if (!c) return;
    if (c.crossed) { if (++bad > 12) { bad = 0; sock.restart(); } return; } // missed an update: start clean
    bad = 0;
    onCol(Date.now(), c.b, c.a, c.lo, c.s, c.trades, true, c.exact);
  }, 250);
  return { stop: () => { clearInterval(timer); sock.stop(); } };
}

export function coinbaseTickers(onTick, onState) {
  const back = Object.fromEntries(Object.entries(CRYPTO).map(([k, v]) => [v, k]));
  return keepOpen(COINBASE, {
    state: onState,
    open: (ws) => ws.send(JSON.stringify({ type: 'subscribe', product_ids: Object.values(CRYPTO), channels: ['ticker'] })),
    message: (m) => {
      if (m.type !== 'ticker' || !back[m.product_id]) return;
      onState('');
      onTick(back[m.product_id], { last: +m.price, ref: +m.open_24h, high: +m.high_24h, low: +m.low_24h, vol: +m.volume_24h });
    },
  });
}
