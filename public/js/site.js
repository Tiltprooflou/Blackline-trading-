// Shared helpers and the black header used on every page.
window.BL = (() => {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');
  const f2 = (n, d = 2) => Number(n).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  const money = (n) => (n < 0 ? '−' : '') + '$' + f2(Math.abs(n));
  const smoney = (n) => (n > 0.004 ? '+' : n < -0.004 ? '−' : '') + '$' + f2(Math.abs(n));
  const pct = (n) => (n > 0.004 ? '+' : n < -0.004 ? '−' : '') + f2(Math.abs(n)) + '%';
  const cls = (n) => (n > 0.004 ? 'up' : n < -0.004 ? 'dn' : '');
  const span = (ms) => {
    if (ms <= 0) return 'now';
    const d = Math.floor(ms / 864e5), h = Math.floor(ms / 36e5) % 24, m = Math.floor(ms / 6e4) % 60, s = Math.floor(ms / 1e3) % 60;
    return d ? `${d}d ${h}h ${String(m).padStart(2, '0')}m` : h ? `${h}h ${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s` : `${m}m ${String(s).padStart(2, '0')}s`;
  };
  const date = (t) => new Date(t).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  const time = (t) => new Date(t).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  const ago = (t) => {
    const s = (Date.now() - t) / 1000;
    return s < 60 ? 'just now' : s < 3600 ? Math.floor(s / 60) + 'm ago' : s < 86400 ? Math.floor(s / 3600) + 'h ago' : date(t);
  };
  async function api(path, body) {
    const r = await fetch(path, body === undefined ? { credentials: 'same-origin' } : {
      method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    const j = await r.json().catch(() => ({ ok: false, msg: 'Server error.' }));
    if (r.status === 401) j.needLogin = true;
    return j;
  }
  const logo = '<svg width="26" height="26" viewBox="0 0 26 26" aria-hidden="true"><rect x="1" y="1" width="24" height="24" rx="5" fill="#fff"/><path d="M5 16.5 L10 11.5 L14 14.5 L21 7" stroke="#0b0c0e" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round"/><rect x="5" y="19.5" width="16" height="2.5" fill="#0b0c0e"/></svg>';
  const PAGES = [['/', 'House'], ['/hub', 'Hub'], ['/trade', 'Trade'], ['/league', 'League'], ['/events', 'Events'], ['/learn', 'Learn'], ['/journal', 'Journal'], ['/funded', 'Funded'], ['/progress', 'Progress']];

  // Renders the header. `slot` is page-specific HTML placed before the account area.
  function top(user, active, slot = '') {
    const who = user
      ? `<div class="who"><span><b>${esc(user.handle)}</b> · ${esc(user.divisionName)}</span><button id="logout">Log out</button></div>`
      : `<div class="who"><a class="btnl" href="/login">Log in</a><a class="btnl join" href="/login#join">Join free</a></div>`;
    $('top').innerHTML = `<a class="brand" href="/">${logo}Blackline</a>
      <nav class="nav" aria-label="Main">${(user?.onyx ? [...PAGES, ['/onyx', 'Onyx']] : PAGES).map(([h, n]) => `<a href="${h}"${h === active ? ' aria-current="page"' : ''}>${n}</a>`).join('')}</nav>
      <div class="slot"><div class="slot" id="slot" style="margin:0">${slot}</div>${who}</div>`;
    const lo = $('logout');
    if (lo) lo.onclick = async () => { await api('/api/logout', {}); location.href = '/'; };
  }
  return { $, esc, f2, money, smoney, pct, cls, span, date, time, ago, api, top };
})();
