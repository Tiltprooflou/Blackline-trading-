// Draws the order-flow chart on one canvas: heatmap or footprint, price axis,
// resting depth, volume profile, delta and cumulative delta.
import { lowerBound, quantile, sizeAt, footprint } from './core.js';

export const C = { bg: '#07090d', grid: '#1a1e26', ink: '#eceef2', mute: '#98a0ad', buy: '#19a7a0', sell: '#f0653f', vwap: '#e8c468', you: '#aab8ff' };
const FONT = '11px Inter, system-ui, sans-serif';
const AX = 66, PANE = 54, TAX = 20;
const LABEL = { 'Large print': 'L', Sweep: 'S', Iceberg: 'I', Absorption: 'A', 'Pulled order': 'P' };

// One-hue scale: more resting size is brighter blue.
const LUT = (() => {
  const stops = [[0, 7, 9, 13], [0.18, 11, 26, 48], [0.45, 24, 79, 149], [0.72, 57, 135, 229], [0.9, 134, 182, 239], [1, 226, 239, 255]];
  const out = new Uint32Array(256);
  for (let k = 0; k < 256; k++) {
    const x = k / 255, j = Math.max(1, stops.findIndex((s) => s[0] >= x)), a = stops[j - 1], b = stops[j], f = (x - a[0]) / (b[0] - a[0]);
    const [r, g, bl] = [1, 2, 3].map((n) => Math.round(a[n] + (b[n] - a[n]) * f));
    out[k] = (255 << 24) | (bl << 16) | (g << 8) | r;
  }
  return out;
})();

const BARS = [5, 10, 15, 30, 60, 120, 300, 600].map((s) => s * 1000);
export const short = (q) => (q >= 1e6 ? (q / 1e6).toFixed(1) + 'M' : q >= 1e4 ? (q / 1e3).toFixed(0) + 'k' : q >= 100 ? q.toFixed(0) : q >= 10 ? (+q.toFixed(1)).toString() : (+q.toFixed(2)).toString());

export class Chart {
  constructor(canvas) {
    this.cv = canvas; this.g = canvas.getContext('2d'); this.off = document.createElement('canvas');
    this.span = 120000; this.levels = 60; this.center = null; this.end = null; this.follow = true;
    this.mode = 'heat'; this.contrast = 0.5; this.minBubble = 0.2; this.hover = null;
    this.orders = []; this.pos = null;
  }
  setStore(st) { this.st = st; this.center = null; this.end = null; this.follow = true; }
  now() { return this.st?.last?.t ?? Date.now(); }
  t1() { return this.end ?? this.now(); }

  resize() {
    const r = this.cv.getBoundingClientRect(), d = window.devicePixelRatio || 1;
    this.W = r.width; this.H = r.height;
    const w = Math.round(r.width * d), h = Math.round(r.height * d);
    if (this.cv.width !== w || this.cv.height !== h) { this.cv.width = w; this.cv.height = h; }
    this.g.setTransform(d, 0, 0, d, 0, 0);
    const narrow = this.W < 640;
    this.dw = narrow ? 58 : 104; this.vw = narrow ? 0 : 84;
    this.pw = Math.max(80, this.W - AX - this.dw - this.vw); this.ph = Math.max(80, this.H - TAX - PANE * 2);
    this.rowH = this.ph / this.levels;
    this.mr = 6; // gap right of "now"; a footprint needs room for the whole current bar
    if (this.mode === 'foot') {
      const w = (b) => (b / (this.span + b)) * this.pw;
      this.barMs = BARS.find((b) => w(b) >= 92) || BARS[BARS.length - 1];
      this.mr = w(this.barMs);
    }
  }
  y(i) { return (this.center + this.levels / 2 - i) * this.rowH; } // top edge of level i
  x(t) { return this.pw - this.mr - ((this.t1() - t) / this.span) * (this.pw - this.mr); }
  levelAt(y) { return Math.ceil(this.center + this.levels / 2 - y / this.rowH); }
  timeAt(x) { return this.t1() - ((this.pw - this.mr - x) / (this.pw - this.mr)) * this.span; }
  fmt(i) { return (i * this.st.tick).toLocaleString('en-US', { minimumFractionDigits: this.dp, maximumFractionDigits: this.dp }); }
  setLevels(n) { this.levels = Math.max(12, Math.min(360, n)); }

  draw() {
    const g = this.g, st = this.st;
    this.resize();
    if (!this.W) return;
    g.fillStyle = C.bg; g.fillRect(0, 0, this.W, this.H);
    g.font = FONT; g.textBaseline = 'middle';
    if (!st?.last) return;
    this.dp = Math.max(0, Math.min(8, st.tick >= 1 ? 0 : st.tick === 0.25 ? 2 : Math.ceil(-Math.log10(st.tick) - 1e-9)));
    const t1 = this.t1(), t0 = t1 - this.span, col = st.colAt(t1) || st.cols[0], mid = (col.bb + col.ba) / 2;
    if (this.center === null) this.center = mid;
    if (this.follow) {
      const off = mid - this.center, lim = this.levels * 0.2;
      if (Math.abs(off) > this.levels * 0.45) this.center = mid;
      else if (Math.abs(off) > lim) this.center += (off - Math.sign(off) * lim) * 0.35;
    }
    this.col = col;
    const c0 = Math.max(0, lowerBound(st.cols, t0) - 1), c1 = lowerBound(st.cols, t1 + 1);
    this.vis = st.tradesIn(t0, t1 + 1);

    g.save(); g.beginPath(); g.rect(0, 0, this.pw, this.ph); g.clip();
    if (this.mode === 'heat') { this.heat(c0, c1); this.touch(c0, c1); this.bubbles(); } else this.foot();
    this.marks(t0, t1);
    g.restore();
    this.axis(col); this.depth(col); this.profile(); this.panes(c0, c1); this.times(t0, t1); this.cross();
  }

  heat(c0, c1) {
    const st = this.st, w = Math.max(1, Math.floor(this.pw)), top = this.center + this.levels / 2;
    const hi = Math.floor(top) + 1, h = Math.ceil(this.levels) + 2;
    if (c1 <= c0) return;
    const sample = [], stride = Math.max(1, Math.floor((c1 - c0) / 40));
    for (let k = c1 - 1; k >= c0; k -= stride) for (let r = 0; r < h; r += 2) { const q = sizeAt(st.cols[k], hi - r); if (q) sample.push(q); }
    const ref = quantile(sample, 0.995 - this.contrast * 0.06) || 1, pow = 1.7 - this.contrast * 1.1;
    this.ref = ref;
    if (this.off.width !== w || this.off.height !== h) { this.off.width = w; this.off.height = h; }
    const o = this.off.getContext('2d'), img = o.createImageData(w, h), px = new Uint32Array(img.data.buffer);
    let k = c1 - 1;
    for (let x = w - 1; x >= 0; x--) {
      const t = this.timeAt(x);
      if (t > this.t1()) continue;
      while (k > 0 && st.cols[k].t > t) k--;
      const c = st.cols[k];
      if (c.t > t || t - c.t > 2500) continue; // a gap in the data stays empty
      for (let r = 0; r < h; r++) {
        const q = sizeAt(c, hi - r);
        if (q) px[r * w + x] = LUT[Math.min(255, (Math.min(1, q / ref) ** pow * 255) | 0)];
      }
    }
    o.putImageData(img, 0, 0);
    this.g.imageSmoothingEnabled = false;
    this.g.drawImage(this.off, 0, this.y(hi), w, h * this.rowH);
  }

  touch(c0, c1) { // best bid, best ask and VWAP
    const g = this.g, st = this.st, lines = [[C.buy, (c) => this.y(c.bb) + this.rowH, 1.5], [C.sell, (c) => this.y(c.ba), 1.5], [C.vwap, (c) => (c.vwap === null ? null : this.y(c.vwap) + this.rowH / 2), 1.25]];
    for (const [color, f, w] of lines) {
      g.beginPath(); let py = null, pt = 0;
      for (let k = c0; k < c1; k++) {
        const c = st.cols[k], y = f(c), x = this.x(c.t);
        if (y === null) continue;
        if (py === null || c.t - pt > 2500) g.moveTo(x, y); else { g.lineTo(x, py); g.lineTo(x, y); }
        py = y; pt = c.t;
      }
      g.strokeStyle = color; g.lineWidth = w; g.setLineDash(color === C.vwap ? [5, 4] : []); g.stroke();
    }
    g.setLineDash([]);
  }

  binMs() { return Math.max(250, (this.span / (this.pw - this.mr)) * 13); }

  bubbles() {
    const g = this.g, ms = this.binMs(), step = Math.max(1, Math.ceil(9 / this.rowH)), bins = new Map();
    for (const x of this.vis) {
      const b = Math.floor(x.t / ms), r = Math.floor(x.i / step), key = b * 1e8 + r;
      let v = bins.get(key);
      if (!v) bins.set(key, (v = { t: (b + 0.5) * ms, i: r * step + (step - 1) / 2, buy: 0, sell: 0 }));
      if (x.side > 0) v.buy += x.q; else v.sell += x.q;
    }
    const all = [...bins.values()], max = quantile(all.map((v) => v.buy + v.sell), 0.99) || 1;
    this.bins = [];
    for (const v of all) {
      const q = v.buy + v.sell, f = Math.sqrt(q / max);
      if (f < this.minBubble) continue;
      const r = Math.min(20, 2 + f * 12), x = Math.min(this.x(v.t), this.pw - this.mr), y = this.y(v.i) + this.rowH / 2;
      if (y < -r || y > this.ph + r) continue;
      g.beginPath(); g.arc(x, y, r + 1.25, 0, 7); g.fillStyle = C.bg; g.fill();
      const part = (v.buy / q) * Math.PI * 2, from = -Math.PI / 2;
      for (const [color, a, b] of [[C.buy, from, from + part], [C.sell, from + part, from + Math.PI * 2]]) {
        if (b - a < 0.01) continue;
        g.beginPath(); if (b - a < 6.28) g.moveTo(x, y); g.arc(x, y, r, a, b); g.fillStyle = color; g.fill();
      }
      this.bins.push({ x, y, r, ...v });
    }
  }

  foot() {
    const g = this.g, ms = this.barMs, w = (ms / this.span) * (this.pw - this.mr);
    const step = Math.max(1, Math.ceil(14 / this.rowH)), rh = step * this.rowH, first = Math.floor(this.timeAt(0) / ms) * ms;
    const bars = footprint(this.st.tradesIn(first, this.t1() + 1), ms, step);
    g.strokeStyle = C.grid; g.lineWidth = 1;
    for (const b of bars) {
      const x = this.x(b.t), cw = w - 8;
      let max = 0; for (const r of b.rows.values()) max = Math.max(max, r.buy, r.sell);
      g.strokeStyle = b.c >= b.o ? C.buy : C.sell; g.lineWidth = 3;
      g.beginPath(); g.moveTo(x + 2, this.y(Math.max(b.o, b.c))); g.lineTo(x + 2, this.y(Math.min(b.o, b.c)) + this.rowH); g.stroke();
      g.lineWidth = 1; g.beginPath(); g.moveTo(x + 2, this.y(b.h)); g.lineTo(x + 2, this.y(b.l) + this.rowH); g.stroke();
      const m = x + 6 + (cw - 4) / 2, half = (cw - 4) / 2;
      for (const [k, r] of b.rows) {
        const y = this.y(k * step + step - 1);
        if (y > this.ph || y < -rh) continue;
        g.globalAlpha = 0.1 + 0.6 * (r.sell / max); g.fillStyle = C.sell; g.fillRect(m - half, y + 1, half - 1, rh - 2);
        g.globalAlpha = 0.1 + 0.6 * (r.buy / max); g.fillStyle = C.buy; g.fillRect(m + 1, y + 1, half - 1, rh - 2);
        g.globalAlpha = 1;
        if (k === b.poc) { g.strokeStyle = C.vwap; g.lineWidth = 1; g.strokeRect(m - half + 0.5, y + 1.5, half * 2 - 1, rh - 3); }
        for (const [v, imb, tx, al, mark] of [[r.sell, r.sellImb, m - 5, 'right', '◂ '], [r.buy, r.buyImb, m + 5, 'left', ' ▸']]) {
          g.fillStyle = C.ink; g.textAlign = al; g.font = imb ? '700 ' + FONT : FONT;
          g.fillText(!imb ? short(v) : al === 'right' ? mark + short(v) : short(v) + mark, tx, y + rh / 2 + 0.5);
        }
      }
      g.font = FONT;
    }
  }

  marks(t0, t1) { // alerts, your orders and your position
    const g = this.g;
    this.flags = [];
    for (const e of this.st.events) {
      if (e.t < t0 || e.t > t1) continue;
      const x = Math.min(this.x(e.t), this.pw - 12), up = e.side > 0, y = up ? this.y(e.i) + this.rowH + 16 : this.y(e.i) - 16;
      if (y < -8 || y > this.ph + 8) continue;
      g.fillStyle = C.bg; g.strokeStyle = C.ink; g.lineWidth = 1.25;
      g.beginPath(); g.roundRect(x - 8, y - 8, 16, 16, 4); g.fill(); g.stroke();
      g.fillStyle = C.ink; g.textAlign = 'center'; g.font = '700 10px Inter, sans-serif'; g.fillText(LABEL[e.type], x, y + 0.5); g.font = FONT;
      this.flags.push({ x, y, e });
    }
    if (this.end !== null) return; // your live orders do not belong on a replay
    const line = (i, text, dash) => {
      const y = this.y(i) + this.rowH / 2;
      if (y < 0 || y > this.ph) return;
      g.strokeStyle = C.you; g.lineWidth = 1.25; g.setLineDash(dash); g.beginPath(); g.moveTo(0, y); g.lineTo(this.pw, y); g.stroke(); g.setLineDash([]);
      const w = g.measureText(text).width + 12;
      g.fillStyle = C.you; g.fillRect(6, y - 9, w, 18); g.fillStyle = '#0b0c0e'; g.textAlign = 'left'; g.fillText(text, 12, y + 0.5);
    };
    for (const o of this.orders) line(o.price / this.st.tick, `${o.side > 0 ? 'Buy' : 'Sell'} ${o.qty} ${o.sym} ${o.tag || (o.type === 'LMT' ? 'limit' : 'stop')}`, [4, 4]);
    for (const p of this.pos || []) line(p.avg / this.st.tick, `${p.q > 0 ? 'Long' : 'Short'} ${Math.abs(p.q)} ${p.sym}`, []);
  }

  axis(col) {
    const g = this.g, x = this.pw, want = (this.levels / this.ph) * 44 * this.st.tick, p = 10 ** Math.floor(Math.log10(want));
    const nice = [1, 2, 2.5, 5, 10].map((k) => k * p).find((v) => v >= want), step = Math.max(1, Math.round(nice / this.st.tick));
    g.fillStyle = C.bg; g.fillRect(x, 0, this.W - x, this.H);
    g.textAlign = 'left';
    const tr = this.vis[this.vis.length - 1], cur = tr ? tr.i : col.bb, cy = this.y(cur) + this.rowH / 2;
    for (let i = Math.ceil((this.center - this.levels / 2) / step) * step; i <= this.center + this.levels / 2; i += step) {
      const y = this.y(i) + this.rowH / 2;
      if (y < 7 || y > this.ph - 7 || Math.abs(y - cy) < 15) continue;
      g.fillStyle = C.grid; g.fillRect(x, y, 4, 1); g.fillStyle = C.mute; g.fillText(this.fmt(i), x + 7, y);
    }
    if (cy > 0 && cy < this.ph) {
      g.fillStyle = tr && tr.side < 0 ? C.sell : C.buy; g.fillRect(x, cy - 9, AX - 2, 18);
      g.fillStyle = '#07090d'; g.font = '700 ' + FONT; g.fillText(this.fmt(cur), x + 7, cy + 0.5); g.font = FONT;
    }
  }

  // Adds levels together when rows would be too thin to read.
  rows(minPx) { return Math.max(1, Math.ceil(minPx / this.rowH)); }

  depth(col) {
    const g = this.g, x0 = this.pw + AX, w = this.dw - 6, step = this.rows(13), rh = step * this.rowH, rows = [];
    const lo = Math.floor((this.center - this.levels / 2) / step), hi = Math.ceil((this.center + this.levels / 2) / step);
    let max = 1e-9;
    for (let k = lo; k <= hi; k++) {
      let b = 0, a = 0;
      for (let j = 0; j < step; j++) { const i = k * step + j, q = sizeAt(col, i); if (i <= col.bb) b += q; else if (i >= col.ba) a += q; }
      rows.push([k, b, a]); max = Math.max(max, a, b);
    }
    g.save(); g.beginPath(); g.rect(x0, 0, w + 6, this.ph); g.clip();
    for (const [k, b, a] of rows) {
      const y = this.y(k * step + step - 1);
      for (const [q, color] of b >= a ? [[b, C.buy]] : [[a, C.sell]]) {
        if (!q) continue;
        g.globalAlpha = 0.5; g.fillStyle = color; g.fillRect(x0, y + 1, Math.max(1, (q / max) * w), Math.max(1, rh - 2)); g.globalAlpha = 1;
        g.fillStyle = C.ink; g.textAlign = 'left'; g.fillText(short(q), x0 + 4, y + rh / 2 + 0.5);
      }
    }
    g.restore();
    g.fillStyle = C.mute; g.textAlign = 'left'; g.fillText('Depth', x0, this.ph + 12);
  }

  profile() {
    if (!this.vw) return;
    const g = this.g, x0 = this.pw + AX + this.dw, w = this.vw - 4, step = this.rows(4), rh = step * this.rowH, m = new Map();
    for (const x of this.vis) { const k = Math.floor(x.i / step); let v = m.get(k); if (!v) m.set(k, (v = [0, 0])); v[x.side > 0 ? 0 : 1] += x.q; }
    let max = 0, poc = null;
    for (const [k, v] of m) if (v[0] + v[1] > max) { max = v[0] + v[1]; poc = k; }
    for (const [k, [b, s]] of m) {
      const y = this.y(k * step + step - 1);
      if (y > this.ph || y < -rh) continue;
      const wb = (b / max) * w, ws = (s / max) * w, h = Math.max(1, Math.min(rh - 1, this.ph - y));
      g.fillStyle = C.buy; g.fillRect(x0, y, wb, h); g.fillStyle = C.sell; g.fillRect(x0 + wb + (b && s ? 1 : 0), y, ws, h);
      if (k === poc) { g.strokeStyle = C.vwap; g.strokeRect(x0 - 0.5, y - 0.5, wb + ws + 2, h + 1); }
    }
    g.fillStyle = C.mute; g.textAlign = 'left'; g.fillText('Volume', x0, this.ph + 12);
  }

  panes(c0, c1) {
    const g = this.g, st = this.st, ms = this.binMs(), top = this.ph, bins = new Map();
    for (const x of this.vis) { const b = Math.floor(x.t / ms); bins.set(b, (bins.get(b) || 0) + x.side * x.q); }
    let max = 1e-9; for (const v of bins.values()) max = Math.max(max, Math.abs(v));
    g.fillStyle = C.bg; g.fillRect(0, top, this.pw, this.H - top);
    g.fillStyle = C.grid; g.fillRect(0, top, this.W, 1); g.fillRect(0, top + PANE, this.pw + AX, 1); g.fillRect(0, top + PANE * 2, this.pw + AX, 1);
    const z = top + PANE / 2, half = PANE / 2 - 5, bw = Math.max(1, (ms / this.span) * (this.pw - this.mr) - 2);
    g.fillRect(0, z, this.pw, 1);
    for (const [b, v] of bins) { const x = Math.max(0, this.x(b * ms) + 1), h = (Math.abs(v) / max) * half; g.fillStyle = v >= 0 ? C.buy : C.sell; g.fillRect(x, v >= 0 ? z - h : z + 1, Math.max(0, Math.min(bw, this.pw - this.mr - x)), h); }
    let lo = Infinity, hi = -Infinity;
    for (let k = c0; k < c1; k++) { lo = Math.min(lo, st.cols[k].cvd); hi = Math.max(hi, st.cols[k].cvd); }
    const cy = (v) => top + PANE * 2 - 6 - ((v - lo) / (hi - lo || 1)) * (PANE - 12);
    g.save(); g.beginPath(); g.rect(0, top + PANE, this.pw, PANE); g.clip();
    g.beginPath();
    for (let k = c0; k < c1; k++) { const x = this.x(st.cols[k].t), y = cy(st.cols[k].cvd); if (k === c0 || st.cols[k].t - st.cols[k - 1].t > 2500) g.moveTo(x, y); else g.lineTo(x, y); }
    g.strokeStyle = C.ink; g.lineWidth = 1.75; g.stroke(); g.restore();
    g.textAlign = 'left'; g.fillStyle = C.mute;
    g.fillText('Delta', 8, top + 11); g.fillText('Cumulative delta', 8, top + PANE + 11);
    g.fillText('±' + short(max), this.pw + 7, top + 11);
    const v = this.col.cvd; g.fillStyle = C.ink; g.fillText((v < 0 ? '−' : '+') + short(Math.abs(v)), this.pw + 7, Math.max(top + PANE + 9, Math.min(top + PANE * 2 - 8, cy(v))));
  }

  times(t0, t1) {
    const g = this.g, want = this.span / Math.max(2, this.pw / 110), step = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600].map((s) => s * 1000).find((s) => s >= want) || 600000;
    g.fillStyle = C.mute; g.textAlign = 'center';
    for (let t = Math.ceil(t0 / step) * step; t <= t1; t += step) { const x = this.x(t); if (x > 30 && x < this.pw - 26) g.fillText(new Date(t).toLocaleTimeString([], { hour12: false }), x, this.H - TAX / 2); }
  }

  cross() {
    const h = this.hover, g = this.g;
    if (!h || h.y > this.ph || h.x > this.pw) return;
    const i = this.levelAt(h.y), y = this.y(i) + this.rowH / 2;
    g.strokeStyle = '#ffffff66'; g.lineWidth = 1; g.beginPath(); g.moveTo(h.x, 0); g.lineTo(h.x, this.H - TAX); g.moveTo(0, y); g.lineTo(this.pw, y); g.stroke();
    g.fillStyle = C.ink; g.fillRect(this.pw, y - 9, AX - 2, 18); g.fillStyle = '#07090d'; g.textAlign = 'left'; g.fillText(this.fmt(i), this.pw + 7, y + 0.5);
  }

  // What is under the pointer, for the tooltip.
  probe() {
    const h = this.hover;
    if (!h || !this.st?.last || h.x > this.pw || h.y > this.ph) return null;
    const flag = this.flags?.find((f) => Math.abs(f.x - h.x) < 12 && Math.abs(f.y - h.y) < 12);
    const i = this.levelAt(h.y), t = this.timeAt(h.x), c = this.st.colAt(t);
    const live = c && t <= this.t1() && t - c.t < 2500;
    const b = this.mode === 'heat' ? this.bins?.filter((v) => Math.hypot(v.x - h.x, v.y - h.y) <= Math.max(10, v.r)).sort((p, q) => Math.hypot(p.x - h.x, p.y - h.y) - Math.hypot(q.x - h.x, q.y - h.y))[0] : null;
    return { i, t, flag: flag?.e || null, size: live ? sizeAt(c, i) : null, side: live ? (i <= c.bb ? 'bid' : i >= c.ba ? 'ask' : 'spread') : null, bubble: b || null };
  }
}
