// Small maths, hashing and time helpers shared by the server and the browser.
export const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
export const sum = (a) => a.reduce((x, y) => x + y, 0);
export const mean = (a) => (a.length ? sum(a) / a.length : 0);
export const sd = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(sum(a.map((x) => (x - m) ** 2)) / (a.length - 1)); };
export const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
export const rankPct = (a, x) => (a.length ? (a.filter((y) => y < x).length + a.filter((y) => y === x).length / 2) / a.length : 0.5);
export const roundTo = (v, tick) => +(Math.round(v / tick) * tick).toFixed(4);

// Seeded generator: the same seed always gives the same tape.
export function rng(seed) {
  let s = (Math.floor(Math.abs(seed)) % 2147483646) + 1;
  const u = () => (s = (s * 48271) % 2147483647) / 2147483647;
  const g = () => Math.sqrt(-2 * Math.log(u() || 1e-9)) * Math.cos(2 * Math.PI * u());
  return { u, g };
}

// Percentile bootstrap of a mean. Returns null under 10 observations.
export function bootMean(a, { reps = 400, level = 0.9, seed = 11 } = {}) {
  if (a.length < 10) return null;
  const r = rng(seed), out = [];
  for (let k = 0; k < reps; k++) { let s = 0; for (let i = 0; i < a.length; i++) s += a[Math.floor(r.u() * a.length)]; out.push(s / a.length); }
  out.sort((x, y) => x - y);
  const q = (1 - level) / 2;
  return [out[Math.floor(q * reps)], out[Math.min(reps - 1, Math.floor((1 - q) * reps))]];
}
export function wilson(k, n, z = 1.645) {
  if (!n) return null;
  const p = k / n, d = 1 + (z * z) / n, c = p + (z * z) / (2 * n), h = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [(c - h) / d, (c + h) / d];
}

// SHA-256, synchronous, so sealing works identically in Node, a worker and a page.
const K = (() => { const k = []; let n = 2; while (k.length < 64) { let p = true; for (let i = 2; i * i <= n; i++) if (n % i === 0) { p = false; break; } if (p) k.push(((n ** (1 / 3)) % 1) * 4294967296 | 0); n++; } return k; })();
export function sha256(str) {
  const b = new TextEncoder().encode(str), l = b.length, n = ((l + 8) >> 6) + 1, w = new Uint32Array(n * 16);
  for (let i = 0; i < l; i++) w[i >> 2] |= b[i] << (24 - (i % 4) * 8);
  w[l >> 2] |= 0x80 << (24 - (l % 4) * 8);
  w[n * 16 - 2] = Math.floor((l * 8) / 4294967296); w[n * 16 - 1] = l * 8;
  let H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  const R = (x, c) => (x >>> c) | (x << (32 - c)), m = new Uint32Array(64);
  for (let i = 0; i < n; i++) {
    for (let t = 0; t < 64; t++) {
      if (t < 16) m[t] = w[i * 16 + t];
      else { const a = m[t - 15], e = m[t - 2]; m[t] = (m[t - 16] + (R(a, 7) ^ R(a, 18) ^ (a >>> 3)) + m[t - 7] + (R(e, 17) ^ R(e, 19) ^ (e >>> 10))) | 0; }
    }
    let [a, c, d, e, f, g, h, j] = H;
    for (let t = 0; t < 64; t++) {
      const t1 = (j + (R(f, 6) ^ R(f, 11) ^ R(f, 25)) + ((f & g) ^ (~f & h)) + K[t] + m[t]) | 0, t2 = ((R(a, 2) ^ R(a, 13) ^ R(a, 22)) + ((a & c) ^ (a & d) ^ (c & d))) | 0;
      j = h; h = g; g = f; f = (e + t1) | 0; e = d; d = c; c = a; a = (t1 + t2) | 0;
    }
    H = [a, c, d, e, f, g, h, j].map((x, q) => (x + H[q]) | 0);
  }
  return H.map((x) => (x >>> 0).toString(16).padStart(8, '0')).join('');
}
// Key order must not change a seal.
export const canon = (v) => (Array.isArray(v) ? `[${v.map(canon).join(',')}]` : v && typeof v === 'object' ? `{${Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => JSON.stringify(k) + ':' + canon(v[k])).join(',')}}` : JSON.stringify(v ?? null));
export const seal = (v) => sha256(canon(v));

// New York time. Offsets come from the platform's time-zone database.
const fmt = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'short' });
export function et(ms) {
  const p = Object.fromEntries(fmt.formatToParts(ms).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, min: +p.hour * 60 + +p.minute, sec: +p.second, dow: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday), hm: `${p.hour}:${p.minute}` };
}
export function fromEt(date, min) {
  const [y, m, d] = date.split('-').map(Number), guess = Date.UTC(y, m - 1, d, 0, min), e = et(guess);
  const got = Date.UTC(...e.date.split('-').map((v, i) => (i === 1 ? v - 1 : +v)), 0, e.min);
  return guess + (guess - got);
}
export const hm = (min) => `${String(Math.floor((((min % 1440) + 1440) % 1440) / 60)).padStart(2, '0')}:${String((((min % 1440) + 1440) % 1440) % 60).padStart(2, '0')}`;
export const addDays = (date, n) => new Date(Date.parse(date + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
export const dow = (date) => new Date(date + 'T12:00:00Z').getUTCDay();
