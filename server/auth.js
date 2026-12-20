import crypto from 'node:crypto';
import { run, get, insert } from './db.js';

const COOKIE = 'bl_session';
const TTL = 30 * 864e5;

export function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(pw, salt, 64);
  return `${salt.toString('hex')}:${hash.toString('hex')}`;
}
export function checkPassword(pw, stored) {
  if (!stored) return false;
  const [salt, hash] = stored.split(':');
  const want = Buffer.from(hash, 'hex');
  const got = crypto.scryptSync(pw, Buffer.from(salt, 'hex'), want.length);
  return crypto.timingSafeEqual(want, got);
}

export function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export function userFromCookie(header) {
  const token = parseCookies(header)[COOKIE];
  if (!token) return null;
  const row = get('SELECT u.id, u.handle, u.email, u.division, s.expires FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?', token);
  if (!row || row.expires < Date.now()) return null;
  return { id: row.id, handle: row.handle, email: row.email, division: row.division };
}

export function startSession(req, res, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  insert('INSERT INTO sessions (token, user_id, expires) VALUES (?,?,?)', token, userId, Date.now() + TTL);
  run('DELETE FROM sessions WHERE expires < ?', Date.now());
  res.cookie(COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: req.secure, maxAge: TTL, path: '/' });
}

export function endSession(req, res) {
  const token = parseCookies(req.headers.cookie)[COOKIE];
  if (token) run('DELETE FROM sessions WHERE token = ?', token);
  res.clearCookie(COOKIE, { path: '/' });
}

// Simple in-memory limiter for login and signup attempts per IP.
const hits = new Map();
export function limited(ip, max = 10, windowMs = 10 * 60e3) {
  const now = Date.now();
  const h = (hits.get(ip) || []).filter((t) => now - t < windowMs);
  h.push(now);
  hits.set(ip, h);
  return h.length > max;
}
