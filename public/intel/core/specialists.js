// Ten analytical methods. The bearish five are not mirrors of the bullish five: each asks a
// different question of the data. A method sees one frozen snapshot, never another agent's view,
// and must say UNSUPPORTED when its assigned direction has no case.
import { clamp, mean, roundTo } from './util.js';
import { DESKS } from './instruments.js';
import { fmtPx } from './features.js';

const pct = (x) => Math.round(x * 100) + '%';
const age = (n) => (n === 0 ? 'on the last bar' : `${n * 5} minutes ago`);
const ev = (src, fam, text, w = 0.6) => ({ src, fam, text, w });
const INDEX = ['ES', 'NQ', 'YM'];
export const peersOf = (s) => (s.key === 'GC' ? [] : INDEX.filter((k) => k !== s.key && s.peers?.[k]).map((k) => s.peers[k]));

// Objectives: named liquidity first, measured moves only when no level is far enough away.
function objectives(s, side, entry, risk) {
  const lv = s.pools.filter((p) => (side > 0 ? p.side === 'buy' : p.side === 'sell')).map((p) => ({ price: p.p, label: p.name }));
  if (s.prevP) lv.push({ price: s.prevP.poc, label: 'previous day volume peak' });
  lv.push({ price: s.vwap, label: 'session VWAP' });
  const ok = lv.map((x) => ({ ...x, r: (side * (x.price - entry)) / risk })).filter((x) => x.r >= 1.5 && x.r <= 6).sort((a, b) => a.r - b.r);
  const out = []; for (const x of ok) if (!out.length || x.r - out.at(-1).r > 0.6) out.push(x);
  for (const r of [2, 3]) if (out.length < 2 && !out.some((x) => x.r >= r - 0.4)) out.push({ price: entry + side * r * risk, label: `measured ${r}R`, r });
  return out.slice(0, 2).map((x) => ({ price: roundTo(x.price, s.tick), label: x.label, r: +x.r.toFixed(2) }));
}
const no = (why, needs) => ({ status: 'UNSUPPORTED', why, needs });
// side, entry model, zone, trigger, stop and quality parts come from the method; the rest is arithmetic.
function plan(s, side, p) {
  const entry = roundTo(p.entry ?? (p.zone[0] + p.zone[1]) / 2, s.tick), floor = 0.7 * DESKS[s.key].k.noise * s.A;
  const stop = roundTo(side > 0 ? Math.min(p.stop, entry - floor) : Math.max(p.stop, entry + floor), s.tick), risk = Math.abs(entry - stop);
  const targets = objectives(s, side, entry, risk), zone = p.zone.map((v) => roundTo(v, s.tick)).sort((a, b) => a - b);
  const kind = Math.abs(s.px - entry) < 0.12 * s.A ? 'market' : side * (s.px - entry) > 0 ? 'limit' : 'stop';
  const parts = { ...p.parts, 'Reward to risk': [Math.round(clamp((targets[0].r - 1) / 2) * 10), 10] };
  return { status: p.ready ? 'CONFIRMED' : 'FORMING', model: p.model, thesis: p.thesis, entry, zone, kind, trigger: p.trigger, invalid: p.invalid, stop, risk, targets, bars: p.bars, support: p.support, parts, quality: Math.round((Object.values(parts).reduce((a, [x]) => a + x, 0) / Object.values(parts).reduce((a, [, m]) => a + m, 0)) * 100) };
}

export const METHODS = {
  // ---- bullish division -------------------------------------------------------------------------
  APOLLO(s, k) { // swing sequence: break of structure, then buy the discounted half of the leg
    const turn = s.s5.ev?.dir === 1 && s.s5.ev.flip && s.s5.ev.ago < 12;
    if (s.s15.dir <= 0 && !turn) return no(`15-minute structure is ${s.s15.dir < 0 ? 'down' : 'undefined'} and the 5-minute has not turned up.`, `A 5-minute close above ${s.s5.H ? fmtPx(s, s.s5.H) : 'the last swing high'}, or 15-minute higher highs.`);
    const base = turn ? s.s5.protect : s.s15.protect ?? s.s5.protect; if (base == null || base >= s.px) return no('No protected low sits under price, so there is nothing to lean on.', 'A confirmed higher low.');
    const from = s.w.findLastIndex((b) => b.l <= base + s.tick), hi = Math.max(...s.w.slice(Math.max(0, from)).map((b) => b.h)), leg = hi - base; if (leg < 1.2 * s.A) return no('The leg up is smaller than normal five-minute noise.', `A leg of at least ${fmtPx(s, 1.2 * s.A)} points.`);
    const zone = [hi - 0.79 * leg, hi - 0.5 * leg], disc = clamp((hi - s.px) / leg), inZone = s.px <= zone[1] && s.px >= zone[0], up = s.cur.c > s.cur.o;
    return plan(s, 1, {
      model: turn ? 'Change of character, first pullback' : 'Trend continuation from discount', zone, stop: base - 0.15 * s.A, ready: inZone && up, bars: 12,
      thesis: `Buyers broke ${fmtPx(s, (turn ? s.s5 : s.s15).ev?.level ?? hi)} and the low at ${fmtPx(s, base)} is protected. I want the lower half of that leg, not the high.`,
      trigger: inZone ? 'A 5-minute close up from inside the zone' : `Pullback into ${fmtPx(s, zone[0])} to ${fmtPx(s, zone[1])}, then a 5-minute close up`, invalid: `A 5-minute close below ${fmtPx(s, base)}: the higher low failed`,
      support: [ev('structure.15m', 'structure', `15-minute structure is ${s.s15.dir > 0 ? 'up' : 'turning'}`, s.s15.dir > 0 ? 0.8 : 0.4), ev('structure.5m', 'structure', `5-minute ${turn ? 'changed character' : 'broke'} up ${s.s5.ev ? age(s.s5.ev.ago) : ''}`, turn ? 0.8 : 0.5), ...(s.s60.dir > 0 ? [ev('structure.60m', 'structure', 'Hourly structure agrees', 0.7)] : []), ...(disc >= 0.5 ? [ev('location.leg', 'structure', `Price has given back ${pct(disc)} of the leg`, 0.5)] : [])],
      parts: { 'Structure alignment': [(s.s15.dir > 0 ? 14 : 5) + (s.s60.dir > 0 ? 8 : 0) + (s.s5.dir > 0 ? 6 : 0), 28], 'Break quality': [turn ? 14 : 10, 18], 'Discount': [Math.round(clamp(disc / 0.6) * 20), 20], 'Trigger printed': [inZone && up ? 24 : inZone ? 12 : 0, 24] },
    });
  },
  PHOENIX(s, k) { // stops taken under a named low, then price back inside
    const c = s.sweeps.filter((x) => x.side === 'sell' && x.held && x.depth <= k.sweepMax * 2 * s.A).sort((a, b) => b.w - a.w || a.ago - b.ago)[0];
    if (!c) { const near = s.pools.filter((p) => p.side === 'sell' && p.p < s.px && s.px - p.p < 1.5 * s.A).sort((a, b) => b.p - a.p)[0]; return no(near ? `No low has been swept. The ${near.name} at ${fmtPx(s, near.p)} is close but untouched.` : 'No sell-side pool has been swept and reclaimed in the last hour.', near ? `A trade below ${fmtPx(s, near.p)} and a close back above it.` : 'A sweep of a named low followed by a reclaim.'); }
    const fast = c.outside <= 1, zone = [c.p, c.p + 0.35 * s.A], ran = (s.px - c.p) / s.A, climax = (s.volZ ?? 0) > k.volZ || c.wick > 0.5, ready = ran > 0 && ran <= k.chase && s.px > c.bar.h;
    return plan(s, 1, {
      model: 'Sweep and reclaim', zone, entry: ran > 0.8 ? c.p + 0.25 * s.A : Math.max(c.p, Math.min(s.px, c.p + 0.6 * s.A)), stop: c.ext - 0.15 * s.A, ready, bars: 9,
      thesis: `Stops under the ${c.name} at ${fmtPx(s, c.p)} were taken ${age(c.ago)} and sellers could not hold price there for more than ${Math.max(1, c.outside) * 5} minutes.`,
      trigger: ready ? 'Reclaim printed: a close above the sweep bar\u2019s high' : `A 5-minute close above ${fmtPx(s, c.bar.h)}`, invalid: `Any trade below the sweep low at ${fmtPx(s, c.ext)}`,
      support: [ev('sweep.' + c.name, 'liquidity', `${c.name} swept by ${fmtPx(s, c.depth)} points and reclaimed`, 0.55 + 0.35 * c.w), ev('sweep.speed', 'liquidity', fast ? 'Reclaimed within one bar' : `Took ${c.outside} bars to reclaim`, fast ? 0.6 : 0.25), ...(climax ? [ev('volume.bar', 'flow', 'Long lower wick or climactic volume on the sweep', 0.4)] : [])],
      parts: { 'Pool importance': [Math.round(24 * c.w), 24], 'Reclaim speed': [fast ? 20 : 8, 20], 'Rejection': [Math.round(clamp(c.wick / 0.6) * 16), 16], 'Trigger printed': [ready ? 22 : 6, 22], 'Not chasing': [ran < 1 ? 8 : ran < k.chase ? 4 : 0, 8] },
    });
  },
  FALCON(s, k) { // effort without result: heavy selling that does not move price
    if (!s.flow) return no('This feed carries no signed volume, so absorption cannot be measured. I will not guess it from candle shape.', 'Bid and ask volume, or a delta column in the loaded file.');
    const b = s.w.slice(-10), avg = mean(s.w.slice(-40).map((x) => x.v)), lo = Math.min(...s.w.slice(-14).map((x) => x.l)); let q = -1;
    b.forEach((x, j) => { if (x.v > 1.15 * avg && x.dl / x.v < -0.08 && Math.abs(x.c - x.o) < 0.55 * s.A && x.l <= lo + 0.45 * s.A && x.c > x.l + 0.4 * (x.h - x.l)) q = j; });
    if (q < 0) return no('Selling is moving price normally. No bar shows heavy net selling that failed to push lower.', 'High volume, negative delta and a close off the low, at the bottom of the range.');
    const a = b[q], ago = 9 - q, n = s.flow.cv.length, w0 = s.day.slice(-24), c0 = s.flow.cv.slice(-24), div = n > 24 && Math.min(...w0.slice(-8).map((x) => x.l)) <= Math.min(...w0.slice(0, 16).map((x) => x.l)) && Math.min(...c0.slice(-8)) > Math.min(...c0.slice(0, 16)), ready = s.px > a.h && s.flow.d1 > 0;
    return plan(s, 1, {
      model: 'Absorption at the low', zone: [a.h, a.h + 0.3 * s.A], entry: Math.max(a.h, Math.min(s.px, a.h + 0.5 * s.A)), stop: Math.min(a.l, lo) - 0.1 * s.A, ready, bars: 8,
      thesis: `${age(ago)[0].toUpperCase() + age(ago).slice(1)} a bar traded ${pct(a.v / avg)} of normal volume with ${pct(-a.dl / a.v)} net selling and still closed off its low. Someone took the other side.`,
      trigger: ready ? 'Absorption bar\u2019s high broken with positive delta' : `A close above ${fmtPx(s, a.h)} with positive delta`, invalid: `A trade below ${fmtPx(s, Math.min(a.l, lo))}: the passive buyer is gone`,
      support: [ev('flow.absorb', 'flow', 'Heavy net selling failed to move price down', 0.8), ...(div ? [ev('flow.divergence', 'flow', 'Price made a lower low, cumulative delta did not', 0.7)] : []), ...(s.flow.d6 > 0.02 ? [ev('flow.net30', 'flow', `Net delta over 30 minutes is +${pct(s.flow.d6)}`, 0.5)] : [])],
      parts: { 'Effort against result': [Math.round(clamp((a.v / avg - 1) / 1.2) * 28), 28], 'Delta divergence': [div ? 20 : 4, 20], 'Location at the low': [s.posDay < 0.35 ? 16 : s.posDay < 0.6 ? 8 : 2, 16], 'Trigger printed': [ready ? 26 : 5, 26] },
    });
  },
  ORION(s, k) { // displacement leaves a gap; buy its first return
    const c = [...s.g5.filter((g) => g.side > 0 && g.inv === null && g.touch <= 1 && g.body >= k.dispBody && g.hi <= s.px + 0.1 * s.A), ...s.g5.filter((g) => g.side < 0 && g.inv !== null && g.inv <= 18 && g.hi <= s.px + 0.1 * s.A).map((g) => ({ ...g, flipped: true }))].filter((g) => s.px - g.hi < 2.5 * s.A).sort((a, b) => a.ago - b.ago)[0];
    if (!c) return no('No fresh bullish gap with real displacement sits under price.', `A three-bar gap of at least ${fmtPx(s, k.gapMin * s.A)} points left by a full-bodied bar.`);
    const mid = (c.lo + c.hi) / 2, inside = s.cur.l <= c.hi && s.px >= mid, ready = inside && s.cur.c > s.cur.o;
    return plan(s, 1, {
      model: c.flipped ? 'Inverse gap as support' : 'First return to a bullish gap', zone: [mid, c.hi], stop: c.lo - 0.12 * s.A, ready, bars: 15,
      thesis: c.flipped ? `A bearish gap at ${fmtPx(s, c.lo)} to ${fmtPx(s, c.hi)} was closed through ${age(c.inv)}. What was supply should now act as support.` : `A strong bar left a gap at ${fmtPx(s, c.lo)} to ${fmtPx(s, c.hi)} ${age(c.ago)}. Its first retest is the entry.`,
      trigger: ready ? 'Retest held: closed up from inside the gap' : `Retest of ${fmtPx(s, c.hi)}, then a close above the midpoint ${fmtPx(s, mid)}`, invalid: `A 5-minute close below ${fmtPx(s, c.lo)} inverts the gap`,
      support: [ev(`gap.${c.lo}`, 'imbalance', c.flipped ? 'Bearish gap inverted by a close' : `Gap of ${(c.size / s.A).toFixed(1)} average bars, ${pct(c.body)} body`, 0.7), ...(c.touch === 0 && !c.flipped ? [ev('gap.fresh', 'imbalance', 'Not yet retested', 0.4)] : []), ...(s.s5.dir > 0 ? [ev('structure.5m', 'structure', '5-minute structure is up', 0.4)] : [])],
      parts: { 'Displacement': [Math.round(clamp((c.body - 0.4) / 0.5) * 22), 22], 'Gap size': [Math.round(clamp(c.size / s.A / 1.2) * 16), 16], 'Freshness': [c.flipped ? 12 : c.touch ? 6 : 18, 18], 'Trigger printed': [ready ? 26 : inside ? 12 : 3, 26], 'Discount': [s.posDay < 0.5 ? 8 : 3, 8] },
    });
  },
  HERCULES(s, k) { // energy stored in a tight range, released with volume
    const last = s.w.slice(-24, -3), base = s.orr && s.min >= 585 && s.min < 690 ? { ...s.orr, name: 'opening range' } : { h: Math.max(...last.slice(-14).map((b) => b.h)), l: Math.min(...last.slice(-14).map((b) => b.l)), name: '70-minute range' };
    const width = (base.h - base.l) / s.A, out = s.px - base.h, tight = s.squeeze <= k.squeeze || width <= 2.4, k3 = s.w.slice(-3), brk = k3.find((b) => b.c > base.h), body = brk ? (brk.c - brk.o) / Math.max(s.tick, brk.h - brk.l) : 0, surge = brk && s.hasVol ? brk.v / (mean(s.w.slice(-24, -3).map((b) => b.v)) || 1) : null;
    if (width > 5) return no(`The ${base.name} is ${width.toFixed(1)} average bars wide. That energy is already spent.`, 'A contraction to under five average bars.');
    if (out < -0.6 * (base.h - base.l)) return no(`Price is in the lower half of the ${base.name}. There is no upside breakout to join.`, `A close above ${fmtPx(s, base.h)}.`);
    const broke = out > 0, vol = surge !== null && surge >= 1 + 0.25 * k.volZ, ready = broke && !!brk && out < k.chase * 0.6 * s.A && body > 0.45 && (vol || surge === null);
    return plan(s, 1, {
      model: broke ? 'Range breakout' : 'Breakout watch', zone: [base.h, base.h + 0.35 * s.A], entry: base.h + s.tick, stop: Math.max(base.l, base.h - Math.max(0.55 * (base.h - base.l), k.noise * s.A)) - 0.05 * s.A, ready, bars: 9,
      thesis: `The ${base.name} from ${fmtPx(s, base.l)} to ${fmtPx(s, base.h)} is ${width.toFixed(1)} average bars wide${tight ? ' and volatility is compressed' : ''}. ${broke ? 'Price has closed out of the top.' : 'I join only if it closes out of the top.'}`,
      trigger: ready ? 'Breakout close with volume' : `A full-bodied close above ${fmtPx(s, base.h)} on at least ${(1 + 0.25 * k.volZ).toFixed(2)} times recent volume`, invalid: `A close back below the range midpoint at ${fmtPx(s, (base.h + base.l) / 2)}`,
      support: [...(tight ? [ev('volatility.squeeze', 'momentum', `Range width is in the lowest ${pct(Math.max(0.05, s.squeeze))} of recent readings`, 0.5)] : []), ...(broke ? [ev('momentum.break', 'momentum', `Closed ${fmtPx(s, out)} points above the range`, 0.7)] : []), ...(vol ? [ev('volume.bar', 'flow', `Breakout bar traded ${surge.toFixed(1)} times recent volume`, 0.6)] : []), ...(s.er > 0.6 && s.px > s.w.at(-24).c ? [ev('momentum.efficiency', 'momentum', 'Travel is efficient, with little overlap', 0.4)] : [])],
      parts: { 'Compression': [tight ? 20 : 8, 20], 'Breakout close': [broke ? 24 : 0, 24], 'Volume': [vol ? 20 : surge === null ? 6 : 0, 20], 'Bar quality': [Math.round(clamp(body) * 14), 14], 'Not chasing': [out < 0.6 * s.A ? 12 : 4, 12] },
    });
  },
  // ---- bearish division -------------------------------------------------------------------------
  HADES(s, k) { // structure read as an auction: is accepted value moving lower?
    if (!s.prevP || !s.curP) return no('There is no completed prior session, so value cannot be compared.', 'One full earlier trade date.');
    const { vah, val, poc } = s.prevP, c3 = s.w.slice(-3), lower = s.curP.poc < poc - 0.5 * s.A, acc = (l) => c3.every((b) => b.c < l), was = s.w.slice(-30, -3);
    const back = acc(vah) && s.px > val && was.some((b) => b.c > vah), under = acc(val) && lower, vw = lower && acc(s.vwap) && s.px < s.vwap;
    if (!back && !under && !vw) return no(lower ? 'Value has moved lower but price has recovered above VWAP. Sellers are not being accepted.' : `Today\u2019s volume peak at ${fmtPx(s, s.curP.poc)} is not below yesterday\u2019s at ${fmtPx(s, poc)}. Value is not migrating down.`, `Three closes below ${fmtPx(s, s.px > val ? Math.max(val, Math.min(s.vwap, vah)) : s.vwap)}.`);
    const ref = back ? vah : under ? val : s.vwap, name = back ? 'yesterday\u2019s value area high' : under ? 'yesterday\u2019s value area low' : 'session VWAP', near = Math.max(...c3.map((b) => b.h)) > ref - 0.5 * s.A && ref - s.px < s.A, ready = near && s.cur.c < s.cur.o, hs = s.s15.hs, lh = hs.length > 1 && hs.at(-1).p < hs.at(-2).p;
    return plan(s, -1, {
      model: back ? 'Failed auction above value' : under ? 'Value migrating lower' : 'Accepted below VWAP', zone: [ref - 0.3 * s.A, ref + 0.15 * s.A], stop: ref + 0.9 * s.A, ready, bars: 12,
      thesis: back ? `Price traded above ${fmtPx(s, vah)}, found no business there and is back inside yesterday\u2019s value. The rotation target is the other side.` : `Trade is being accepted below ${name} at ${fmtPx(s, ref)}. I sell a return to that price, not the low.`,
      trigger: ready ? `Retest of ${name} rejected` : `A return to ${fmtPx(s, ref)} that closes down`, invalid: `Two closes above ${fmtPx(s, ref)}: value was accepted higher`,
      support: [ev('value.accept', 'value', `Three closes below ${name}`, 0.7), ...(lower ? [ev('value.migration', 'value', `Volume peak is ${fmtPx(s, poc - s.curP.poc)} points below yesterday\u2019s`, 0.7)] : []), ...(lh ? [ev('structure.15m', 'structure', '15-minute highs are stepping down', 0.6)] : []), ...(s.s60.dir < 0 ? [ev('structure.60m', 'structure', 'Hourly structure is down', 0.6)] : [])],
      parts: { 'Acceptance': [18, 18], 'Value migration': [lower ? 20 : 4, 20], 'Lower highs': [(lh ? 10 : 0) + (s.s60.dir < 0 ? 8 : 0), 18], 'Location at the reference': [near ? 16 : 5, 16], 'Trigger printed': [ready ? 18 : 3, 18] },
    });
  },
  VIPER(s, k) { // the run on highs fails, and the related indices refuse to confirm it
    const c = s.sweeps.filter((x) => x.side === 'buy' && x.held).sort((a, b) => b.w - a.w || a.ago - b.ago)[0];
    if (!c) return no('No high has been run and rejected in the last hour.', `A trade above ${(() => { const p = s.pools.filter((x) => x.side === 'buy' && x.p > s.px).sort((a, b) => a.p - b.p)[0]; return p ? `the ${p.name} at ${fmtPx(s, p.p)}` : 'a named high'; })()} that closes back below it.`);
    if (c.outside > 3) return no(`Price spent ${c.outside * 5} minutes above the ${c.name}. That is acceptance, not rejection.`, 'A failure inside fifteen minutes.');
    const peers = peersOf(s), refuse = peers.filter((p) => !p.sweeps.some((x) => x.name === c.name && x.side === 'buy') && p.pools.some((x) => x.name === c.name && x.side === 'buy' && x.p > p.px)), fell = (c.p - s.px) / s.A, ready = s.px < c.bar.l && fell > 0 && fell < k.chase;
    return plan(s, -1, {
      model: 'Failed run on highs', zone: [c.p - 0.35 * s.A, c.p], entry: fell > 0.8 ? c.p - 0.25 * s.A : Math.min(c.p, Math.max(s.px, c.p - 0.6 * s.A)), stop: c.ext + 0.15 * s.A, ready, bars: 9,
      thesis: `Buyers ran the ${c.name} at ${fmtPx(s, c.p)} and were back below it within ${Math.max(1, c.outside) * 5} minutes.${refuse.length ? ` ${refuse.map((p) => p.key).join(' and ')} never took the matching high.` : ''}`,
      trigger: ready ? 'Closed below the rejection bar' : `A 5-minute close below ${fmtPx(s, c.bar.l)}`, invalid: `Any trade above ${fmtPx(s, c.ext)}`,
      support: [ev('sweep.' + c.name, 'liquidity', `${c.name} run by ${fmtPx(s, c.depth)} points and rejected`, 0.55 + 0.35 * c.w), ...(c.wick > 0.45 ? [ev('sweep.wick', 'liquidity', `Upper wick is ${pct(c.wick)} of the bar`, 0.4)] : []), ...(refuse.length ? [ev('peer.divergence', 'intermarket', `${refuse.map((p) => p.key).join(' and ')} did not confirm the new high`, 0.35 + 0.25 * refuse.length)] : [])],
      parts: { 'Pool importance': [Math.round(22 * c.w), 22], 'Time above the level': [c.outside <= 1 ? 18 : 9, 18], 'Peers refuse': [s.key === 'GC' ? 6 : refuse.length * 10, 20], 'Rejection wick': [Math.round(clamp(c.wick / 0.6) * 12), 12], 'Trigger printed': [ready ? 20 : 4, 20] },
    });
  },
  COBRA(s, k) { // who is trapped? net buyers holding inventory above the market
    if (!s.flow) return no('This feed carries no signed volume, so trapped inventory cannot be measured.', 'Bid and ask volume, or a delta column in the loaded file.');
    const b = s.w.slice(-18), tot = b.reduce((x, y) => x + y.v, 0), tr = b.filter((x) => x.dl > 0.05 * x.v && x.c > s.px + 0.35 * s.A), held = tr.reduce((x, y) => x + y.dl, 0) / tot;
    const hiI = s.day.reduce((m, x, j) => (x.h > s.day[m].h ? j : m), 0), an = s.day.slice(hiI), av = an.reduce((x, y) => x + ((y.h + y.l + y.c) / 3) * (y.v || 1), 0) / an.reduce((x, y) => x + (y.v || 1), 0);
    if (tr.length < 2 || held < 0.018) return no('Recent buyers are not underwater in size. There is nobody to squeeze lower.', 'Net buying that ends up above the market.');
    if (s.flow.d6 > 0.04) return no(`Net delta over 30 minutes is still +${pct(s.flow.d6)}. Buyers are in control.`, 'Thirty-minute delta at or below zero.');
    const pivot = tr.reduce((x, y) => x + y.c * y.dl, 0) / tr.reduce((x, y) => x + y.dl, 0), top = Math.max(...tr.map((x) => x.h)), lowAv = s.px < av, ready = s.flow.d1 < -0.03 && lowAv && s.cur.c < s.cur.o;
    return plan(s, -1, {
      model: 'Trapped buyers', zone: [pivot - 0.4 * s.A, pivot], entry: Math.min(pivot, Math.max(s.px, pivot - 0.8 * s.A)), stop: Math.max(pivot + 0.6 * s.A, Math.min(top, pivot + 1.3 * s.A)) + 0.1 * s.A, ready, bars: 8,
      thesis: `${tr.length} net-buying bars closed above the market, centred on ${fmtPx(s, pivot)}. Their exits are my fuel.`,
      trigger: ready ? 'Sellers pressing: negative delta on a down close below the anchored average' : 'A down close with negative delta below the average price since the high', invalid: `A close above ${fmtPx(s, pivot + 0.6 * s.A)}, where those buyers are whole again`,
      support: [ev('flow.trapped', 'flow', `Trapped net buying equals ${(held * 100).toFixed(1)}% of recent volume`, 0.75), ...(s.flow.d6 < -0.02 ? [ev('flow.net30', 'flow', `Net delta over 30 minutes is −${Math.abs(Math.round(s.flow.d6 * 100))}%`, 0.6)] : []), ...(lowAv ? [ev('value.anchored', 'value', 'Below the average price paid since the session high', 0.5)] : [])],
      parts: { 'Trapped inventory': [Math.round(clamp(held / 0.06) * 26), 26], 'Initiative selling': [Math.round(clamp(-s.flow.d6 / 0.1) * 20), 20], 'Below anchored average': [lowAv ? 16 : 0, 16], 'Trigger printed': [ready ? 28 : 6, 28] },
    });
  },
  ECLIPSE(s, k) { // failed support first: bullish gaps that broke, sold only from premium
    const mid = s.dr ? (s.dr.h + s.dr.l) / 2 : s.px, c = [...s.g5.filter((g) => g.side > 0 && g.inv !== null && g.inv <= 24).map((g) => ({ ...g, flipped: true })), ...s.g5.filter((g) => g.side < 0 && g.inv === null && g.touch <= 1 && g.body >= k.dispBody && s.g15.some((q) => q.side < 0 && q.inv === null && q.lo <= g.hi && q.hi >= g.lo)).map((g) => ({ ...g, nested: true }))].filter((g) => g.lo >= s.px - 0.1 * s.A && g.lo - s.px < 2.5 * s.A).sort((a, b) => (b.flipped ? 1 : 0) - (a.flipped ? 1 : 0) || a.lo - b.lo)[0];
    if (!c) return no('No bullish gap has failed above price, and no bearish gap is nested in the 15-minute chart.', 'A close through a bullish gap, or a bearish gap on both timeframes.');
    if (c.hi < mid && s.s15.dir >= 0) return no(`The gap at ${fmtPx(s, c.lo)} is in the lower half of the day\u2019s range. I do not sell a discount without a 15-minute downtrend.`, 'A gap in the upper half, or 15-minute structure down.');
    const m = (c.lo + c.hi) / 2, inside = s.cur.h >= c.lo && s.px <= m, ready = inside && s.cur.c < s.cur.o;
    return plan(s, -1, {
      model: c.flipped ? 'Inverted bullish gap' : 'Gap nested in two timeframes', zone: [c.lo, m], stop: c.hi + 0.12 * s.A, ready, bars: 15,
      thesis: c.flipped ? `The bullish gap at ${fmtPx(s, c.lo)} to ${fmtPx(s, c.hi)} failed ${age(c.inv)}. Buyers who used it as support are now sellers there.` : `A bearish gap at ${fmtPx(s, c.lo)} to ${fmtPx(s, c.hi)} sits inside an open 15-minute gap.`,
      trigger: ready ? 'Retest rejected from inside the gap' : `A return to ${fmtPx(s, c.lo)} that closes down below ${fmtPx(s, m)}`, invalid: `A 5-minute close above ${fmtPx(s, c.hi)}`,
      support: [ev(`gap.${c.lo}`, 'imbalance', c.flipped ? 'Bullish gap failed on a close' : 'Bearish gap on 5 and 15 minutes', 0.75), ...(c.hi >= mid ? [ev('location.day', 'value', 'In the upper half of the day\u2019s range', 0.5)] : []), ...(s.s15.dir < 0 ? [ev('structure.15m', 'structure', '15-minute structure is down', 0.5)] : [])],
      parts: { 'Failure of support': [c.flipped ? 24 : 14, 24], 'Premium': [c.hi >= mid ? 16 : 4, 16], 'Two-timeframe agreement': [(c.nested ? 10 : 0) + (s.s15.dir < 0 ? 8 : 0), 18], 'Trigger printed': [ready ? 26 : inside ? 10 : 3, 26], 'Recency': [Math.round(clamp(1 - (c.inv ?? c.ago) / 30) * 6), 6] },
    });
  },
  KRAKEN(s, k) { // liquidation: speed, expansion and company
    const w = s.w, v3 = (s.px - w.at(-4).c) / s.A, lo40 = Math.min(...w.slice(-44, -4).map((b) => b.l)), hi = Math.max(...w.slice(-16).map((b) => b.h)), lo = Math.min(...w.slice(-10).map((b) => b.l)), leg = hi - lo, peers = peersOf(s), with_ = peers.filter((p) => p.px < p.vwap && p.px < p.w.at(-4).c);
    const broke = lo < lo40, impulse = leg / s.A;
    if (!broke) return no(`Price has not broken the last three hours\u2019 low at ${fmtPx(s, lo40)}. There is no liquidation to follow.`, `A break of ${fmtPx(s, lo40)} with range expansion.`);
    if (impulse < 2.2 || s.atrPct < 0.35) return no('The low broke without speed. Slow breaks fail too often to follow.', 'An impulse of more than 2.2 average bars with rising volatility.');
    if (s.zVwap < -k.chase * 1.25) return no(`Price is ${Math.abs(s.zVwap).toFixed(1)} deviations below VWAP. Selling here is chasing.`, 'A pullback toward VWAP.');
    const zone = [lo + 0.3 * leg, lo + 0.5 * leg], pulled = (s.px - lo) / leg, ready = pulled >= 0.22 && pulled <= 0.55 && s.cur.c < s.cur.o;
    return plan(s, -1, {
      model: 'Breakdown, first pullback', zone, entry: pulled > 0.25 && pulled < 0.55 ? s.px : lo + 0.36 * leg, stop: lo + 0.68 * leg, ready, bars: 8,
      thesis: `Price fell ${impulse.toFixed(1)} average bars and broke the three-hour low at ${fmtPx(s, lo40)}.${peers.length ? ` ${with_.length} of ${peers.length} related indices are falling with it.` : ''} I sell the first weak bounce.`,
      trigger: ready ? 'Bounce stalled: down close inside the zone' : `A bounce into ${fmtPx(s, zone[0])} to ${fmtPx(s, zone[1])} that closes down`, invalid: `A bounce of more than two thirds of the fall, above ${fmtPx(s, lo + 0.68 * leg)}`,
      support: [ev('momentum.break', 'momentum', `Three-hour low broken, impulse ${impulse.toFixed(1)} average bars`, 0.7), ...(s.atrPct > 0.7 ? [ev('volatility.expand', 'momentum', `Volatility is above ${pct(s.atrPct)} of recent readings`, 0.5)] : []), ...(v3 < -0.8 ? [ev('momentum.speed', 'momentum', `Fell ${Math.abs(v3).toFixed(1)} average bars in 15 minutes`, 0.5)] : []), ...(with_.length ? [ev('peer.breadth', 'intermarket', `${with_.map((p) => p.key).join(' and ')} below VWAP and falling`, 0.3 + 0.2 * with_.length)] : [])],
      parts: { 'Impulse': [Math.round(clamp(impulse / 5) * 24), 24], 'Volatility expansion': [Math.round(s.atrPct * 16), 16], 'Company': [s.key === 'GC' ? 6 : with_.length * 9, 18], 'Trigger printed': [ready ? 26 : 5, 26], 'Not chasing': [s.zVwap > -1.8 ? 6 : 2, 6] },
    });
  },
};
export const BULLS = ['APOLLO', 'PHOENIX', 'FALCON', 'ORION', 'HERCULES'], BEARS = ['HADES', 'VIPER', 'COBRA', 'ECLIPSE', 'KRAKEN'];
export const SPECIALISTS = [...BULLS, ...BEARS];
export const sideOf = (n) => (BULLS.includes(n) ? 1 : -1);

// What each method is allowed to look at when it argues against itself.
const FEEDS = { APOLLO: ['h', 'v'], PHOENIX: ['h', 'f'], FALCON: ['v', 'h'], ORION: ['h', 'g'], HERCULES: ['r', 'v'], HADES: ['h', 'r'], VIPER: ['h', 'r'], COBRA: ['h', 'v'], ECLIPSE: ['h', 'g'], KRAKEN: ['v', 'r'] };
const MISSING = { APOLLO: ['Weekly structure'], PHOENIX: ['Resting order book depth'], FALCON: ['True footprint: this delta is aggregated by bar'], ORION: ['Gaps on the daily chart'], HERCULES: ['Scheduled releases in the next hour'], HADES: ['Composite multi-week value'], VIPER: ['Resting order book depth'], COBRA: ['Open interest change'], ECLIPSE: ['Gaps on the daily chart'], KRAKEN: ['Cross-asset liquidation: yields, dollar, volatility index'] };
export function against(s, side, name) {
  const o = [], w = side > 0 ? 'down' : 'up', q = {
    h: () => { if (s.s60.dir === -side) o.push(ev('structure.60m', 'structure', `Hourly structure is ${w}`, 0.7)); if (s.s15.dir === -side) o.push(ev('structure.15m', 'structure', `15-minute structure is ${w}`, 0.6)); },
    v: () => { if (side * (s.px - s.vwap) < -0.2 * s.vsd) o.push(ev('value.vwap', 'value', `Price is ${Math.abs(s.zVwap).toFixed(1)} deviations ${side > 0 ? 'below' : 'above'} VWAP`, 0.5)); },
    f: () => { if (s.flow && side * s.flow.d6 < -0.05) o.push(ev('flow.net30', 'flow', `Thirty-minute delta is ${Math.round(s.flow.d6 * 100)}%`, 0.6)); },
    g: () => { const g = s.g5.find((x) => x.side === -side && x.inv === null && (side > 0 ? x.lo > s.px : x.hi < s.px) && Math.abs((side > 0 ? x.lo : x.hi) - s.px) < 2 * s.A); if (g) o.push(ev(`gap.${g.lo}`, 'imbalance', `An open ${side > 0 ? 'bearish' : 'bullish'} gap at ${fmtPx(s, g.lo)} is in the way`, 0.5)); },
    r: () => { if (side > 0 ? s.posDay > 0.9 : s.posDay < 0.1) o.push(ev('location.day', 'value', `Already at the ${side > 0 ? 'top' : 'bottom'} tenth of the day\u2019s range`, 0.5)); if (s.regime === 'balanced' && ['HERCULES', 'KRAKEN'].includes(name)) o.push(ev('regime', 'momentum', 'The regime is balanced: momentum entries do worst here', 0.6)); },
  };
  for (const f of FEEDS[name] || Object.keys(q)) q[f]();
  return o;
}

// A plan that cites no evidence is an idea, not a case.
const cited = (r) => (r.status === 'UNSUPPORTED' || r.support?.length ? r : { status: 'UNSUPPORTED', why: 'I have a level to watch but nothing has happened there yet.', needs: r.trigger });
// The complete eighteen-field assessment.
export function assess(name, s, ctx = {}) {
  const D = DESKS[s.key], side = sideOf(name), r = cited(METHODS[name](s, D.k)), con = against(s, side, name), un = r.status === 'UNSUPPORTED';
  const missing = [...MISSING[name], 'Economic calendar feed', ...(!s.hasVol ? ['Volume'] : []), ...(!s.flow && !un ? ['Signed volume'] : [])];
  const flat = Math.max(0, r.quality ? r.quality - Math.round(con.reduce((a, c) => a + c.w * 9, 0)) : 0);
  return {
    id: `${s.key}-${name}-${s.date}-${s.min}`, agent: name, desk: s.key, side, instrument: D.name, contract: ctx.contract || D.micro, at: s.t,
    fresh: { bar: s.t, source: ctx.source || 'unknown', real: !!s.real, stale: false }, session: s.session, regime: s.regime,
    status: r.status, thesis: un ? `My ${side > 0 ? 'bullish' : 'bearish'} thesis is unsupported. ${r.why}` : r.thesis, needs: r.needs || null, model: r.model || null,
    support: r.support || [], contra: con, zone: r.zone || null, entry: r.entry ?? null, kind: r.kind || null, trigger: r.trigger || r.needs, invalid: r.invalid || null, stop: r.stop ?? null, risk: r.risk ?? null,
    targets: r.targets || [], rr: r.targets?.[0]?.r ?? null, expires: un ? null : s.t + r.bars * 3e5, bars: r.bars ?? null, history: ctx.track?.[`${s.key}.${name}`] || null, missing, parts: r.parts || null, quality: un ? 0 : flat, raw: r.quality || 0,
  };
}

// What happened next. Conservative: when one bar touches both stop and target, the stop is taken.
export function resolve(bars, i, a) {
  if (!a || a.status === 'UNSUPPORTED') return null;
  const D = DESKS[a.desk], cost = ((2 * D.comm) / D.tv + 2) * D.tick / a.risk, T = a.targets[0], end = Math.min(bars.length - 1, i + a.bars), day = bars[i].d; let fill = a.kind === 'market' ? i : -1, mfe = 0, mae = 0;
  for (let j = i + 1; j <= end && fill < 0 && bars[j].d === day; j++) if (bars[j].l <= a.entry && bars[j].h >= a.entry) fill = j; else if (a.kind === 'limit' && a.side * (bars[j].c - a.stop) < 0) return { state: 'INVALIDATED', r: 0, filled: false };
  if (fill < 0) return { state: end >= bars.length - 1 && bars[end].d === day ? 'OPEN' : 'EXPIRED', r: 0, filled: false };
  const stopAt = fill + D.k.hold;
  for (let j = a.kind === 'market' ? fill + 1 : fill; j < bars.length && bars[j].d === day && j <= stopAt; j++) {
    const b = bars[j], hitS = a.side > 0 ? b.l <= a.stop : b.h >= a.stop, hitT = a.side > 0 ? b.h >= T.price : b.l <= T.price;
    mfe = Math.max(mfe, a.side * ((a.side > 0 ? b.h : b.l) - a.entry) / a.risk); mae = Math.min(mae, a.side * ((a.side > 0 ? b.l : b.h) - a.entry) / a.risk);
    if (hitS) return { state: 'STOPPED', r: -1 - cost, filled: true, bars: j - fill, mfe, mae, end: j };
    if (hitT && j > fill) return { state: 'TARGET', r: T.r - cost, filled: true, bars: j - fill, mfe, mae, end: j };
  }
  const z = Math.min(stopAt, bars.length - 1); let e = z; while (bars[e].d !== day) e--;
  if (e < stopAt && bars[e + 1] === undefined && bars[e].min !== 1015) return { state: 'OPEN', r: 0, filled: true, mfe, mae };
  return { state: 'TIMED OUT', r: (a.side * (bars[e].c - a.entry)) / a.risk - cost, filled: true, bars: e - fill, mfe, mae, end: e };
}
