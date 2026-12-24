// Company and macro data for the Flow page's research screens, from Financial
// Modeling Prep. Needs FMP_API_KEY. The key stays on the server; answers are
// cached so many members share one upstream request.
const BASE = process.env.FMP_BASE_URL || 'https://financialmodelingprep.com/stable';
const KEY = process.env.FMP_API_KEY || '';
const SYM = /^[A-Z0-9][A-Z0-9.\-]{0,11}$/;
const cache = new Map(); // upstream path -> { t, p }

const day = (back) => new Date(Date.now() - back * 864e5).toISOString().slice(0, 10);

const VIEWS = {
  DES: { sym: true, parts: (s) => ({
    profile: [`profile?symbol=${s}`, 3600], quote: [`quote?symbol=${s}`, 30],
    history: [`historical-price-eod/light?symbol=${s}&from=${day(365)}&to=${day(0)}`, 3600] }) },
  FA: { sym: true, parts: (s) => ({ income: [`income-statement?symbol=${s}&period=annual&limit=5`, 6 * 3600] }) },
  MOV: { parts: () => ({ gainers: ['biggest-gainers', 60], losers: ['biggest-losers', 60], actives: ['most-actives', 60] }) },
  YC: { parts: () => ({ rates: [`treasury-rates?from=${day(45)}&to=${day(0)}`, 3600] }) },
  NEWS: { parts: () => ({ articles: ['fmp-articles?page=0&limit=20', 300] }) },
};

async function pull(path, ttl) {
  const hit = cache.get(path);
  if (hit && Date.now() - hit.t < ttl * 1000) return hit.p;
  const p = (async () => {
    const r = await fetch(`${BASE}/${path}`, { headers: { apikey: KEY }, signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw Object.assign(new Error('upstream'), { status: r.status });
    const j = await r.json();
    if (!Array.isArray(j)) throw new Error('unexpected answer');
    return j;
  })();
  if (cache.size > 500) cache.delete(cache.keys().next().value);
  cache.set(path, { t: Date.now(), p });
  p.catch(() => cache.delete(path)); // never keep a failure
  return p;
}

// Returns [http status, body]. One failed part does not blank the whole screen:
// it comes back as null and is named in `missing`.
export async function deskView(fn, sym) {
  const v = Object.hasOwn(VIEWS, fn) ? VIEWS[fn] : null;
  if (!v) return [404, { ok: false, msg: 'Unknown function.' }];
  if (v.sym && !SYM.test(sym)) return [400, { ok: false, msg: 'Enter a ticker, for example AAPL.' }];
  if (!KEY) return [503, { ok: false, setup: true, msg: 'Company and macro data is not connected yet. Set FMP_API_KEY on the server to turn it on.' }];
  const parts = Object.entries(v.parts(sym)), out = {}, missing = [];
  let status = 0;
  await Promise.all(parts.map(async ([name, [path, ttl]]) => {
    try { out[name] = await pull(path, ttl); } catch (e) { out[name] = null; missing.push(name); status ||= e.status || 0; }
  }));
  if (missing.length === parts.length) {
    const why = status === 401 || status === 403 ? 'The data provider refused the API key.' : status === 402 ? 'The data plan does not include this screen.' : status === 429 ? 'The data provider limit was reached. Try again in a minute.' : 'The data provider did not answer. Try again shortly.';
    console.warn(`desk ${fn}: upstream failed (${status || 'no response'})`);
    return [502, { ok: false, msg: why }];
  }
  return [200, { ok: true, fn, sym: v.sym ? sym : null, missing, ...out }];
}
