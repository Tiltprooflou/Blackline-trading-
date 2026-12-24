// Simulated order book and time-and-sales for the synthetic markets.
//
// The price engine (market.js) moves first and this module fills in the depth and
// prints around that move. Depth therefore never influences or predicts the next
// price, so nobody can gain an edge in a competition by reading it.
//
// Levels are integer tick indexes (price / tick). `last` is the best bid and
// `last + 1` the best ask, the same convention engine.js uses for fills.
export const DEPTH = { ES: 90, NQ: 200, CL: 90, GC: 120 };
const SCALE = { ES: 60, NQ: 16, CL: 30, GC: 24 };
const HIST_MS = 5 * 60000;

export function createBook(m, last, rnd) {
  const N = DEPTH[m] || 90, scale = SCALE[m] || 30;
  const lv = new Map(); // tick index -> { q: shown size, f: how busy the level is, wall, pull, ice }
  let c = last, lean = 0, n = 0;
  const hist = [], trades = [];

  const level = (i) => {
    let l = lv.get(i);
    if (!l) {
      l = { q: 0, f: (0.35 + rnd() * 1.1) * (i % 20 === 0 ? 2.1 : i % 10 === 0 ? 1.5 : 1), wall: 0, pull: false, ice: 0 };
      l.q = Math.round(target(l, i));
      lv.set(i, l);
    }
    return l;
  };
  const dist = (i) => (i <= c ? c - i : i - c - 1);
  function target(l, i) {
    return Math.max(1, scale * l.f * (0.3 + 0.7 * Math.min(1, dist(i) / 12)) * (l.wall ? 6 : 1));
  }

  function print(out, i, q, side) {
    const l = level(i);
    out.push([i, q, side]);
    if (l.ice > 0) { l.ice -= q; l.q = Math.max(1, Math.round(target(l, i))); } // hidden size reloads the level
    else l.q = Math.max(1, l.q - q);
  }

  // Moves the book from its current price to `next` and returns this step's prints.
  // The sizes of the prints add up to `vol` (at least one contract per level crossed).
  function step(next, vol, t) {
    const out = [], d = next - c, side = Math.sign(d);
    lean = lean * 0.97 + (rnd() - 0.5) * 0.12;
    let left = Math.max(Math.round(vol), Math.abs(d), 1);
    if (d) {
      const from = d > 0 ? c + 1 : c, k = Math.abs(d);
      for (let j = 0; j < k; j++) {
        const spare = left - (k - j - 1);
        const q = j === k - 1 ? spare : Math.max(1, Math.min(spare, Math.round((left / (k - j)) * (0.4 + rnd() * 1.2))));
        print(out, from + side * j, q, side);
        left -= q;
      }
      c = next;
      // Levels the price went through start again on the other side of the book.
      for (let j = 0; j < k; j++) { const i = from + side * j, l = level(i); l.wall = 0; l.ice = 0; l.q = Math.max(1, Math.round(target(l, i) * 0.4)); }
    } else {
      while (left > 0) {
        const s = rnd() < 0.5 + lean ? 1 : -1, q = Math.max(1, Math.min(left, Math.ceil(left * rnd())));
        print(out, s > 0 ? c + 1 : c, q, s);
        left -= q;
      }
    }

    if (rnd() < 0.02) { // a large resting order appears; some are pulled when price gets close
      const l = level(rnd() < 0.5 ? c - 4 - Math.floor(rnd() * 40) : c + 5 + Math.floor(rnd() * 40));
      l.wall = t + 15000 + rnd() * 150000; l.pull = rnd() < 0.45;
    }
    if (rnd() < 0.006) level(rnd() < 0.5 ? c - Math.floor(rnd() * 3) : c + 1 + Math.floor(rnd() * 3)).ice = scale * (4 + rnd() * 8);

    for (let i = c - N; i <= c + 1 + N; i++) {
      const l = level(i);
      if (l.wall && (t > l.wall || (l.pull && dist(i) < 3))) { l.wall = 0; l.q = Math.round(target(l, i)); }
      else if (rnd() < 0.3) l.q = Math.max(1, Math.round(l.q + (target(l, i) - l.q) * 0.35 + (rnd() - 0.5) * scale * 0.18));
      if (rnd() < 0.0015) l.f = 0.35 + rnd() * 1.1;
    }
    if (n % 200 === 0) for (const i of lv.keys()) if (Math.abs(i - c) > N * 3) lv.delete(i);

    for (const [i, q, s] of out) trades.push([t, i, q, s]);
    if (n++ % 4 === 0) {
      hist.push([t, c, c - N, sizes()]);
      while (hist.length && hist[0][0] < t - HIST_MS) hist.shift();
      let k = 0;
      while (k < trades.length && trades[k][0] < t - HIST_MS) k++;
      if (k) trades.splice(0, k);
    }
    return out;
  }

  function sizes() {
    const s = [];
    for (let i = c - N; i <= c + 1 + N; i++) s.push(level(i).q);
    return s;
  }
  return { step, sizes, get last() { return c; }, get lo() { return c - N; }, hist, trades };
}
