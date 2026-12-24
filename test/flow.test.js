import test from 'node:test';
import assert from 'node:assert/strict';
import { createBook } from '../server/book.js';
import { Store, footprint, parseCommand, imbalance, sizeAt } from '../public/js/flow/core.js';
import { CoinbaseBook, levelSize } from '../public/js/flow/feeds.js';

const seeded = (s) => () => (s = (s * 16807) % 2147483647) / 2147483647;

test('simulated book: prints match the volume, the price path and the correct side', () => {
  const rnd = seeded(7), b = createBook('ES', 1000, rnd);
  let c = 1000;
  for (let n = 0; n < 5000; n++) {
    const next = c + Math.round((rnd() - 0.5) * 6), vol = 1 + Math.floor(rnd() * 40);
    const out = b.step(next, vol, n * 250);
    assert.equal(out.reduce((s, p) => s + p[1], 0), Math.max(vol, Math.abs(next - c), 1));
    for (const [i, q, side] of out) {
      assert.ok(q >= 1 && Number.isInteger(q));
      if (next === c) assert.equal(i, side > 0 ? c + 1 : c);
      else { assert.equal(side, Math.sign(next - c)); assert.ok(side > 0 ? i > c && i <= next : i <= c && i > next); }
    }
    const s = b.sizes();
    assert.equal(s.length, 182);
    assert.ok(s.every((q) => Number.isInteger(q) && q >= 1));
    c = next;
    assert.equal(b.last, c);
  }
  assert.ok(b.hist.length <= 302);
});

const flat = (q = 10) => new Float32Array(101).fill(q); // levels 50..150, bid 100 / ask 101
function warm(st, n = 400, q = 10) { for (let k = 0; k < n; k++) st.add(k * 250, 100, 101, 50, flat(q), [[101, 1 + (k % 3), 1], [100, 1 + (k % 3), -1]]); return n * 250; }

test('steady two-sided trading raises no alerts', () => {
  const st = new Store(1); warm(st, 1000, 200);
  assert.deepEqual(st.events, []);
  assert.equal(st.cvd, 0);
  assert.equal(st.last.vwap, 100.5);
  assert.equal(imbalance(st.last), 0.5);
});

test('detectors: sweep, large print, pulled order, iceberg, absorption', () => {
  let st = new Store(1), t = warm(st);
  let ev = st.add(t, 105, 106, 50, flat(), [[101, 9, 1], [102, 9, 1], [103, 9, 1], [104, 9, 1], [105, 9, 1]]);
  assert.ok(ev.some((e) => e.type === 'Sweep' && e.side === 1 && e.i === 105 && e.info.levels === 5));
  assert.ok(ev.some((e) => e.type === 'Large print'));

  st = new Store(1); t = warm(st);
  const wall = flat(); wall[95 - 50] = 100;
  st.add(t, 100, 101, 50, wall, []);
  ev = st.add(t + 250, 100, 101, 50, flat(), []);
  assert.deepEqual(ev.map((e) => [e.type, e.i, e.side]), [['Pulled order', 95, 1]]);

  // The same drop caused by trading is not a pulled order.
  st = new Store(1); t = warm(st);
  const touch = flat(); touch[50] = 100;
  st.add(t, 100, 101, 50, touch, []);
  ev = st.add(t + 250, 100, 101, 50, flat(), [[100, 90, -1]]);
  assert.ok(!ev.some((e) => e.type === 'Pulled order'));

  st = new Store(1); t = 0; ev = [];
  for (let k = 0; k < 8; k++) ev.push(...st.add((t += 250), 100, 101, 50, flat(), [[101, 6, 1]]));
  const ice = ev.find((e) => e.type === 'Iceberg');
  assert.ok(ice && ice.i === 101 && ice.side === -1 && ice.info.shown === 10);

  st = new Store(1); t = warm(st); ev = [];
  for (let k = 0; k < 20; k++) ev.push(...st.add((t += 250), 100, 101, 50, flat(), [[101, 3, 1]]));
  assert.ok(ev.some((e) => e.type === 'Absorption' && e.side === -1));
});

test('footprint adds up and marks point of control and imbalance', () => {
  const [b] = footprint([{ t: 1, i: 10, q: 2, side: -1 }, { t: 2, i: 11, q: 9, side: 1 }, { t: 3, i: 11, q: 1, side: -1 }], 1000, 1);
  assert.equal(b.delta, 6); assert.equal(b.vol, 12); assert.equal(b.poc, 11);
  assert.equal(b.rows.get(11).buyImb, true); assert.equal(b.rows.get(10).sellImb, false);
});

test('replay lookup returns the book as of a moment', () => {
  const st = new Store(1); warm(st, 10);
  assert.equal(st.colAt(-1), null);
  assert.equal(st.colAt(500).t, 500); assert.equal(st.colAt(600).t, 500);
  assert.equal(st.tradesIn(0, 500).length, 4);
});

test('Coinbase book: grouping, updates, trade side, missed updates', () => {
  assert.equal(levelSize(100000), 2); assert.equal(levelSize(3000), 0.1); assert.equal(levelSize(200), 0.01);
  const b = new CoinbaseBook();
  assert.equal(b.column(), null);
  assert.equal(b.handle({ type: 'snapshot', bids: [['99999.50', '1'], ['99998.10', '2'], ['99997.00', '4']], asks: [['99999.51', '3'], ['100002.00', '5']] }), 'reset');
  b.handle({ type: 'l2update', changes: [['buy', '99998.10', '0'], ['sell', '100002.00', '6']] });
  b.handle({ type: 'match', side: 'sell', price: '99999.51', size: '0.5' });
  b.handle({ type: 'match', side: 'buy', price: '99999.50', size: '0.2' });
  const c = b.column();
  assert.equal(c.b, 49999); assert.equal(c.a, 50000);
  assert.equal(c.s[c.b - c.lo], 1); assert.equal(c.s[c.a - c.lo], 3); assert.equal(c.s[50001 - c.lo], 6); assert.equal(c.s[49998 - c.lo], 4);
  assert.deepEqual(c.trades, [[50000, 0.5, 1, undefined, 99999.51], [49999, 0.2, -1, undefined, 99999.5]]);
  assert.deepEqual(c.exact, { bid: 99999.5, ask: 99999.51 });
  assert.deepEqual(b.column().trades, []);
  b.handle({ type: 'l2update', changes: [['buy', '100010.00', '1']] });
  assert.equal(b.column().crossed, true);
});

test('command line', () => {
  const M = ['ES', 'BTC'], p = (s) => parseCommand(s, M);
  assert.deepEqual(p('btc'), { fn: 'FLOW', sym: 'BTC' });
  assert.deepEqual(p('aapl'), { fn: 'DES', sym: 'AAPL' });
  assert.deepEqual(p('FA msft'), { fn: 'FA', sym: 'MSFT' });
  assert.deepEqual(p('mov fa'), { fn: 'FA', sym: 'MOV' });
  assert.deepEqual(p('news'), { fn: 'NEWS', sym: null });
  for (const bad of ['', 'aapl flow', 'fa', 'aapl zzz', '<b> des', 'a b c']) assert.ok(p(bad).err, bad);
  assert.equal(sizeAt({ lo: 5, s: [1] }, 4), 0);
});
