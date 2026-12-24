// Flow page: command line, order-flow workspace, trading ticket.
import { Store, imbalance, parseCommand, FUNCTIONS } from './core.js';
import { Chart, short } from './chart.js';
import { CRYPTO, simFeed, coinbaseFeed } from './feeds.js';
import { renderScreen } from './screens.js';

const { $, esc, api, top, smoney, cls } = window.BL;
const SIMS = ['ES', 'NQ', 'CL', 'GC'];
const MARKETS = [...SIMS, ...Object.keys(CRYPTO)];
const P = (() => { try { return JSON.parse(localStorage.blFlow) || {}; } catch { return {}; } })();
const save = () => { try { localStorage.blFlow = JSON.stringify(P); } catch { /* private mode */ } };

const chart = new Chart($('cv'));
chart.span = P.span || 120000; chart.contrast = P.contrast ?? 0.5; chart.minBubble = P.bubble ?? 0.2; chart.mode = P.mode === 'foot' ? 'foot' : 'heat';
let market = null, store = null, crypto = null, dirty = true, playing = false, acct = null, T = null, comp = null, sym = null, cleanup = null, view = null;
const quotes = {}; // simulated markets: { last, ref }

// ---- feeds -----------------------------------------------------------------------
const onState = (s) => { $('state').textContent = s; };
const sinks = {
  onReset: (tick) => { store = new Store(tick); chart.setStore(store); playing = false; dirty = true; seen = -1; },
  onCol: (t, bb, ba, lo, s, tr, live, exact) => { if (!store) return; store.add(t, bb, ba, lo, s, tr, live, exact); dirty = true; },
  onState,
};
const sim = simFeed({
  ...sinks,
  onQuotes: (m) => { for (const k in m.q) { const [last, ref, , , , , , ] = m.q[k]; quotes[k] = { last, ref }; } },
  onAccount: (a) => { acct = a; drawAccount(); dirty = true; },
});

function show(m) {
  if (market === m) return;
  market = m; P.market = m; save();
  crypto?.stop(); crypto = null; store = null; chart.setStore(null); dirty = true; seen = -1;
  $('alerts').innerHTML = $('tape').innerHTML = ''; $('last').textContent = '–';
  const real = !!CRYPTO[m];
  sim.show(real ? null : m);
  if (real) crypto = coinbaseFeed(CRYPTO[m], sinks); else onState('Loading order flow…');
  $('src').textContent = real ? `${CRYPTO[m]} · live from Coinbase` : `${m} · simulated market`;
  $('about').textContent = real
    ? 'Real public order book and trades from Coinbase Exchange, streamed straight to your browser. History starts when you open the market. Nearby prices are grouped into levels.'
    : 'The market, its depth and its trades are simulated by Blackline. Depth is drawn around the price and never steers it, so it gives no edge in competitions.';
  document.querySelectorAll('#mkts button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.m === m));
  ticket();
}

// ---- drawing loop ------------------------------------------------------------------
let before = 0, seen = -1, lastSide = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(250, now - before); before = now;
  if (view !== 'FLOW' || document.hidden) return;
  if (playing && store) {
    chart.end += dt * +$('speed').value; dirty = true;
    if (chart.end >= chart.now()) goLive();
  }
  if (!dirty) return;
  dirty = false;
  chart.draw(); tip();
  if (now - lastSide > 200) { lastSide = now; side(); } else later();
}
let timer = 0;
const later = () => { if (!timer) timer = setTimeout(() => { timer = 0; side(); }, 220); };

const set = (id, v) => { if ($(id).textContent !== v) $(id).textContent = v; };
const price = (p) => p.toLocaleString('en-US', { minimumFractionDigits: chart.dp || 2, maximumFractionDigits: chart.dp || 2 }); // real price, never the grouped level
const clock = (t) => new Date(t).toLocaleTimeString([], { hour12: false });
const sizeText = (e) => ({
  'Large print': `${short(e.info.q)} in one trade`, Sweep: `${short(e.info.q)} through ${e.info.levels} levels`,
  Iceberg: `${short(e.info.q || 0)} traded, only ${short(e.info.shown || 0)} ever shown`,
  Absorption: `${short(e.info.q)} net ${e.side > 0 ? 'selling' : 'buying'} without moving the price`, 'Pulled order': `${short(e.info.q)} cancelled, not traded`,
}[e.type]);
const sideWord = (e) => (e.type === 'Sweep' || e.type === 'Large print' ? (e.side > 0 ? 'buyer' : 'seller') : e.side > 0 ? 'bid' : 'ask');

function side() {
  if (!store?.last) return;
  const t1 = chart.t1(), c = store.colAt(t1);
  if (!c || !chart.fmt) return;
  const min = store.tradesIn(t1 - 60000, t1 + 1), tape = store.tradesIn(t1 - 120000, t1 + 1), lt = tape[tape.length - 1];
  set('last', price(lt ? lt.px : c.bid));
  set('sSpread', (c.ask - c.bid).toFixed(chart.dp || 2));
  set('sImb', Math.round(imbalance(c) * 100) + '%');
  const d = min.reduce((s, x) => s + x.side * x.q, 0);
  set('sDelta', (d < 0 ? '−' : '+') + short(Math.abs(d))); $('sDelta').className = 'num ' + (d > 0 ? 'up' : d < 0 ? 'dn' : '');
  set('sRate', String(min.length));
  const big = store.det.big;
  $('tape').innerHTML = tape.slice(-60).reverse().map((x) => `<li class="${x.q > big ? 'big' : ''}"><span class="mute">${clock(x.t)}</span><span>${price(x.px)}</span><span>${short(x.q)}</span><span class="${x.side > 0 ? 'up' : 'dn'}">${x.side > 0 ? 'Buy' : 'Sell'}</span></li>`).join('');
  const ev = store.events.filter((e) => e.t <= t1), stamp = ev.length ? ev[ev.length - 1].t + ev.length : 0;
  if (stamp !== seen) {
    seen = stamp;
    $('alerts').innerHTML = ev.slice(-40).reverse().map((e) => `<li><button data-t="${e.t}" data-i="${e.i}"><b>${e.type}, ${sideWord(e)}</b><span>${chart.fmt(e.i)}</span><small>${clock(e.t)} · ${sizeText(e)}</small></button></li>`).join('') || '<li class="mute">None yet. Alerts need a minute or so to learn what is normal here.</li>';
  }
  $('live').disabled = chart.end === null;
  set('play', playing ? 'Pause' : 'Replay');
  $('follow').classList.toggle('on', chart.follow); $('follow').setAttribute('aria-pressed', chart.follow);
}

function tip() {
  const el = $('tip'), p = drag ? null : chart.probe();
  el.hidden = !p;
  if (!p) return;
  let h = `<b>${chart.fmt(p.i)}</b><div>${clock(p.t)}</div>`;
  if (p.flag) h = `<b>${p.flag.type}, ${sideWord(p.flag)}</b><div>${sizeText(p.flag)}</div>`;
  else {
    if (p.size) h += `<div><b>${short(p.size)}</b> resting on the ${p.side}</div>`;
    if (p.bubble) h += `<div><b>${short(p.bubble.buy)}</b> bought · <b>${short(p.bubble.sell)}</b> sold</div>`;
    const o = armed() && aim(p.i); if (o) h += `<div>Click: <b>${o.text}</b></div>`;
  }
  el.innerHTML = h;
  const { x, y } = chart.hover, w = el.offsetWidth, hh = el.offsetHeight;
  el.style.left = (x + 16 + w > chart.pw ? x - w - 14 : x + 16) + 'px'; el.style.top = Math.max(4, Math.min(chart.ph - hh - 4, y - hh / 2)) + 'px';
}

// ---- chart controls -------------------------------------------------------------------
const redraw = () => { dirty = true; };
function goLive() { chart.end = null; playing = false; redraw(); }
function moveTo(t) {
  if (!store?.last) return;
  const first = store.cols[0].t + Math.min(chart.span * 0.3, 10000);
  chart.end = t >= chart.now() ? null : Math.max(Math.min(first, chart.now()), t);
  if (chart.end === null) playing = false;
  redraw();
}
const back = () => { playing = false; moveTo(chart.t1() - 30000); };
function play() {
  if (!store?.last) return;
  if (playing) { playing = false; redraw(); return; }
  if (chart.end === null) moveTo(chart.now() - chart.span);
  playing = chart.end !== null; redraw();
}
function setSpan(ms) {
  chart.span = Math.max(15000, Math.min(1800000, ms)); P.span = chart.span; save(); redraw();
  document.querySelectorAll('#spans button').forEach((b) => b.setAttribute('aria-pressed', +b.dataset.s * 1000 === chart.span));
}
function setMode(m) {
  chart.mode = P.mode = m; save(); redraw();
  document.querySelectorAll('#mode button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.m === m));
  $('ctL').hidden = $('bbL').hidden = $('lgHeat').hidden = $('lgVwap').hidden = m === 'foot'; $('lgPoc').hidden = m !== 'foot';
}
const zoom = (f) => { chart.setLevels(chart.levels * f); redraw(); };
const follow = () => { chart.follow = !chart.follow; redraw(); };

$('mkts').innerHTML = MARKETS.map((m) => `<button data-m="${m}" aria-pressed="false">${m}</button>`).join('');
$('mkts').onclick = (e) => { const m = e.target.dataset.m; if (m) go({ fn: 'FLOW', sym: m }); };
$('mode').onclick = (e) => { if (e.target.dataset.m) setMode(e.target.dataset.m); };
$('spans').onclick = (e) => { if (e.target.dataset.s) setSpan(e.target.dataset.s * 1000); };
$('zin').onclick = () => zoom(0.75); $('zout').onclick = () => zoom(1.33);
$('contrast').value = chart.contrast; $('bubble').value = chart.minBubble;
$('contrast').oninput = (e) => { chart.contrast = P.contrast = +e.target.value; save(); redraw(); };
$('bubble').oninput = (e) => { chart.minBubble = P.bubble = +e.target.value; save(); redraw(); };
$('follow').onclick = follow; $('back').onclick = back; $('play').onclick = play; $('live').onclick = goLive;
$('alerts').onclick = (e) => {
  const b = e.target.closest('button'); if (!b) return;
  playing = false; chart.follow = false; chart.center = +b.dataset.i; moveTo(+b.dataset.t + chart.span * 0.25);
};

const cv = $('cv');
let drag = null;
const at = (e) => { const r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
cv.onpointerdown = (e) => { if (!store?.last || e.button) return; cv.setPointerCapture(e.pointerId); const p = at(e); drag = { ...p, t: chart.t1(), c: chart.center, moved: false }; };
cv.onpointermove = (e) => {
  const p = at(e); chart.hover = p;
  if (drag) {
    const dx = p.x - drag.x, dy = p.y - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 5) return;
    drag.moved = true; playing = false;
    if (Math.abs(dy) > 12 || !chart.follow) { chart.follow = false; chart.center = drag.c + dy / chart.rowH; }
    moveTo(drag.t - (dx / chart.pw) * chart.span);
  }
  redraw();
};
cv.onpointerup = (e) => { const d = drag; drag = null; if (d && !d.moved) clickTrade(at(e)); redraw(); };
cv.onpointercancel = () => { drag = null; };
cv.onpointerleave = () => { chart.hover = null; redraw(); };
cv.addEventListener('wheel', (e) => { e.preventDefault(); const f = e.deltaY > 0 ? 1.15 : 0.87; if (e.shiftKey || e.ctrlKey) setSpan(chart.span * f); else zoom(f); }, { passive: false });
new ResizeObserver(redraw).observe(cv);

document.addEventListener('keydown', (e) => {
  const typing = /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName);
  if ((e.key === 'k' && (e.ctrlKey || e.metaKey)) || (e.key === '/' && !typing)) { e.preventDefault(); $('q').focus(); $('q').select(); return; }
  if (e.key === 'Escape' && e.target === $('q')) { $('q').blur(); return; }
  if (typing || view !== 'FLOW' || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === ' ' && e.target.tagName === 'BUTTON') return; // space still presses a focused button
  const k = { ' ': play, l: goLive, f: follow, h: () => setMode(chart.mode === 'heat' ? 'foot' : 'heat'), '+': () => zoom(0.75), '=': () => zoom(0.75), '-': () => zoom(1.33), ArrowLeft: back, ArrowRight: () => moveTo(chart.t1() + 10000) }[e.key];
  if (k) { e.preventDefault(); k(); }
});

// ---- trading the simulated markets ----------------------------------------------------
const CB = () => Object.fromEntries((T?.contracts || []).map((c) => [c.s, c]));
const armed = () => !!$('arm')?.checked && !$('buy').disabled;
function ticket() {
  const box = $('ticket');
  sym = null; drawAccount();
  if (CRYPTO[market]) { box.innerHTML = '<h2>Trade</h2><p class="note">Coinbase markets are view only. Orders are for simulated Blackline events.</p>'; return; }
  if (!T) { box.innerHTML = '<h2>Trade</h2><p class="note">Loading your account…</p>'; return; }
  if (T.needLogin) { box.innerHTML = '<h2>Trade</h2><p class="note"><a href="/login?next=/flow">Log in</a> to trade this market from the chart.</p>'; return; }
  const list = comp ? T.contracts.filter((c) => c.m === market && comp.products.includes(c.s)) : [];
  if (!list.length) { box.innerHTML = `<h2>Trade</h2><p class="note">${comp ? `${market} is not traded in ${esc(comp.name)}.` : 'You are not in a live event.'} <a href="/events">See events</a></p>`; return; }
  sym = (list.find((c) => c.s === P.sym) || list.find((c) => c.s.startsWith('M')) || list[0]).s;
  box.innerHTML = `<div class="tk"><select id="sym" aria-label="Contract">${list.map((c) => `<option${c.s === sym ? ' selected' : ''}>${c.s}</option>`).join('')}</select>
    <input id="qty" type="number" min="1" step="1" value="1" aria-label="Quantity">
    <div class="bs2"><button class="go buy" id="buy">Buy market</button><button class="go sell" id="sell">Sell market</button></div>
    <label class="arm"><input type="checkbox" id="arm">Click the chart to place limit orders</label>
    <div class="wide"><span id="posn" class="num"></span><span><button class="x" id="cxl">Cancel all</button> <button class="x" id="flat">Close</button></span></div></div><p class="tmsg" id="tmsg" role="status"></p>`;
  $('sym').onchange = (e) => { sym = P.sym = e.target.value; save(); drawAccount(); };
  $('buy').onclick = () => send('/api/order', { sym, side: 1, type: 'MKT', qty: +$('qty').value });
  $('sell').onclick = () => send('/api/order', { sym, side: -1, type: 'MKT', qty: +$('qty').value });
  $('cxl').onclick = () => send('/api/cancel', { sym }); $('flat').onclick = () => send('/api/flatten', { sym });
  drawAccount();
}
async function send(path, body) {
  const m = $('tmsg');
  $('buy').disabled = $('sell').disabled = true;
  try {
    const r = await api(path, { ...body, comp: comp.id });
    if (r.acct) acct = r.acct;
    m.textContent = r.msg || ''; m.className = 'tmsg ' + (r.ok ? '' : 'dn');
  } catch { m.textContent = 'No connection. The order may not have been placed; check your position.'; m.className = 'tmsg dn'; }
  drawAccount(); redraw();
}
function drawAccount() {
  const mine = (s) => CB()[s]?.m === market;
  chart.orders = acct ? acct.ord.filter((o) => mine(o.sym)) : [];
  chart.pos = acct ? acct.pos.filter((p) => mine(p.sym)) : [];
  if (!sym || !$('posn')) return;
  $('buy').disabled = $('sell').disabled = !acct || acct.status !== 'active';
  const p = acct?.pos.find((x) => x.sym === sym), c = CB()[sym], q = quotes[market];
  if (acct && acct.status !== 'active') { $('posn').textContent = 'Account stopped'; return; }
  if (!p || !q) { $('posn').textContent = 'Flat'; return; }
  const pl = (q.last - p.avg) * p.q * (c.tv / T.markets[c.m].tick);
  $('posn').innerHTML = `${p.q > 0 ? 'Long' : 'Short'} ${Math.abs(p.q)} <b class="${cls(pl)}">${smoney(pl)}</b>`;
}
setInterval(() => { if (view === 'FLOW' && acct) drawAccount(); }, 500);
// Below the ask a click means buy limit, above the bid a sell limit; never one that fills at once.
function aim(i) {
  const c = store?.last;
  if (!c || chart.end !== null || !sym) return null;
  const s = i <= c.bb ? 1 : i >= c.ba ? -1 : 0, qty = +$('qty').value;
  return s && { side: s, qty, price: +(i * store.tick).toFixed(chart.dp), text: `${s > 0 ? 'buy' : 'sell'} ${qty} ${sym} limit ${chart.fmt(i)}` };
}
function clickTrade(p) {
  if (!armed() || p.x > chart.pw || p.y > chart.ph) return;
  const o = aim(chart.levelAt(p.y));
  if (o) send('/api/order', { sym, side: o.side, type: 'LMT', qty: o.qty, price: o.price });
  else if (chart.end !== null) { $('tmsg').textContent = 'You are in replay. Press Live to place orders.'; $('tmsg').className = 'tmsg dn'; }
}

// ---- navigation ---------------------------------------------------------------------------
$('cmds').innerHTML = [...MARKETS.map((m) => `<option value="${m} FLOW">`), ...['MON', 'MOV', 'YC', 'NEWS', 'HELP'].map((f) => `<option value="${f}">${FUNCTIONS[f]}</option>`), '<option value="AAPL DES">', '<option value="AAPL FA">'].join('');
$('fns').innerHTML = [['FLOW', 'Order flow'], ['MON', 'Monitor'], ['MOV', 'Movers'], ['YC', 'Yields'], ['NEWS', 'News'], ['HELP', 'Help']].map(([f, n]) => `<button type="button" data-f="${f}">${n}</button>`).join('');
$('fns').onclick = (e) => { if (e.target.dataset.f) go({ fn: e.target.dataset.f, sym: null }); };
$('cmd').onsubmit = (e) => {
  e.preventDefault();
  const r = parseCommand($('q').value, MARKETS);
  $('cmdErr').textContent = r.err || '';
  if (!r.err) { $('q').value = ''; $('q').blur(); go(r); }
};
function go(r, push = true) {
  if (r.fn === 'FLOW' && !r.sym) r = { fn: 'FLOW', sym: market || (MARKETS.includes(P.market) ? P.market : 'ES') };
  $('cmdErr').textContent = '';
  const hash = '#' + (r.sym ? r.sym + '/' : '') + r.fn;
  if (push && location.hash !== hash) history.pushState(null, '', hash);
  cleanup?.(); cleanup = null; view = r.fn;
  document.title = `${r.sym ? r.sym + ' ' : ''}${r.fn} · Blackline`;
  document.querySelectorAll('#fns button').forEach((b) => b.setAttribute('aria-current', b.dataset.f === r.fn));
  $('flow').hidden = r.fn !== 'FLOW'; $('screen').hidden = r.fn === 'FLOW';
  if (r.fn === 'FLOW') { show(r.sym); redraw(); } else cleanup = renderScreen($('screen'), r, { go, quotes, SIMS });
}
function fromHash() {
  const h = decodeURIComponent(location.hash.slice(1)).replace('/', ' ');
  const r = h ? parseCommand(h, MARKETS) : { fn: 'FLOW', sym: null };
  go(r.err ? { fn: 'FLOW', sym: null } : r, false);
}
window.addEventListener('popstate', fromHash);

setMode(chart.mode); setSpan(chart.span); fromHash(); requestAnimationFrame(frame);
top(null, '/flow');
(async () => {
  T = await api('/api/terminal').catch(() => ({ needLogin: true }));
  if (!T.needLogin) { top(T.user, '/flow'); comp = T.comps[0] || null; if (comp) sim.account(comp.id); }
  ticket();
})();
