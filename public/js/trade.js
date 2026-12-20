{
const { $, esc, f2, money, smoney, pct, cls, span, api, top } = BL;
const BAR_TF = [{ k: 1, n: '5s' }, { k: 3, n: '15s' }, { k: 12, n: '1m' }];

// ---- preferences remembered in this browser only ---------------------------------
const P = (() => { try { return JSON.parse(localStorage.getItem('bl.term')) || {}; } catch { return {}; } })();
P.tf ??= 0; P.sma ??= true; P.bw ??= 9; P.t1 ??= 'pos'; P.t2 ??= 'lb';
P.t = Object.assign({ type: 'MKT', qty: 1, br: true, tp: 16, sl: 8 }, P.t);
const savePrefs = () => { try { localStorage.setItem('bl.term', JSON.stringify(P)); } catch {} };

let T, comp, A = null, sock = null, board = null, league = null, px = null, rank = null;
const CB = {}, MK = {};
const tk = (c) => T.markets[c.m].tick;
const pv = (c) => c.tv / tk(c);
const M = (c) => MK[c.m];
const fp = (c, v) => (v == null ? '–' : v.toFixed(tk(c) === 0.1 ? 1 : 2));
const rt = (c, v) => +(Math.round(v / tk(c)) * tk(c)).toFixed(2);
const bid = (c) => M(c).last, ask = (c) => +(M(c).last + tk(c)).toFixed(2);
const ready = () => Object.values(MK).every((k) => k.last != null);
const sym = () => P.sym;
const pos = (s) => A?.pos.find((p) => p.sym === s);
const unreal = (s) => { const p = pos(s), c = CB[s]; return p && M(c).last != null ? (M(c).last - p.avg) * p.q * pv(c) : 0; };
const openPL = () => (A ? A.pos.reduce((x, p) => x + unreal(p.sym), 0) : 0);
const equity = () => (A ? A.bal + openPL() : 0);
const ended = () => !comp || Date.now() >= comp.ends_at;

function say(t, k) { const m = $('msg'); m.textContent = t; m.className = 'msg ' + (k || ''); }

// ---- boot ---------------------------------------------------------------------------
async function boot() {
  T = await api('/api/terminal');
  if (T.needLogin) { location.href = '/login?next=/trade'; return; }
  T.contracts.forEach((c) => (CB[c.s] = c));
  for (const m in T.markets) MK[m] = { last: null, ref: null, bars: [] };
  if (!T.comps.length) {
    top(T.user, '/trade');
    $('app').innerHTML = '<section class="none"><h1>No live event for you right now</h1><p class="mute">The weekly Index Sprint starts every Monday at 00:00 UTC and league members are entered automatically. Special events need registration.</p><p><a class="btn solid" href="/events">See events</a></p></section>';
    return;
  }
  comp = T.comps.find((c) => c.id === P.comp) || T.comps[0];
  const sel = T.comps.length > 1
    ? `<select class="compsel" id="compsel" aria-label="Event">${T.comps.map((c) => `<option value="${c.id}"${c.id === comp.id ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</select>`
    : `<div class="cmp"><b>${esc(comp.name)}</b><span>ends in <span class="num" id="cd"></span></span></div>`;
  top(T.user, '/trade', `${sel}<div class="kpi">Equity<b id="hEq" class="num">–</b></div><div class="kpi">Today<b id="hDay" class="num">–</b></div><div class="kpi">Return<b id="hRet" class="num">–</b></div><div class="kpi">Rank<b id="hRank" class="num">–</b></div>`);
  if ($('compsel')) $('compsel').onchange = (e) => { comp = T.comps.find((c) => c.id === +e.target.value); P.comp = comp.id; savePrefs(); A = null; setComp(); };
  setComp();
  connect();
  setInterval(pollBoard, 3000);
  setInterval(() => { if ($('cd')) $('cd').textContent = span(comp.ends_at - Date.now()); }, 1000);
}

function setComp() {
  if (!comp.products.includes(P.sym)) P.sym = comp.products.includes('MES') ? 'MES' : comp.products[0];
  $('watch').innerHTML = comp.products.map((s) => { const c = CB[s];
    return `<button class="wi" data-s="${s}" aria-pressed="false"><span class="s">${s}</span><span class="p num" id="w-${s}-p">–</span><span class="n">${esc(c.n)}</span><span></span><span class="num r" id="w-${s}-c"></span></button>`; }).join('');
  if (sock?.readyState === 1) sock.send(JSON.stringify({ comp: comp.id }));
  select(P.sym);
  pollBoard();
}

function select(s) {
  P.sym = s; savePrefs();
  document.querySelectorAll('.wi').forEach((b) => b.setAttribute('aria-pressed', b.dataset.s === s));
  const c = CB[s];
  $('cSym').firstChild.textContent = s; $('cName').textContent = c.n;
  px = null;
  if (sock?.readyState === 1) sock.send(JSON.stringify({ sub: c.m }));
  syncTicket(); quotes(); tables(); need();
}

// ---- live connection ------------------------------------------------------------------
let backoff = 500;
function connect() {
  sock = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  sock.onopen = () => { backoff = 500; $('conn').textContent = ''; sock.send(JSON.stringify({ comp: comp.id })); sock.send(JSON.stringify({ sub: CB[P.sym].m })); };
  sock.onclose = () => { $('conn').textContent = 'Reconnecting…'; setTimeout(connect, backoff); backoff = Math.min(backoff * 2, 8000); };
  sock.onmessage = (ev) => {
    const d = JSON.parse(ev.data);
    if (d.k === 't') {
      for (const m in d.q) {
        const [last, ref, bt, o, h, l, c, v] = d.q[m], k = MK[m];
        k.last = last; k.ref = ref;
        const lb = k.bars[k.bars.length - 1];
        if (lb && lb.t === bt) Object.assign(lb, { o, h, l, c, v });
        else if (lb && bt > lb.t) { k.bars.push({ t: bt, o, h, l, c, v }); if (k.bars.length > 2000) k.bars.splice(0, 400); }
      }
      quotes(); need();
    } else if (d.k === 'bars') { MK[d.m].bars = d.bars; need(); }
    else if (d.k === 'acct' && d.acct.comp.id === comp.id) { A = d.acct; quotes(); tables(); need(); }
  };
}

async function pollBoard() {
  const b = await api(`/api/board/${comp.id}`);
  if (b.rows) { board = b; const me = b.rows.find((r) => r.userId === T.user.id); rank = me ? `${me.rank} of ${b.rows.length}` : '–'; }
  if (P.t2 === 'lg' || !league) { const l = await api(`/api/league?d=${T.user.division}`); if (l.rows) league = l; }
  tables();
}

// ---- ticket and account panel ----------------------------------------------------------------
function syncTicket() {
  const t = P.t, c = CB[P.sym];
  document.querySelectorAll('#types button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.ty === t.type));
  document.querySelectorAll('#tfs button').forEach((b) => b.setAttribute('aria-pressed', +b.dataset.tf === P.tf));
  $('sma').setAttribute('aria-pressed', P.sma);
  t.qty = Math.min(t.qty, c.max);
  $('qty').value = t.qty; $('br').checked = t.br; $('tp').value = t.tp; $('sl').value = t.sl;
  $('tp').disabled = $('sl').disabled = !t.br;
  $('px').disabled = t.type === 'MKT'; $('px').step = tk(c);
  if (t.type === 'MKT') $('px').value = '';
  else { if (px == null && M(c).last != null) px = M(c).last; $('px').value = px == null ? '' : fp(c, px); }
  $('maxq').textContent = 'max ' + c.max;
  $('tickinfo').textContent = `tick ${fp(c, tk(c))} = $${f2(c.tv)}`;
}

function quotes() {
  if (!T || !ready()) return;
  for (const s of comp.products) {
    const c = CB[s], k = M(c), ch = (k.last - k.ref) / k.ref * 100;
    const p = $(`w-${s}-p`); if (!p) continue;
    p.textContent = fp(c, k.last);
    const e = $(`w-${s}-c`); e.textContent = pct(ch); e.className = 'num r ' + cls(ch);
  }
  const c = CB[P.sym], k = M(c), ch = k.last - k.ref, t = P.t;
  $('cLast').textContent = fp(c, k.last);
  $('cChg').textContent = `${ch >= 0 ? '+' : '−'}${fp(c, Math.abs(ch))} (${pct(ch / k.ref * 100)}) today`; $('cChg').className = 'num ' + cls(ch);
  if (t.type !== 'MKT' && px == null) { px = k.last; $('px').value = fp(c, px); }
  const lab = t.type === 'MKT' ? '' : t.type === 'LMT' ? ' limit' : ' stop';
  $('buy').firstChild.textContent = 'Buy' + lab; $('sell').firstChild.textContent = 'Sell' + lab;
  $('buyp').textContent = `${t.qty} @ ${t.type === 'MKT' ? fp(c, ask(c)) : fp(c, +px || 0)}`;
  $('sellp').textContent = `${t.qty} @ ${t.type === 'MKT' ? fp(c, bid(c)) : fp(c, +px || 0)}`;
  $('risk').textContent = t.br ? `Bracket on ${t.qty} ${c.s}: target ${smoney(t.tp * c.tv * t.qty)}, stop ${smoney(-t.sl * c.tv * t.qty)} before fees` : `No bracket. Fees $${f2(c.comm)} per contract per side.`;
  if (!A) return;
  const fin = ended(), off = fin || A.status !== 'active';
  $('buy').disabled = $('sell').disabled = off;
  $('ban').hidden = !off;
  $('ban').textContent = fin ? 'This event has finished. Final results are on the Events page.' : off ? `Trading stopped: ${A.why} reached. Restart the account to keep competing.` : '';
  const p = pos(P.sym), u = unreal(P.sym);
  $('tPos').innerHTML = p ? `<span class="${p.q > 0 ? 'up' : 'dn'}">${p.q > 0 ? 'Long' : 'Short'} ${Math.abs(p.q)}</span> @ ${fp(c, p.avg)} · <span class="${cls(u)}">${smoney(u)}</span>` : 'Flat';
  const e = equity(), op = openPL(), peak = Math.max(A.peak, e), fl = Math.min(peak - A.comp.tdd, A.comp.start_balance);
  const rd = Math.max(0, e - (A.day0 - A.comp.dll)), rdd = Math.max(0, e - fl);
  $('aBal').textContent = money(A.bal); $('aOpen').textContent = smoney(op); $('aOpen').className = 'num ' + cls(op);
  $('rDay').textContent = money(rd); $('rDD').textContent = money(rdd);
  $('mDay').style.width = Math.min(100, rd / A.comp.dll * 100) + '%'; $('mDD').style.width = Math.min(100, rdd / A.comp.tdd * 100) + '%';
  $('mDay').className = rd < A.comp.dll * 0.25 ? 'warn' : ''; $('mDD').className = rdd < A.comp.tdd * 0.25 ? 'warn' : '';
  $('rulesTxt').textContent = `Floor ${money(fl)} · max loss per day ${money(A.comp.dll)} · trailing ${money(A.comp.tdd)} · resets ${A.resets}`;
  const dp = e - A.day0, ret = (e - A.comp.start_balance) / A.comp.start_balance * 100;
  $('hEq').textContent = money(e);
  $('hDay').textContent = smoney(dp); $('hDay').className = 'num ' + cls(dp);
  $('hRet').textContent = pct(ret); $('hRet').className = 'num ' + cls(ret);
  $('hRank').textContent = rank || '–';
}

// ---- tables -------------------------------------------------------------------------------
const sideTxt = (s, long) => `<span class="${s > 0 ? 'up' : 'dn'}">${long ? (s > 0 ? 'Long' : 'Short') : s > 0 ? 'Buy' : 'Sell'}</span>`;
const hms = (t) => new Date(t).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
function tables() {
  if (!T || !comp) return;
  const tabs = (g, v) => document.querySelectorAll(`[data-g=${g}] button`).forEach((b) => b.setAttribute('aria-selected', b.dataset.t === v));
  tabs('t1', P.t1); tabs('t2', P.t2);
  document.querySelector('[data-t=pos]').textContent = `Positions ${A?.pos.length || ''}`;
  document.querySelector('[data-t=ord]').textContent = `Orders ${A?.ord.length || ''}`;
  let h = '';
  if (!A) h = '<div class="empty">Connecting to your account…</div>';
  else if (P.t1 === 'pos') {
    h = A.pos.length ? `<div class="tw"><table><thead><tr><th>Contract</th><th>Side</th><th class="r">Qty</th><th class="r">Avg</th><th class="r">Last</th><th class="r">Open P&amp;L</th><th></th></tr></thead><tbody>${A.pos.map((p) => { const c = CB[p.sym], u = unreal(p.sym);
      return `<tr><td><b>${p.sym}</b></td><td>${sideTxt(Math.sign(p.q), true)}</td><td class="r num">${Math.abs(p.q)}</td><td class="r num">${fp(c, p.avg)}</td><td class="r num">${fp(c, M(c).last)}</td><td class="r num ${cls(u)}">${smoney(u)}</td><td class="r"><button class="x" data-a="close" data-s="${p.sym}">Close</button></td></tr>`; }).join('')}</tbody></table></div>`
      : '<div class="empty">No open positions. Pick a contract and place an order from the ticket.</div>';
    const rl = A.bal - A.day0 + 0;
    h += `<div class="cap num">Balance change today after fees: <b class="${cls(rl)}">${smoney(rl)}</b> · closed trades: ${A.trades}</div>`;
  } else if (P.t1 === 'ord') {
    h = A.ord.length ? `<div class="tw"><table><thead><tr><th>Contract</th><th>Side</th><th>Type</th><th class="r">Qty</th><th class="r">Price</th><th>Role</th><th></th></tr></thead><tbody>${A.ord.map((o) => { const c = CB[o.sym];
      return `<tr><td><b>${o.sym}</b></td><td>${sideTxt(o.side)}</td><td>${o.type === 'LMT' ? 'Limit' : 'Stop'}</td><td class="r num">${o.qty}</td><td class="r num">${fp(c, o.price)}</td><td class="mute">${o.tag ? o.tag + (o.oco ? ' (OCO)' : '') : 'Entry' + (o.tp || o.sl ? ' + bracket' : '')}</td><td class="r"><button class="x" data-a="cxl" data-id="${o.id}">Cancel</button></td></tr>`; }).join('')}</tbody></table></div>`
      : '<div class="empty">No working orders.</div>';
  } else {
    h = A.fills.length ? `<div class="tw"><table><thead><tr><th>Time</th><th>Contract</th><th>Side</th><th class="r">Qty</th><th class="r">Price</th><th class="r">Realized</th><th class="r">Fees</th></tr></thead><tbody>${A.fills.map((f) => { const c = CB[f.sym];
      return `<tr><td class="num mute">${hms(f.t)}</td><td><b>${f.sym}</b></td><td>${sideTxt(f.side)}</td><td class="r num">${f.qty}</td><td class="r num">${fp(c, f.price)}</td><td class="r num ${cls(f.pnl)}">${f.pnl ? smoney(f.pnl) : '–'}</td><td class="r num mute">${money(f.comm)}</td></tr>`; }).join('')}</tbody></table></div>`
      : '<div class="empty">No fills yet.</div>';
  }
  $('p1').innerHTML = h;
  if (P.t2 === 'lb') {
    h = board ? `<div class="cap">${esc(comp.name)} · ranked by return on ${money(comp.start_balance)}. Stopped accounts drop to the bottom.</div><div class="tw"><table><thead><tr><th class="r">#</th><th>Trader</th><th class="r">Return</th><th class="r">Equity</th><th class="r">Trades</th><th>Status</th></tr></thead><tbody>${board.rows.map((r) =>
      `<tr class="${r.userId === T.user.id ? 'me' : ''}"><td class="r num">${r.rank}</td><td>${esc(r.handle)} ${r.bot ? '<span class="tag bot">bot</span>' : ''}</td><td class="r num ${cls(r.ret)}">${pct(r.ret)}</td><td class="r num">${money(r.equity)}</td><td class="r num">${r.trades ?? '–'}</td><td>${r.status === 'active' ? '<span class="mute">Active</span>' : '<span class="tag dn">Stopped</span>'}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">Loading…</div>';
  } else {
    h = league ? `<div class="cap">${esc(league.divisionName)} division · ${esc(league.season.name)}, week ${league.season.week} of ${league.season.weeks}. This week's points are projected from the live sprint.</div><div class="tw"><table><thead><tr><th class="r">#</th><th>Trader</th><th class="r">Banked</th><th class="r">This week</th><th class="r">Total</th><th>Zone</th></tr></thead><tbody>${league.rows.map((r) =>
      `<tr class="${r.userId === T.user.id ? 'me' : ''}"><td class="r num">${r.rank}</td><td>${esc(r.handle)} ${r.bot ? '<span class="tag bot">bot</span>' : ''}</td><td class="r num">${r.banked}</td><td class="r num">${r.live ?? '–'}</td><td class="r num"><b>${r.total}</b></td><td>${r.zone === 'up' ? '<span class="tag up">Promotion</span>' : r.zone === 'down' ? '<span class="tag dn">Relegation</span>' : ''}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">Loading…</div>';
  }
  $('p2').innerHTML = h;
}

// ---- actions ---------------------------------------------------------------------------------
async function send(path, body) {
  const r = await api(path, { comp: comp.id, ...body });
  if (r.needLogin) { location.href = '/login?next=/trade'; return; }
  say(r.msg || (r.ok ? 'Done.' : 'Something went wrong.'), r.ok ? (/· −/.test(r.msg) ? 'dn' : 'up') : 'dn');
  if (r.acct) { A = r.acct; quotes(); tables(); need(); }
}
async function submit(side) {
  const t = P.t, c = CB[P.sym];
  const body = { sym: c.s, side, type: t.type, qty: t.qty, tp: t.br ? t.tp : null, sl: t.br ? t.sl : null };
  if (t.type !== 'MKT') body.price = rt(c, +px);
  $('buy').disabled = $('sell').disabled = true;
  await send('/api/order', body);
  quotes();
}
function act(e) {
  const b = e.target.closest('[data-a]');
  if (!b) return;
  if (b.dataset.a === 'close') send('/api/flatten', { sym: b.dataset.s });
  if (b.dataset.a === 'cxl') send('/api/cancel', { id: +b.dataset.id });
}
['p1', 'p2'].forEach((id) => { $(id).addEventListener('pointerdown', (e) => { if (e.button === 0) act(e); }); $(id).addEventListener('click', (e) => { if (e.detail === 0) act(e); }); });
document.querySelectorAll('.tabs').forEach((t) => t.addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; P[t.dataset.g] = b.dataset.t; savePrefs(); tables(); if (b.dataset.t === 'lg') pollBoard(); }));
$('watch').addEventListener('click', (e) => { const b = e.target.closest('.wi'); if (b) select(b.dataset.s); });
$('tfs').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; P.tf = +b.dataset.tf; savePrefs(); syncTicket(); need(); });
$('sma').onclick = () => { P.sma = !P.sma; savePrefs(); syncTicket(); need(); };
$('types').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; P.t.type = b.dataset.ty; px = null; savePrefs(); syncTicket(); quotes(); });
const setQ = (q) => { P.t.qty = Math.max(1, Math.min(CB[P.sym].max, Math.round(q) || 1)); $('qty').value = P.t.qty; savePrefs(); quotes(); };
$('qm').onclick = () => setQ(P.t.qty - 1); $('qp').onclick = () => setQ(P.t.qty + 1); $('qty').onchange = (e) => setQ(+e.target.value);
$('px').oninput = (e) => { px = +e.target.value; quotes(); };
$('br').onchange = (e) => { P.t.br = e.target.checked; savePrefs(); syncTicket(); quotes(); };
$('tp').onchange = (e) => { P.t.tp = Math.max(1, Math.round(+e.target.value) || 1); savePrefs(); syncTicket(); quotes(); };
$('sl').onchange = (e) => { P.t.sl = Math.max(1, Math.round(+e.target.value) || 1); savePrefs(); syncTicket(); quotes(); };
$('buy').onclick = () => submit(1); $('sell').onclick = () => submit(-1);
$('flat').onclick = () => send('/api/flatten', { sym: P.sym });
$('cxl').onclick = () => send('/api/cancel', { sym: P.sym });
let armed = 0;
$('reset').onclick = () => {
  if (Date.now() - armed > 4000) { armed = Date.now(); $('reset').textContent = 'Click again to restart (counts as a reset)'; setTimeout(() => ($('reset').textContent = 'Restart account'), 4000); return; }
  armed = 0; $('reset').textContent = 'Restart account'; send('/api/reset', {});
};
document.addEventListener('keydown', (e) => { if (e.target.closest('input,select')) return; if (e.key === '+' || e.key === '=') zoom(1.25); if (e.key === '-') zoom(0.8); });

// ---- chart ------------------------------------------------------------------------------------
const cv = $('cv'), cx = cv.getContext('2d');
let hover = null, req = false;
const need = () => { if (!req) { req = true; requestAnimationFrame(() => { req = false; draw(); }); } };
const colors = () => { const o = {}; ['ink', 'mute', 'line', 'up', 'dn', 'bg', 'acc'].forEach((k) => (o[k] = getComputedStyle($('k-' + k)).color)); return o; };
const nice = (x) => { const e = 10 ** Math.floor(Math.log10(x)), f = x / e; return (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * e; };
function agg(bars) {
  const k = BAR_TF[P.tf].k; if (k === 1) return bars;
  const out = [], step = T.bar * k;
  for (const x of bars) { const t = Math.floor(x.t / step) * step, l = out[out.length - 1];
    if (l && l.t === t) { l.h = Math.max(l.h, x.h); l.l = Math.min(l.l, x.l); l.c = x.c; l.v += x.v; } else out.push({ t, o: x.o, h: x.h, l: x.l, c: x.c, v: x.v }); }
  return out;
}
const hhmm = (t, s) => { const d = new Date(t), p = (n) => String(n).padStart(2, '0'); return p(d.getHours()) + ':' + p(d.getMinutes()) + (s ? ':' + p(d.getSeconds()) : ''); };
function draw() {
  if (!T || !P.sym || !CB[P.sym]) return;
  const W = cv.clientWidth, H = cv.clientHeight; if (!W || !H) return;
  const dpr = devicePixelRatio || 1;
  if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
  cx.setTransform(dpr, 0, 0, dpr, 0, 0); cx.clearRect(0, 0, W, H);
  const K = colors(), c = CB[P.sym], all = agg(M(c).bars);
  if (!all.length) return;
  const AX = W < 520 ? 64 : 78, TB = 26, pw = W - AX, ph = H - TB, vh = Math.round(ph * 0.14), prH = ph - vh - 6, bw = P.bw;
  const n = Math.max(10, Math.floor(pw / bw) - 4), vis = all.slice(-n), off = all.length - vis.length;
  let hi = -Infinity, lo = Infinity; for (const b of vis) { if (b.h > hi) hi = b.h; if (b.l < lo) lo = b.l; }
  const span0 = hi - lo || tk(c) * 8, mid = (hi + lo) / 2, p = pos(P.sym), mine = (A?.ord || []).filter((o) => o.sym === P.sym);
  [...mine.map((o) => o.price), p ? p.avg : null].forEach((v) => { if (v != null && Math.abs(v - mid) < span0 * 1.6) { hi = Math.max(hi, v); lo = Math.min(lo, v); } });
  const pad = (hi - lo) * 0.08 || tk(c) * 4; hi += pad; lo -= pad;
  const y = (v) => 10 + (hi - v) / (hi - lo) * (prH - 20), X = (i) => i * bw + bw / 2;
  const ln = (a, b, c2, d) => { cx.beginPath(); cx.moveTo(a, b); cx.lineTo(c2, d); cx.stroke(); };
  cx.font = '13px Inter,system-ui,sans-serif'; cx.textBaseline = 'middle'; cx.lineWidth = 1;
  const st = Math.max(tk(c), nice((hi - lo) / Math.max(3, prH / 58)));
  const tagYs = [...mine.map((o) => o.price), p ? p.avg : null, all[all.length - 1].c].filter((v) => v != null).map(y);
  for (let v = Math.ceil(lo / st) * st; v <= hi; v += st) { const yy = Math.round(y(v)) + 0.5; cx.strokeStyle = K.line; ln(0, yy, pw, yy);
    if (tagYs.some((t) => Math.abs(t - yy) < 18)) continue; cx.fillStyle = K.mute; cx.textAlign = 'left'; cx.fillText(fp(c, v), pw + 8, yy); }
  cx.strokeStyle = K.line; ln(pw + 0.5, 0, pw + 0.5, H); ln(0, ph + 0.5, W, ph + 0.5);
  let vmax = 1; for (const b of vis) vmax = Math.max(vmax, b.v);
  cx.globalAlpha = 0.32; vis.forEach((b, i) => { cx.fillStyle = b.c >= b.o ? K.up : K.dn; const h = b.v / vmax * vh; cx.fillRect(X(i) - bw * 0.35, ph - h, Math.max(1, bw * 0.7), h); }); cx.globalAlpha = 1;
  vis.forEach((b, i) => { cx.strokeStyle = cx.fillStyle = b.c >= b.o ? K.up : K.dn; const xx = Math.round(X(i)) + 0.5; ln(xx, y(b.h), xx, y(b.l));
    cx.fillRect(X(i) - bw * 0.35, Math.min(y(b.o), y(b.c)), Math.max(1, bw * 0.7), Math.max(1, Math.abs(y(b.o) - y(b.c)))); });
  if (P.sma) { cx.strokeStyle = K.ink; cx.globalAlpha = 0.5; cx.lineWidth = 1.5; cx.beginPath(); let on = false;
    vis.forEach((b, i) => { const j = off + i; if (j < 19) return; let s = 0; for (let q = j - 19; q <= j; q++) s += all[q].c; const yy = y(s / 20); on ? cx.lineTo(X(i), yy) : cx.moveTo(X(i), yy); on = true; });
    cx.stroke(); cx.globalAlpha = 1; cx.lineWidth = 1; }
  const every = Math.max(1, Math.ceil((W < 520 ? 120 : 96) / bw)); cx.fillStyle = K.mute; cx.textAlign = 'center';
  vis.forEach((b, i) => { if ((off + i) % every) return; const xx = X(i); if (xx < 30 || xx > pw - 30) return; cx.fillText(hhmm(b.t, P.tf < 2), xx, ph + TB / 2); });
  const tag = (v, bg, txt) => { const yy = Math.round(y(v)); cx.fillStyle = bg; cx.fillRect(pw + 1, yy - 10, AX - 1, 20); cx.fillStyle = '#fff'; cx.textAlign = 'left'; cx.fillText(txt, pw + 8, yy); };
  const used = [];
  const hline = (v, color, bg, label, dash) => {
    if (v < lo || v > hi) return;
    const yy = Math.round(y(v)) + 0.5; cx.strokeStyle = color; cx.setLineDash(dash); ln(0, yy, pw, yy); cx.setLineDash([]);
    if (label) { cx.font = '600 13px Inter,system-ui,sans-serif'; const w = cx.measureText(label).width + 14; let x0 = pw - w - 8;
      for (const u of used) if (Math.abs(u.y - yy) < 23 && x0 < u.x + u.w + 6 && x0 + w > u.x - 6) x0 = u.x - w - 8;
      used.push({ x: x0, y: yy, w }); cx.fillStyle = bg; cx.fillRect(x0, yy - 11, w, 22); cx.fillStyle = '#fff'; cx.textAlign = 'left'; cx.fillText(label, x0 + 7, yy); cx.font = '13px Inter,system-ui,sans-serif'; }
    tag(v, bg, fp(c, v));
  };
  if (p) hline(p.avg, K.acc, '#2146f0', `${p.q > 0 ? 'Long' : 'Short'} ${Math.abs(p.q)} · ${smoney(unreal(P.sym))}`, []);
  mine.forEach((o) => hline(o.price, o.side > 0 ? K.up : K.dn, o.side > 0 ? '#0a8a5b' : '#cf2e3b', o.tag ? `${o.tag} ${o.qty}` : `${o.side > 0 ? 'Buy' : 'Sell'} ${o.type === 'LMT' ? 'limit' : 'stop'} ${o.qty}`, [6, 4]));
  const lb = vis[vis.length - 1]; { const u = lb.c >= lb.o; hline(lb.c, u ? K.up : K.dn, u ? '#0a8a5b' : '#cf2e3b', '', [2, 3]); }
  let hb = lb;
  if (hover && hover.x < pw && hover.y < ph) {
    const i = Math.min(vis.length - 1, Math.max(0, Math.floor(hover.x / bw))); hb = vis[i] || lb;
    cx.strokeStyle = K.mute; cx.setLineDash([3, 3]); ln(Math.round(X(i)) + 0.5, 0, Math.round(X(i)) + 0.5, ph); ln(0, Math.round(hover.y) + 0.5, pw, Math.round(hover.y) + 0.5); cx.setLineDash([]);
    if (hover.y < prH) { const v = hi - (hover.y - 10) / (prH - 20) * (hi - lo); cx.fillStyle = K.ink; cx.fillRect(pw + 1, hover.y - 10, AX - 1, 20); cx.fillStyle = K.bg; cx.textAlign = 'left'; cx.fillText(fp(c, rt(c, v)), pw + 8, hover.y); }
    const s = hhmm(hb.t, P.tf < 2), w = cx.measureText(s).width + 14; cx.fillStyle = K.ink; cx.fillRect(X(i) - w / 2, ph + 3, w, 20); cx.fillStyle = K.bg; cx.textAlign = 'center'; cx.fillText(s, X(i), ph + 13);
  }
  const ch = hb.c - hb.o;
  $('ohlc').innerHTML = `${BAR_TF[P.tf].n} · O <b>${fp(c, hb.o)}</b> H <b>${fp(c, hb.h)}</b> L <b>${fp(c, hb.l)}</b> C <b class="${cls(ch)}">${fp(c, hb.c)}</b> · Vol <b>${hb.v}</b>`;
}
cv.addEventListener('pointermove', (e) => { const r = cv.getBoundingClientRect(); hover = { x: e.clientX - r.left, y: e.clientY - r.top }; need(); });
cv.addEventListener('pointerleave', () => { hover = null; need(); });
cv.addEventListener('wheel', (e) => { e.preventDefault(); zoom(e.deltaY > 0 ? 0.88 : 1.14); }, { passive: false });
const zoom = (f) => { P.bw = Math.min(28, Math.max(3, P.bw * f)); savePrefs(); need(); };
$('zi').onclick = () => zoom(1.25); $('zo').onclick = () => zoom(0.8);
const chartRO = new ResizeObserver(need); chartRO.observe($('fig'));
document.fonts?.ready?.then(need);
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', need);

boot();
}
