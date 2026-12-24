// Research screens: monitor, company, financials, movers, yields, news, help.
import { FUNCTIONS } from './core.js';
import { CRYPTO, coinbaseTickers } from './feeds.js';

const { esc, api, f2, pct, cls } = window.BL;
const NAMES = { ES: 'S&P 500', NQ: 'Nasdaq-100', CL: 'WTI Crude Oil', GC: 'Gold', BTC: 'Bitcoin', ETH: 'Ether', SOL: 'Solana' };
const num = (v) => (typeof v === 'number' && isFinite(v) ? v : null);
const n2 = (v, d = 2) => (num(v) === null ? '–' : f2(v, d).replace('-', '−'));
const chg = (v) => (num(v) === null ? '–' : `<span class="${cls(v)}">${pct(v)}</span>`);
const big = (v) => { if (num(v) === null) return '–'; const a = Math.abs(v), s = v < 0 ? '−' : ''; for (const [k, u] of [[1e12, 'T'], [1e9, 'B'], [1e6, 'M']]) if (a >= k) return s + f2(a / k) + u; return s + f2(a, 0); };
const link = (u) => (/^https:\/\//.test(u || '') ? esc(u) : null); // never render javascript: links from a feed

// Single-series line chart with a crosshair readout. Points: { x label, y }
function line(points, fmt, label) {
  const W = 760, H = 260, L = 4, R = 64, ys = points.map((p) => p.y), lo = Math.min(...ys), hi = Math.max(...ys), pad = (hi - lo || 1) * 0.08;
  const x = (k) => L + (k / Math.max(1, points.length - 1)) * (W - L - R), y = (v) => 10 + ((hi + pad - v) / (hi - lo + 2 * pad)) * (H - 40);
  const el = document.createElement('div'); el.className = 'plot';
  const ticks = [0, 0.5, 1].map((f) => lo + (hi - lo) * f);
  const marks = (points.length <= 12 ? points.map((_, k) => k) : [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(f * (points.length - 1)))).filter((k, j, a) => a.indexOf(k) === j);
  el.innerHTML = `<div class="rd num" aria-live="off"></div><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}" font-family="Inter,sans-serif" font-size="12">
    ${ticks.map((v) => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="#23262d"/><text x="${W - R + 8}" y="${y(v) + 4}" fill="#98a0ad">${fmt(v)}</text>`).join('')}
    ${marks.map((k) => `<text x="${x(k)}" y="${H - 6}" fill="#98a0ad" text-anchor="${k === 0 ? 'start' : 'middle'}">${esc(points[k].x)}</text>`).join('')}
    <path d="M${points.map((p, k) => `${x(k).toFixed(1)},${y(p.y).toFixed(1)}`).join('L')}" fill="none" stroke="#3987e5" stroke-width="2" stroke-linejoin="round"/>
    <g hidden><line y1="6" y2="${H - 28}" stroke="#ffffff66"/><circle r="4.5" fill="#3987e5" stroke="#0b0c0e" stroke-width="2"/></g></svg>`;
  const svg = el.querySelector('svg'), g = el.querySelector('g'), rd = el.querySelector('.rd');
  const at = (k) => { const p = points[k]; rd.innerHTML = `<b>${fmt(p.y)}</b> ${esc(p.full || p.x)}`; };
  at(points.length - 1);
  svg.onpointermove = (e) => { const r = svg.getBoundingClientRect(), k = Math.max(0, Math.min(points.length - 1, Math.round((((e.clientX - r.left) / r.width) * W - L) / (W - L - R) * (points.length - 1)))); at(k); g.removeAttribute('hidden'); g.firstChild.setAttribute('x1', x(k)); g.firstChild.setAttribute('x2', x(k)); g.lastChild.setAttribute('cx', x(k)); g.lastChild.setAttribute('cy', y(points[k].y)); };
  svg.onpointerleave = () => { g.setAttribute('hidden', ''); at(points.length - 1); };
  return el;
}

function monitor(el, { go, quotes, SIMS }) {
  const crypto = {};
  el.innerHTML = `<h2>Monitor</h2><p class="mute">Pick a market to open its order flow.</p><h3>Simulated by Blackline</h3><div class="tw" id="mSim"></div><h3>Live from Coinbase</h3><p class="mute" id="mState" role="status">Connecting…</p><div class="tw" id="mCry"></div>`;
  const q = (s) => el.querySelector(s), open = (m) => `<button class="linkish" data-m="${m}">${m}</button>`;
  const ch = (x) => (x ? chg((x.last / x.ref - 1) * 100) : '–');
  const draw = () => {
    if (el.contains(document.activeElement) && document.activeElement.dataset.m) return; // keep keyboard focus steady
    q('#mSim').innerHTML = `<table><thead><tr><th>Market</th><th>Name</th><th class="r">Last</th><th class="r">Today</th></tr></thead><tbody>${SIMS.map((m) => `<tr data-go="${m}"><td>${open(m)}</td><td>${esc(NAMES[m])}</td><td class="r num">${n2(quotes[m]?.last)}</td><td class="r num">${ch(quotes[m])}</td></tr>`).join('')}</tbody></table>`;
    q('#mCry').innerHTML = `<table><thead><tr><th>Market</th><th>Name</th><th class="r">Last</th><th class="r">24 h</th><th class="r">24 h high</th><th class="r">24 h low</th><th class="r">24 h volume</th></tr></thead><tbody>${Object.keys(CRYPTO).map((m) => { const c = crypto[m]; return `<tr data-go="${m}"><td>${open(m)}</td><td>${esc(NAMES[m])}</td><td class="r num">${n2(c?.last)}</td><td class="r num">${ch(c)}</td><td class="r num">${n2(c?.high)}</td><td class="r num">${n2(c?.low)}</td><td class="r num">${n2(c?.vol, 0)}</td></tr>`; }).join('')}</tbody></table>`;
  };
  el.onclick = (e) => { const r = e.target.closest('[data-go]'); if (r) go({ fn: 'FLOW', sym: r.dataset.go }); };
  const feed = coinbaseTickers((m, v) => { crypto[m] = v; }, (s) => { const n = q('#mState'); if (n && n.textContent !== s) n.textContent = s; });
  draw();
  const t = setInterval(draw, 500);
  return () => { clearInterval(t); feed.stop(); el.onclick = null; };
}

function help(el) {
  const keys = [['/ or Ctrl+K', 'Go to the command line'], ['Space', 'Replay or pause'], ['L', 'Back to live'], ['← →', 'Step back 30 s, forward 10 s'], ['F', 'Follow price on or off'], ['H', 'Heatmap or footprint'], ['+ −', 'Zoom price'], ['Scroll, Shift+scroll', 'Zoom price, zoom time'], ['Drag', 'Move through time and price']];
  const alerts = [['S', 'Sweep', 'One side traded through several price levels at once, with unusual volume.'], ['L', 'Large print', 'A single trade bigger than 99.8% of recent trades.'], ['I', 'Iceberg', 'A level traded over four times what it ever displayed, and kept refilling. Suggests a hidden order.'], ['A', 'Absorption', 'Ten seconds of heavy one-sided trading that did not move the price.'], ['P', 'Pulled order', 'A large resting order near the price was cancelled rather than traded.']];
  el.innerHTML = `<h2>Help</h2><p>Type a market or ticker and a function, in either order. A market alone opens its order flow; a stock ticker alone opens its company page.</p>
    <div class="cols"><div><h3>Functions</h3><div class="tw"><table><tbody>${Object.entries(FUNCTIONS).map(([k, v]) => `<tr><td><b>${{ FLOW: 'ES FLOW', DES: 'AAPL DES', FA: 'AAPL FA' }[k] || k}</b></td><td style="white-space:normal">${v}</td></tr>`).join('')}</tbody></table></div>
    <h3>Alerts</h3><div class="tw"><table><tbody>${alerts.map(([k, n, d]) => `<tr><td><b>${k}</b></td><td><b>${n}</b></td><td style="white-space:normal">${d}</td></tr>`).join('')}</tbody></table></div><p class="mute">Alerts describe what already happened. They do not predict price.</p></div>
    <div><h3>Shortcuts</h3><div class="tw"><table><tbody>${keys.map(([k, v]) => `<tr><td><b>${k}</b></td><td style="white-space:normal">${v}</td></tr>`).join('')}</tbody></table></div></div></div>`;
}

const RENDER = {
  DES(el, d) {
    const p = d.profile?.[0], q = d.quote?.[0];
    if (!p && !q) { el.innerHTML = `<h2>${esc(d.sym)}</h2><p>No company found for this ticker.</p>`; return; }
    const kv = [['Market cap', big(q?.marketCap ?? p?.marketCap)], ['Day range', `${n2(q?.dayLow)} to ${n2(q?.dayHigh)}`], ['52-week range', `${n2(q?.yearLow)} to ${n2(q?.yearHigh)}`], ['Volume', big(q?.volume)], ['Average volume', big(p?.averageVolume)], ['Beta', n2(p?.beta)], ['50-day average', n2(q?.priceAvg50)], ['200-day average', n2(q?.priceAvg200)], ['Sector', esc(p?.sector || '–')], ['Industry', esc(p?.industry || '–')], ['CEO', esc(p?.ceo || '–')], ['Employees', p?.fullTimeEmployees ? n2(+p.fullTimeEmployees, 0) : '–']];
    el.innerHTML = `<h2>${esc(p?.companyName || q?.name || d.sym)}</h2><p class="mute">${esc(d.sym)} · ${esc(p?.exchange || q?.exchange || '')} · ${esc(p?.currency || '')}</p>
      <p class="lead num">${n2(q?.price ?? p?.price)} <small style="font:600 16px Inter">${chg(q?.changePercentage ?? p?.changePercentage)}</small></p>
      <div class="cols"><div><h3>One year, daily close</h3><div id="hist"></div>${p?.description ? `<h3>Business</h3><p>${esc(p.description)}</p>` : ''}</div>
      <div><h3>Key figures</h3><div class="tw"><table><tbody>${kv.map(([k, v]) => `<tr><td class="mute">${k}</td><td class="r num" style="white-space:normal">${v}</td></tr>`).join('')}</tbody></table></div><p><button class="x" data-cmd="FA">Income statement</button></p></div></div>`;
    const h = (d.history || []).filter((r) => num(r.price) !== null).sort((a, b) => (a.date < b.date ? -1 : 1));
    const mon = (s) => new Date(s + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', year: '2-digit', timeZone: 'UTC' });
    el.querySelector('#hist').append(h.length > 1 ? line(h.map((r) => ({ x: mon(r.date), full: r.date, y: r.price })), (v) => n2(v), `${d.sym} daily close over one year`) : 'No price history available.');
  },
  FA(el, d) {
    const y = [...(d.income || [])].sort((a, b) => (a.date < b.date ? 1 : -1));
    if (!y.length) { el.innerHTML = `<h2>${esc(d.sym)}</h2><p>No financial statements found for this ticker.</p>`; return; }
    const m = (a) => (r) => (r.revenue ? n2((r[a] / r.revenue) * 100, 1) + '%' : '–');
    const rows = [['Revenue', (r) => big(r.revenue)], ['Revenue growth', (r, k) => (y[k + 1]?.revenue ? chg((r.revenue / y[k + 1].revenue - 1) * 100) : '–')], ['Gross profit', (r) => big(r.grossProfit)], ['Gross margin', m('grossProfit')], ['R&amp;D', (r) => big(r.researchAndDevelopmentExpenses)], ['Operating income', (r) => big(r.operatingIncome)], ['Operating margin', m('operatingIncome')], ['Net income', (r) => big(r.netIncome)], ['Net margin', m('netIncome')], ['EBITDA', (r) => big(r.ebitda)], ['Diluted EPS', (r) => n2(r.epsDiluted)]];
    el.innerHTML = `<h2>${esc(d.sym)} income statement</h2><p class="mute">Annual, in ${esc(y[0].reportedCurrency || 'reported currency')}. <button class="linkish" data-cmd="DES">Company page</button></p><div class="tw"><table><thead><tr><th></th>${y.map((r) => `<th class="r">FY ${esc(r.fiscalYear)}</th>`).join('')}</tr></thead><tbody>${rows.map(([n, f]) => `<tr><td>${n}</td>${y.map((r, k) => `<td class="r num">${f(r, k)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  },
  MOV(el, d) {
    const tb = (t, r) => `<div><h3>${t}</h3>${r ? `<div class="tw"><table><thead><tr><th>Ticker</th><th>Name</th><th class="r">Price</th><th class="r">Change</th></tr></thead><tbody>${r.slice(0, 15).map((x) => `<tr data-sym="${esc(x.symbol)}"><td><button class="linkish">${esc(x.symbol)}</button></td><td style="white-space:normal">${esc(x.name)}</td><td class="r num">${n2(x.price)}</td><td class="r num">${chg(x.changesPercentage)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="mute">Not available right now.</p>'}</div>`;
    el.innerHTML = `<h2>US stock movers</h2><div class="trio">${tb('Gainers', d.gainers)}${tb('Losers', d.losers)}${tb('Most active', d.actives)}</div>`;
  },
  YC(el, d) {
    const r = [...(d.rates || [])].sort((a, b) => (a.date < b.date ? 1 : -1)), now = r[0], old = r[Math.min(r.length - 1, 21)];
    if (!now) { el.innerHTML = '<h2>US Treasury yields</h2><p>No rates available right now.</p>'; return; }
    const K = [['month1', '1M'], ['month3', '3M'], ['month6', '6M'], ['year1', '1Y'], ['year2', '2Y'], ['year3', '3Y'], ['year5', '5Y'], ['year7', '7Y'], ['year10', '10Y'], ['year20', '20Y'], ['year30', '30Y']].filter(([k]) => num(now[k]) !== null);
    const s = (now.year10 - now.year2) * 100;
    el.innerHTML = `<h2>US Treasury yields</h2><p class="mute">Close of ${esc(now.date)}. Maturities are evenly spaced, not to scale.</p>${isFinite(s) ? `<p>10-year minus 2-year: <b class="num">${s < 0 ? '−' : '+'}${Math.abs(s).toFixed(0)} basis points</b>${s < 0 ? ' (inverted)' : ''}</p>` : ''}<div id="yc" style="max-width:860px"></div><div class="tw"><table><thead><tr><th>Maturity</th><th class="r">Yield</th><th class="r">${esc(old.date)}</th><th class="r">Change, bp</th></tr></thead><tbody>${K.map(([k, n]) => { const c = (now[k] - old[k]) * 100; return `<tr><td>${n}</td><td class="r num">${n2(now[k])}%</td><td class="r num">${n2(old[k])}%</td><td class="r num">${isFinite(c) ? (c < -0.5 ? '−' : c > 0.5 ? '+' : '') + Math.abs(c).toFixed(0) : '–'}</td></tr>`; }).join('')}</tbody></table></div>`;
    el.querySelector('#yc').append(line(K.map(([k, n]) => ({ x: n, y: now[k] })), (v) => n2(v) + '%', 'Treasury yield by maturity'));
  },
  NEWS(el, d) {
    const text = (h) => new DOMParser().parseFromString(h || '', 'text/html').body.textContent.replace(/\s+/g, ' ').trim(); // parsed, never run
    el.innerHTML = `<h2>Market articles</h2>${(d.articles || []).map((a) => { const u = link(a.link), s = text(a.content); return `<article class="art">${u ? `<a href="${u}" target="_blank" rel="noopener noreferrer">${esc(a.title)}</a>` : `<b>${esc(a.title)}</b>`}<p class="mute" style="margin:4px 0">${esc(a.date)} · ${esc(a.site)}${a.tickers ? ' · ' + esc(a.tickers) : ''}</p><p style="margin:0">${esc(s.slice(0, 260))}${s.length > 260 ? '…' : ''}</p></article>`; }).join('') || '<p>No articles right now.</p>'}`;
  },
};

// Draws a screen and returns a function that shuts it down.
export function renderScreen(el, { fn, sym }, ctx) {
  el.onclick = null;
  if (fn === 'MON') return monitor(el, ctx);
  if (fn === 'HELP') { help(el); return null; }
  let gone = false;
  el.innerHTML = '<p class="mute" role="status">Loading…</p>';
  api(`/api/desk/${fn}${sym ? '?sym=' + encodeURIComponent(sym) : ''}`).catch(() => ({ ok: false, msg: 'No connection to the server.' })).then((d) => {
    if (gone) return;
    const title = `<h2>${sym ? esc(sym) + ' ' : ''}${fn}</h2>`;
    if (d.needLogin) { el.innerHTML = `${title}<p>Research screens are for members. <a href="/login?next=/flow">Log in</a> or <a href="/login#join">join free</a>.</p>`; return; }
    if (!d.ok) { el.innerHTML = `${title}<p>${esc(d.msg)}</p>${d.setup ? '<p class="mute">Order flow and the monitor work without it.</p>' : ''}`; return; }
    RENDER[fn](el, d);
    if (d.missing.length) el.insertAdjacentHTML('beforeend', `<p class="mute">Could not load: ${d.missing.map(esc).join(', ')}.</p>`);
    el.onclick = (e) => {
      const c = e.target.closest('[data-cmd]'), r = e.target.closest('[data-sym]');
      if (c) ctx.go({ fn: c.dataset.cmd, sym }); else if (r) ctx.go({ fn: 'DES', sym: r.dataset.sym });
    };
  });
  return () => { gone = true; };
}
