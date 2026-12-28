// The founder's own strategies. Here, and only here, is decided whether there is a setup. The rules come
// from the founder's 2027 Trading Rulebook, iFVG playbook and Strategy Lab, and test/playbook.test.js
// checks that this file takes the same trades as the lab. The specialists argue about a setup; they
// cannot create one. Money is not mentioned: sizing lives in risk.js.
import { DESKS, px } from './instruments.js';
import { hm } from './util.js';

const within = (m, a, b) => m >= a && m < b;
export const costR = (desk, risk) => { const D = DESKS[desk]; return (((2 * D.comm) / D.tv + 2) * D.tick) / risk; };
function averageRange(bars) { const a = new Float64Array(bars.length); bars.forEach((b, i) => { const tr = i ? Math.max(b.h, bars[i - 1].c) - Math.min(b.l, bars[i - 1].c) : b.h - b.l; a[i] = i ? a[i - 1] + (tr - a[i - 1]) / Math.min(i + 1, 14) : tr; }); return a; }

/* ---- ORB Odds ------------------------------------------------------------------------------------
   Minutes are New York time at the bar's open. `open` to `range` builds the opening range. */
const NY = { open: 570, range: 585, burst: 630, reclaim: 720, retest: 750, last: 945, dead: 660, flat: 955, close: 960 };
// The rulebook allows two Asia setups: the first 15 minutes after 7:50, or a sweep made after 7:50. This
// draft gives them the ORB Odds entries, with the same distances from the open and flat by 11 pm.
const ASIA = { open: 1190, range: 1205, burst: 1250, reclaim: 1340, retest: 9999, last: 1370, dead: 1280, flat: 1375, close: 1380 };
const ORB_MODELS = ['Break of the range high', 'Retest of the range high', 'Sweep of the low, then break up', 'Sweep of the high, then break down', 'Retest of the range low', 'Break of the range low'];

function orb(bars, desk, W) {
  const tick = DESKS[desk].tick, buf = 4 * tick, atr = averageRange(bars), signals = [], days = [];
  let all = 0, allUp = 0; const bn = [0, 0, 0, 0], bUp = [0, 0, 0, 0], vN = [0, 0], vWon = [0, 0], widths = [], vols = [], rate = (a, k) => (a + 1) / (k + 2);
  let hi = null, lo = null, H = 0, L = 0, M = 0, R = 0, ready = false, bucket = 0, pUp = 0.5, first = 0, hitH = false, hitL = false, overH = false, overL = false, lostH = false, lostL = false, top = 0, low = 0, swL = false, swH = false, swLo = null, swHi = null, under = 0, above = 0, accL = false, accH = false, recL = false, recH = false, vUp = false, vDn = false, mids = 0, off = false, taken = 0, done = [], tr = null, num = 0, den = 0, vw = null, was = null, day = null, today = null;
  const gap = (i, d) => { if (i < 2) return false; const b = bars[i], x = bars[i - 1], y = bars[i - 2], A = atr[i]; return d > 0 ? b.l > y.h && b.l - y.h >= A * 0.25 && x.c > x.o : b.h < y.l && y.l - b.h >= A * 0.25 && x.c < x.o; };
  const stopDay = (i, why) => { if (!off) { off = true; today.off = { i, why }; } };
  const finish = (i, x, why) => { const e = ((x - tr.entry) * tr.side) / tr.risk; tr.exit = { i, price: x, why, half: tr.half }; tr.r = tr.half ? 1 + 0.5 * e : e; tr = null; };
  for (let i = 1; i < bars.length; i++) {
    const b = bars[i], p = bars[i - 1], { o, h, l, c, v, min: m } = b, fresh = b.d !== day; if (fresh) { day = b.d; num = den = 0; }
    was = vw; num += ((h + l + c) / 3) * v; den += v; vw = den > 0 ? num / den : c; vols.push(v); if (vols.length > 20) vols.shift(); const av = vols.length === 20 ? vols.reduce((x, y) => x + y, 0) / 20 : Infinity;
    if (i < 2) continue;
    const inR = within(m, W.open, W.range), wasR = within(p.min, W.open, W.range) && !fresh, live0 = within(m, W.open, W.close);
    if (inR && !wasR) {
      if (ready) { if (first) { all++; bn[bucket]++; if (first === 1) { allUp++; bUp[bucket]++; } } if (recL) { vN[0]++; if (vUp) vWon[0]++; } if (recH) { vN[1]++; if (vDn) vWon[1]++; } }
      ready = false; hi = h; lo = l; first = 0; hitH = hitL = overH = overL = lostH = lostL = swL = swH = accL = accH = recL = recH = vUp = vDn = off = false; swLo = swHi = null; under = above = mids = taken = 0; done = [];
    } else if (inR) { hi = hi === null ? h : Math.max(hi, h); lo = lo === null ? l : Math.min(lo, l); }
    if (!inR && wasR && hi !== null) {
      H = hi; L = lo; M = (H + L) / 2; R = H - L; ready = true; bucket = (p.c >= M ? 2 : 0) + (p.c >= was ? 1 : 0); pUp = (bUp[bucket] + (10 * (allUp + 1)) / (all + 2)) / (bn[bucket] + 10);
      today = { d: b.d, i: i - 1, hi: H, lo: L, pUp, seen: all, off: null }; days.push(today); const w = widths.length ? widths.reduce((x, y) => x + y, 0) / widths.length : null; if (w && R > w * 2) stopDay(i - 1, 'the opening range is more than twice its usual size'); widths.push(R); if (widths.length > 20) widths.shift(); hi = lo = null;
    }
    const live = ready && live0, tol = R * 0.1;
    if (live) {
      const up = h > H, dn = l < L; if (!first) first = up && dn ? (c >= o ? -1 : 1) : up ? 1 : dn ? -1 : 0;
      const early = within(m, W.range, W.burst); if (!swL && !hitH && early && dn) swL = true;
      if (swL && !accL) { swLo = swLo === null ? l : Math.min(swLo, l); if (c < L) { if (++under > 3) accL = true; } else if (c > L && !recL && !hitH) recL = true; }
      if (!swH && !hitL && early && up) swH = true;
      if (swH && !accH) { swHi = swHi === null ? h : Math.max(swHi, h); if (c > H) { if (++above > 3) accH = true; } else if (c < H && !recH && !hitL) recH = true; }
      if (up && recL) vUp = true; if (dn && recH) vDn = true; if (up) hitH = true; if (dn) hitL = true;
      if (c > H && (!overH || lostH)) { overH = true; lostH = false; top = h; } else if (overH && !lostH) { top = Math.max(top, h); if (c < H - tol) lostH = true; }
      if (c < L && (!overL || lostL)) { overL = true; lostL = false; low = l; } else if (overL && !lostL) { low = Math.min(low, l); if (c > L + tol) lostL = true; }
      if (!overH && !overL && c > M !== p.c > M) mids++;
      if (mids >= 4) stopDay(i, 'price crossed the middle of the range four times without leaving it');
      if (within(p.min, W.range, W.dead) && !within(m, W.range, W.dead) && !overH && !overL) stopDay(i, `no close outside the range by ${hm(W.dead)}`);
    }
    if (tr && i > tr.i) {
      const d = tr.side; let x = null, why = '';
      if (d > 0 ? l <= tr.guard : h >= tr.guard) { x = d > 0 ? Math.min(o, tr.guard) : Math.max(o, tr.guard); why = tr.half ? 'breakeven' : 'stop'; } else {
        if (!tr.half && (d > 0 ? h >= tr.t1 : l <= tr.t1)) { tr.half = true; tr.guard = d > 0 ? Math.max(tr.guard, tr.entry) : Math.min(tr.guard, tr.entry); }
        if (tr.half && (d > 0 ? h >= tr.t2 : l <= tr.t2)) { x = tr.t2; why = 'second target'; }
      }
      if (x === null) {
        const run = ((c - tr.entry) * d) / tr.risk;
        if (tr.gB !== null && (d > 0 ? c < tr.gB : c > tr.gT)) { x = c; why = 'its fair value gap failed'; } else if (gap(i, -d) && run >= 1) { x = c; why = 'opposing fair value gap'; } else if (!within(m, W.open, W.flat)) { x = c; why = 'end of session'; } else if (gap(i, d)) { tr.gT = d > 0 ? l : bars[i - 2].l; tr.gB = d > 0 ? bars[i - 2].h : h; }
      }
      if (x !== null) finish(i, x, why);
    }
    if (!live || tr || !within(m, W.range, W.last) || off || taken >= 2) continue;
    const cU = c > H && p.c <= H, cD = c < L && p.c >= L, rg = h - l, big = v >= av * 1.3, bull = c > o && c - o >= 0.5 * rg, bear = c < o && o - c >= 0.5 * rg, rejL = c > o || Math.min(o, c) - l >= 0.5 * rg, rejS = c < o || h - Math.max(o, c) >= 0.5 * rg, inV = within(m, W.range, W.reclaim), inB = within(m, W.range, W.burst), inT = within(m, W.retest, W.last);
    let d = 0, k = -1, s = 0;
    if (!done[2] && recL && !accL && inV && cU && big && bull) { d = 1; k = 2; s = swLo - buf; } else if (!done[3] && recH && !accH && inV && cD && big && bear) { d = -1; k = 3; s = swHi + buf; } else if (!done[0] && inB && cU && big && bull && c > vw) { d = 1; k = 0; s = M - buf; } else if (!done[5] && inB && cD && big && bear && c < vw) { d = -1; k = 5; s = M + buf; } else if (!done[1] && inT && overH && !lostH && !cU && top >= H + 0.5 * R && l <= H + tol && c > H && rejL && c > vw) { d = 1; k = 1; s = l - buf; } else if (!done[4] && inT && overL && !lostL && !cD && low <= L - 0.5 * R && h >= L - tol && c < L && rejS && c < vw) { d = -1; k = 4; s = h + buf; }
    if (!d) continue;
    const odds = k === 2 || k === 3 ? rate(vWon[d > 0 ? 0 : 1], vN[d > 0 ? 0 : 1]) : d > 0 ? pUp : 1 - pUp, checks = [[odds * 100 >= 55, `history odds of ${Math.round(odds * 100)}%, needs 55%`], [v >= av * 1.5, `volume ${(v / av).toFixed(1)} times its average, needs 1.5`], [d > 0 ? c > vw : c < vw, `close ${c > vw ? 'above' : 'below'} VWAP`], [gap(i, d) || gap(i - 1, d) || gap(i - 2, d), 'fair value gap within three bars']], pts = checks.filter((x) => x[0]).length, risk = (c - s) * d;
    if (pts < 2 || risk <= 0) continue; taken++; done[k] = 1;
    tr = { i, side: d, model: ORB_MODELS[k], grade: pts >= 3 ? 'A' : 'B', checks, entry: c, stop: s, risk, t1: c + d * 2 * risk, t2: c + d * 3 * risk, guard: s, half: false, gT: null, gB: null, exit: null, r: null };
    if (gap(i, d)) { tr.gT = d > 0 ? l : bars[i - 2].l; tr.gB = d > 0 ? bars[i - 2].h : h; } signals.push(tr);
  }
  return { signals, days };
}

/* ---- iFVG, liquidity and order flow ----------------------------------------------------------------
   entry 'retest' is the playbook's default since version 3. entry 'close' is the classic inversion entry. */
function ifvg(bars, desk, { entry = 'retest' } = {}) {
  const tick = DESKS[desk].tick, atr = averageRange(bars), signals = [], SW = 5, WIN = 20, vols = []; let pools = [], gaps = [], nodes = [], pH = null, pL = null, aH = null, aL = null, lH = null, lL = null, bsBar = -1e9, bsExt = null, bsMaj = false, ssBar = -1e9, ssExt = null, ssMaj = false, absS = -1e9, absL = -1e9, open = null, last = -1e9, taken = 0, day = null, tr = null, arm = null;
  const add = (p, bs, major, b) => { pools.push({ p, bs, major, b, tag: major ? 'M' : 'S' }); if (pools.length > 60) pools.shift(); }, trim = (bs) => { let n = pools.filter((q) => q.bs === bs && !q.major).length - 3; for (let k = 0; k < pools.length && n > 0;) if (pools[k].bs === bs && !pools[k].major) { pools.splice(k, 1); n--; } else k++; };
  const pivot = (i, f, s) => { const j = i - SW; if (j < SW) return null; for (let k = j - SW; k < j; k++) if ((bars[k][f] - bars[j][f]) * s >= 0) return null; for (let k = j + 1; k <= i; k++) if ((bars[k][f] - bars[j][f]) * s > 0) return null; return bars[j][f]; };
  const finish = (i, x, why) => { const e = ((x - tr.entry) * tr.side) / tr.risk; tr.exit = { i, price: x, why, half: tr.half }; tr.r = tr.half ? 1 + 0.5 * e : e; if (tr.r < -0.05) last = i; tr = null; };
  for (let i = 2; i < bars.length; i++) {
    const b = bars[i], q0 = bars[i - 1], y = bars[i - 2], { o, h, l, c, v, min: m } = b, mp = q0.min, A = atr[i], rg = h - l, fresh = b.d !== day; if (fresh) { day = b.d; taken = 0; }
    vols.push(v); if (vols.length > 20) vols.shift(); const av = vols.length === 20 ? vols.reduce((x, z) => x + z, 0) / 20 : 0, buy = b.dl !== null && b.dl !== undefined ? (v + b.dl) / 2 : rg > 0 ? (v * (c - l)) / rg : v / 2, delta = 2 * buy - v, share = v > 0 ? (buy / v) * 100 : 50, heavy = v > 0 && av > 0 && v / av >= 1.8;
    let h5 = -Infinity, l5 = Infinity; for (let k = Math.max(0, i - 4); k <= i; k++) { h5 = Math.max(h5, bars[k].h); l5 = Math.min(l5, bars[k].l); }
    const uw = h - Math.max(o, c), dw = Math.min(o, c) - l, cp = rg > 0 ? (c - l) / rg : 0.5; let bA = heavy && h >= h5 && ((share >= 50 && cp <= 0.5) || uw >= rg * 0.4), uA = heavy && l <= l5 && ((share <= 50 && cp >= 0.5) || dw >= rg * 0.4); if (bA && uA) { bA = uw >= dw; uA = !bA; }
    nodes = nodes.filter((n) => !((n.bear ? c > n.top : c < n.bot) || i - n.bar > 150));
    if ((bA || uA) && A > 0) { let top = bA ? h : Math.min(o, c), bot = bA ? Math.max(o, c) : l; if (top - bot < A * 0.15) { if (bA) bot = top - A * 0.15; else top = bot + A * 0.15; } const n = nodes.at(-1); if (n && n.bear === bA && i - n.bar <= 3 && bot <= n.top + A * 0.5 && top >= n.bot - A * 0.5) { n.top = Math.max(n.top, top); n.bot = Math.min(n.bot, bot); n.bar = i; } else { nodes.push({ top, bot, bear: bA, bar: i }); if (nodes.length > 25) nodes.shift(); } if (bA) absS = i; else absL = i; }
    if (fresh) { if (pH !== null) { add(pH, true, true, i); add(pL, false, true, i); } pH = h; pL = l; } else { pH = Math.max(pH ?? h, h); pL = Math.min(pL ?? l, l); }
    const as = m >= 1200, asP = mp >= 1200; if (as && !asP) { aH = h; aL = l; } else if (as) { aH = Math.max(aH, h); aL = Math.min(aL, l); } if (!as && asP && aH !== null) { add(aH, true, true, i); add(aL, false, true, i); }
    const ln = within(m, 120, 300), lnP = within(mp, 120, 300); if (ln && !lnP) { lH = h; lL = l; } else if (ln) { lH = Math.max(lH, h); lL = Math.min(lL, l); } if (!ln && lnP && lH !== null) { add(lH, true, true, i); add(lL, false, true, i); }
    for (const [f, s, bs] of [['h', 1, true], ['l', -1, false]]) { const p = pivot(i, f, s); if (p === null) continue; let eq = false; for (const q of pools) if (q.bs === bs && q.tag !== 'M' && A > 0 && Math.abs(q.p - p) <= A * 0.1) { eq = true; q.tag = 'EQ'; q.major = true; } add(p, bs, eq, i - SW); if (eq) pools.at(-1).tag = 'EQ'; trim(bs); }
    if (i > bsBar && i - bsBar <= WIN) bsExt = Math.max(bsExt, h); if (i > ssBar && i - ssBar <= WIN) ssExt = Math.min(ssExt, l);
    for (let k = pools.length - 1; k >= 0; k--) { const q = pools[k]; if (q.b < i && (q.bs ? h > q.p : l < q.p)) { if (q.bs) { if (bsBar !== i) bsMaj = false; bsBar = i; bsExt = h; bsMaj ||= q.major; } else { if (ssBar !== i) ssMaj = false; ssBar = i; ssExt = l; ssMaj ||= q.major; } pools.splice(k, 1); } }
    let sig = 0, g = null;
    for (let k = gaps.length - 1; k >= 0; k--) { const x = gaps[k]; let rm = false; if (!x.inv) { if (x.bull ? c < x.bot : c > x.top) { x.inv = true; x.ib = i; if (!sig) { sig = x.bull ? -1 : 1; g = x; } } else if (i - x.bar > 60) rm = true; } else if ((x.bull ? c > x.top : c < x.bot) || i - x.ib > 40) rm = true; if (rm) gaps.splice(k, 1); }
    if (A > 0 && l > y.h && l - y.h >= A * 0.1) gaps.push({ top: l, bot: y.h, bull: true, bar: i, inv: false }); if (A > 0 && h < y.l && y.l - h >= A * 0.1) gaps.push({ top: y.l, bot: h, bull: false, bar: i, inv: false }); if (gaps.length > 60) gaps.shift();
    if (open === null || m < mp || b.t - q0.t >= 864e5) open = o; // the midnight open sets the bias
    const zone = within(m, 120, 300) || within(m, 575, 690) || within(m, 810, 930), eod = m + 5 >= 955 && m < 1080; let closed = false;
    if (tr && i > tr.i) {
      const d = tr.side, bad = d > 0 ? l : h, good = d > 0 ? h : l;
      if ((bad - tr.guard) * d <= 0) { finish(i, d > 0 ? Math.min(o, tr.guard) : Math.max(o, tr.guard), tr.half ? 'breakeven' : 'stop'); closed = true; } else { if (!tr.half && (good - tr.t1) * d >= 0) { tr.half = true; tr.guard = tr.entry; } if ((good - tr.t2) * d >= 0) { finish(i, tr.t2, 'second target'); closed = true; } }
      if (!closed && eod) { finish(i, c, 'end of session'); closed = true; }
    }
    const take = (d, x) => {
      const e = c, s = x.stop, risk = (e - s) * d; if (!(risk > 0 && risk <= A * 3) || taken >= 2 || i - last <= 6 || eod) return false; const t1 = e + d * 2 * risk;
      for (const n of nodes) if (d < 0 ? !n.bear && n.top < e && n.top > t1 : n.bear && n.bot > e && n.bot < t1) return false;
      let t2 = null; const near = (p) => { if ((p - e) * d >= 3 * risk && (p - e) * d <= 6 * risk) t2 = t2 === null ? p : d > 0 ? Math.min(t2, p) : Math.max(t2, p); }; for (const p of pools) if (p.bs === d > 0) near(p.p); for (const n of nodes) if (n.bear === d > 0) near(d > 0 ? n.bot : n.top);
      const pts = x.checks.filter((z) => z[0]).length; tr = { i, side: d, model: x.model, grade: pts >= 4 ? 'A' : 'B', checks: x.checks, entry: e, stop: s, risk, t1, t2: t2 ?? e + d * 3 * risk, guard: s, half: false, exit: null, r: null }; taken++; signals.push(tr); return true;
    };
    if (arm && !tr && !closed) { // waiting for the retest and the rejection
      const d = arm.d, G = arm.g, wk = d < 0 ? h : l; let kill = i - arm.i > 12 || eod || (d < 0 ? c > G.top : c < G.bot);
      if (!kill && !arm.touch && (d < 0 ? h >= G.bot : l <= G.top)) { arm.touch = i; arm.ext = wk; } if (!kill && arm.touch) {
        arm.ext = d < 0 ? Math.max(arm.ext, h) : Math.min(arm.ext, l); const rej = d < 0 ? c < o && c < G.bot && cp <= 0.4 : c > o && c > G.top && cp >= 0.6, dOK = delta * d > 0, near = (d < 0 ? absS : absL) >= arm.touch - 2, flow = dOK || near;
        if (rej && flow) { const checks = [...arm.checks, [near, 'absorption at the retest'], [dOK, 'the rejection candle’s delta agrees']], wide = Math.max(d < 0 ? arm.ext + 4 * tick - c : c - arm.ext + 4 * tick, 0.35 * A); if (zone && checks.filter((z) => z[0]).length >= 3) take(d, { stop: c - d * wide, checks, model: 'iFVG confirmed retest' }); kill = true; }
      }
      if (kill) arm = null;
    }
    if (!sig || tr || closed) continue;
    const S = sig < 0, sw = S ? bsBar : ssBar, swept = i - sw <= WIN, major = swept && (S ? bsMaj : ssMaj), ab = i - (S ? absS : absL) <= 8, dOK = S ? delta < 0 : delta > 0, disp = Math.abs(c - o) >= A * 0.6 && (S ? c < o : c > o), bias = S ? c >= open : c <= open;
    if (!swept || !bias) continue; const base = [[swept, 'liquidity swept within 20 bars'], [major, 'the level was a major pool'], [disp, 'the inversion candle was decisive']];
    if (entry === 'retest') { if (!arm && zone && !eod) arm = { d: sig, g: { top: g.top, bot: g.bot }, i, touch: 0, ext: null, checks: base }; continue; }
    const checks = [...base, [ab, 'absorption within 8 bars'], [dOK, 'the inversion candle’s delta agrees']]; let hw = -Infinity, lw = Infinity; for (let k = Math.max(0, i - WIN + 1); k <= i; k++) { hw = Math.max(hw, bars[k].h); lw = Math.min(lw, bars[k].l); }
    if (zone && checks.filter((z) => z[0]).length >= 3) take(sig, { stop: S ? Math.max(bsExt, g.top) + 4 * tick : Math.min(ssExt, g.bot) - 4 * tick, checks, model: 'iFVG inversion close' });
  }
  return { signals, days: [] };
}

/* ---- the book ------------------------------------------------------------------------------------- */
export const STATUS = { active: 'On the board', draft: 'Draft, on paper', bench: 'Bench, on paper' };
export const STRATEGIES = {
  'orb-odds': { name: 'ORB Odds', status: 'active', windows: [[585, 950]], session: 'New York', source: '2027 Trading Rulebook, section 2', run: (b, k) => orb(b, k, NY),
    rule: ['Wait for the 9:30 to 9:45 opening range.', 'In the first hour, take a strong close outside it on heavy volume, on the right side of VWAP. Until noon, take a sweep of one side that reclaims and breaks the other. From 12:30, take the retest of a broken edge.', 'Grade each by history odds, volume, VWAP and a fair value gap. Two of the four are needed.', 'Take half at 2R and move the stop to breakeven. The rest goes to 3R.', 'Get out early if the trade’s own fair value gap fails, or if an opposing gap forms at 1R or better. Two trades a day at most, flat by 4 pm.'], waits: (x, f, now) => `Range ${f(x.lo)} to ${f(x.hi)}. ${now <= 630 ? 'Waiting for a five-minute close outside it on heavy volume' : now <= 720 ? 'The first hour has passed, so only a sweep of one side that breaks the other can fire before noon' : now <= 750 ? 'Nothing can fire until the retest window opens at 12:30' : 'Waiting for a retest of a broken edge'}` },
  'asia-range': { name: 'Asia range', status: 'draft', windows: [[1190, 1375]], session: 'Asia', source: '2027 Trading Rulebook, section 2.2', run: (b, k) => orb(b, k, ASIA),
    rule: ['Wait for the 7:50 to 8:05 pm range.', 'Take a strong close outside it by 8:50 pm, or a sweep of one side that reclaims and breaks the other by 10:20 pm.', 'Grading, stop, targets and early exits are borrowed from ORB Odds. Flat by 11 pm.'], gap: 'Your rulebook names the two setups but not the entry, stop or targets, and lists the Asia strategy as still to be written down. Confirm or change these before it goes on the board.', waits: (x, f, now) => `Range ${f(x.lo)} to ${f(x.hi)}. ${now <= 1250 ? 'Waiting for a five-minute close outside it on heavy volume' : now <= 1340 ? 'Only a sweep of one side that breaks the other can still fire' : 'No entries are left tonight'}` },
  ifvg: { name: 'iFVG retest', status: 'bench', windows: [[120, 300], [575, 690], [810, 930]], session: 'London and New York', source: 'iFVG Rules & Playbook, version 3', run: (b, k) => ifvg(b, k),
    rule: ['A liquidity pool is swept, then a candle closes through the fair value gap that drove price there.', 'Within 12 bars price returns to the gap, and a candle rejects it with order flow in agreement.', 'Three of five points are needed. The stop goes beyond the retest wick. Half at 2R, the rest at the next pool or 3R.'], gap: 'Your 2027 rulebook gives New York to ORB Odds alone, so this one is scored on paper.', waits: () => 'Waiting for a sweep, an inversion and a retest' },
  'ifvg-close': { name: 'iFVG inversion', status: 'bench', hidden: true, windows: [[120, 300], [575, 690], [810, 930]], session: 'London and New York', source: 'iFVG Rules & Playbook, classic entry', run: (b, k) => ifvg(b, k, { entry: 'close' }), rule: [], waits: () => '' },
};
const memo = new WeakMap();
export function signalsOf(bars, desk, id) { let m = memo.get(bars); if (!m) memo.set(bars, (m = {})); return (m[`${desk}.${id}`] ??= STRATEGIES[id].run(bars, desk)); }

// A signal sent by the founder's own TradingView script. It is stored as sent, so a strategy can be scored
// here before anybody writes it in code.
export const KEY = 'playbook.', DEFAULT_BOARD = Object.keys(STRATEGIES).filter((id) => STRATEGIES[id].status === 'active');
// The founder's approvals decide which strategies are on the board. Everything else is scored on paper.
export function boardOf(approvals = {}) { const on = new Set(DEFAULT_BOARD); for (const [k, v] of Object.entries(approvals)) if (k.startsWith(KEY)) v === 'approved' ? on.add(k.slice(KEY.length)) : on.delete(k.slice(KEY.length)); return [...on].sort(); }
export const statusOf = (id, board) => (board.includes(id) ? 'active' : STRATEGIES[id] ? (STRATEGIES[id].status === 'active' ? 'bench' : STRATEGIES[id].status) : 'draft');
export const slug = (s) => `tv-${String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40)}`;
const near = (bars, t) => { let lo = 0, hi = bars.length - 1, a = -1; while (lo <= hi) { const k = (lo + hi) >> 1; if (bars[k].t + 3e5 <= t) { a = k; lo = k + 1; } else hi = k - 1; } return a; };

const FRESH = 2; // bars an entry stays takeable after it fires
// What the book says about one desk at bar i, from closed bars only.
export function bookAt(bars, desk, i, { board = DEFAULT_BOARD, extra = [], ids } = {}) {
  const D = DESKS[desk], b = bars[i], now = b.min + 5, f = (v) => px(D, Math.round(v / D.tick) * D.tick), out = [];
  for (const [id, S] of Object.entries(STRATEGIES)) {
    if (ids ? !ids.includes(id) : S.hidden) continue; const R = signalsOf(bars, desk, id), status = statusOf(id, board), today = R.signals.filter((x) => x.i <= i && bars[x.i].d === b.d), x = today.at(-1), day = R.days.find((z) => z.d === b.d && z.i <= i), open = S.windows.some(([a, z]) => now >= a && now <= z), off = day?.off && day.off.i <= i ? day.off.why : null, row = { id, name: S.name, status, setup: null };
    if (x && i - x.i <= FRESH && !(x.exit && x.exit.i <= i)) out.push({ ...row, state: 'FIRED', text: `${x.side > 0 ? 'Long' : 'Short'} at ${f(x.entry)}: ${x.model.toLowerCase()}, grade ${x.grade}`, setup: toSetup(id, S.name, x, desk, bars, i) });
    else if (x && !(x.exit && x.exit.i <= i)) out.push({ ...row, state: 'IN PLAY', text: `Fired ${x.side > 0 ? 'long' : 'short'} at ${f(x.entry)}, ${(i - x.i) * 5} minutes ago. The entry has gone` });
    else if (today.length >= 2 && open) out.push({ ...row, state: 'CLOSED', text: 'Both trades for today are done' });
    else if (off && open) out.push({ ...row, state: 'OFF', text: `Off for today: ${off}` });
    else if (open) out.push({ ...row, state: 'WAITING', text: S.waits && (!R.days.length || day) ? S.waits(day, f, now) : 'The opening range is still forming' });
    else out.push({ ...row, state: 'CLOSED', text: x ? `Finished for today: ${x.exit.why}` : 'Outside its window' });
  }
  const mine = extra.filter((x) => x.desk === desk).map((x) => ({ ...x, i: near(bars, x.t) })).filter((x) => x.i >= 0 && x.i <= i && bars[x.i].d === b.d);
  for (const id of new Set(mine.map((x) => x.id))) { const x = mine.filter((y) => y.id === id).at(-1), live = i - x.i <= FRESH; out.push({ id, name: x.name, status: statusOf(id, board), state: live ? 'FIRED' : 'CLOSED', text: `${x.side > 0 ? 'Long' : 'Short'} at ${f(x.entry)}, sent by your TradingView script`, setup: live ? toSetup(id, x.name, x, desk, bars, i) : null }); }
  return out;
}
function toSetup(id, name, x, desk, bars, now) {
  const D = DESKS[desk], b = bars[x.i], pts = x.checks?.filter((c) => c[0]).length, R = (p) => +(((p - x.entry) * x.side) / x.risk).toFixed(2), T = [x.t1, x.t2].filter((p) => Number.isFinite(p));
  return { id: `${desk}-${id}-${b.d}-${b.min}`, strategy: id, agent: name, desk, side: x.side, instrument: D.name, at: b.t, i: x.i, status: 'CONFIRMED', model: x.model || 'Your own script', grade: x.grade || null, kind: 'market', entry: x.entry, stop: x.stop, risk: x.risk, zone: null, checks: x.checks || null, quality: x.checks ? Math.round((100 * pts) / x.checks.length) : 50,
    thesis: `${name} fired ${x.side > 0 ? 'long' : 'short'}. ${x.model || x.note || 'Sent by your TradingView script'}${x.checks ? `: ${pts} of ${x.checks.length} checks passed` : ''}.`, trigger: `Fired on the ${hm(b.min + 5)} close${now > x.i ? `, ${(now - x.i) * 5} minutes ago` : ''}`, invalid: `Price trades ${x.side > 0 ? 'below' : 'above'} ${px(D, Math.round(x.stop / D.tick) * D.tick)}`,
    targets: T.map((p, k) => ({ price: p, r: R(p), label: T.length > 1 ? (k ? 'the rest' : 'half off, stop to breakeven') : 'full target' })), rr: R(T[0]), bars: FRESH, support: [], contra: [], missing: [], parts: null };
}
// How a setup from the book ended, by its own exit rules. Costs are charged.
export function settle(bars, a) {
  if (!STRATEGIES[a.strategy]) return settleSent(bars, a); const x = signalsOf(bars, a.desk, a.strategy).signals.find((s) => s.i === a.i); if (!x) return null; if (!x.exit) return { state: 'OPEN', r: 0, filled: true };
  return { state: x.exit.why === 'stop' ? 'STOPPED' : x.exit.why === 'second target' ? 'TARGET' : x.exit.half ? 'HALF AT TARGET' : x.exit.why === 'end of session' ? 'TIMED OUT' : 'CUT EARLY', r: x.r - costR(a.desk, x.risk), filled: true, bars: x.exit.i - x.i, end: x.exit.i };
}

// A script sends entry, stop and targets but no exit rule, so one rule covers all of them: half at the first
// target and the stop to breakeven, the rest at the second. Evening entries are flat by 11 pm and all
// others by 4 pm. When one bar touches the stop and a target, the stop counts.
function settleSent(bars, a) {
  const day = bars[a.i].d, d = a.side, [t1, t2] = a.targets.map((t) => t.price), cost = costR(a.desk, a.risk), R = (p) => ((p - a.entry) * d) / a.risk, night = bars[a.i].min >= 1080, last = (b) => (night ? b.min >= 1375 || b.min < 1080 : b.min >= 955 && b.min < 1080); let half = false, guard = a.stop, j = a.i + 1;
  const done = (state, x, end) => ({ state, r: (half ? R(t1) / 2 + R(x) / 2 : R(x)) - cost, filled: true, bars: end - a.i, end });
  for (; j < bars.length && bars[j].d === day; j++) { const b = bars[j], bad = d > 0 ? b.l : b.h, good = d > 0 ? b.h : b.l; if ((bad - guard) * d <= 0) return done(half ? 'HALF AT TARGET' : 'STOPPED', d > 0 ? Math.min(b.o, guard) : Math.max(b.o, guard), j); if (!half && (good - t1) * d >= 0) { if (t2 === undefined) return done('TARGET', t1, j); half = true; guard = a.entry; } if (half && (good - t2) * d >= 0) return done('TARGET', t2, j); if (last(b)) return done(half ? 'HALF AT TARGET' : 'TIMED OUT', b.c, j); }
  return j >= bars.length ? { state: 'OPEN', r: 0, filled: true } : done(half ? 'HALF AT TARGET' : 'TIMED OUT', bars[j - 1].c, j - 1);
}
// Every signal of one sent strategy that has settled on these bars.
export function sentRecord(tape, extra, id) {
  const l = extra.filter((x) => x.id === id), done = l.flatMap((x) => { const bars = tape?.m[x.desk] || [], i = near(bars, x.t); if (i < 0 || bars[i].t + 3e5 !== x.t) return []; const r = settleSent(bars, toSetup(id, x.name, { ...x, i }, x.desk, bars, i)); return r.state === 'OPEN' ? [] : [r.r]; });
  return { sent: l.length, scored: done.length, net: done.length ? done.reduce((a, b) => a + b, 0) / done.length : null };
}
// The longest real-price test there is for each strategy, for REAPER to quote. Averages from test-playbook.mjs.
export function proofOf(real) {
  const out = {}; for (const [desk, r] of Object.entries(real?.playbook || {})) for (const [id, s] of Object.entries(r.strategies)) if (s.n >= 100 && s.ci && (!out[id] || s.n > out[id].n)) out[id] = { desk, n: s.n, net: s.net, ci: s.ci, on: `real ${DESKS[desk].micro} prices, ${r.from.slice(0, 4)} to ${r.to.slice(0, 4)}` }; return out;
}
