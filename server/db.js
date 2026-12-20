import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

const file = process.env.DB_PATH || path.join(process.cwd(), 'data', 'blackline.db');
fs.mkdirSync(path.dirname(file), { recursive: true });

export const db = new DatabaseSync(file);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  email TEXT UNIQUE,
  handle TEXT NOT NULL UNIQUE COLLATE NOCASE,
  pass TEXT,
  is_bot INTEGER NOT NULL DEFAULT 0,
  division INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS seasons (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  starts_at INTEGER NOT NULL,
  weeks INTEGER NOT NULL,
  closed INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS competitions (
  id INTEGER PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,              -- weekly (league) | special
  blurb TEXT NOT NULL DEFAULT '',
  products TEXT NOT NULL,          -- JSON array of contract symbols
  starts_at INTEGER NOT NULL,
  ends_at INTEGER NOT NULL,
  start_balance REAL NOT NULL,
  dll REAL NOT NULL,               -- daily loss limit
  tdd REAL NOT NULL,               -- trailing drawdown
  season_id INTEGER,
  week INTEGER,
  status TEXT NOT NULL             -- upcoming | live | final
);
CREATE TABLE IF NOT EXISTS entries (
  id INTEGER PRIMARY KEY,
  comp_id INTEGER NOT NULL REFERENCES competitions(id),
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  balance REAL NOT NULL,
  peak REAL NOT NULL,
  day0 REAL NOT NULL,
  day_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',  -- active | breached
  why TEXT NOT NULL DEFAULT '',
  resets INTEGER NOT NULL DEFAULT 0,
  milestone REAL NOT NULL DEFAULT 0,
  final_rank INTEGER,
  final_equity REAL,
  joined_at INTEGER NOT NULL,
  UNIQUE (comp_id, user_id)
);
CREATE TABLE IF NOT EXISTS positions (
  entry_id INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  sym TEXT NOT NULL,
  q INTEGER NOT NULL,
  avg REAL NOT NULL,
  PRIMARY KEY (entry_id, sym)
);
CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY,
  entry_id INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  sym TEXT NOT NULL,
  side INTEGER NOT NULL,
  type TEXT NOT NULL,              -- LMT | STP
  qty INTEGER NOT NULL,
  price REAL NOT NULL,
  oco INTEGER,
  reduce INTEGER NOT NULL DEFAULT 0,
  tp INTEGER,
  sl INTEGER,
  tag TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS fills (
  id INTEGER PRIMARY KEY,
  entry_id INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  sym TEXT NOT NULL,
  side INTEGER NOT NULL,
  qty INTEGER NOT NULL,
  price REAL NOT NULL,
  pnl REAL NOT NULL,
  comm REAL NOT NULL,
  t INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS fills_entry ON fills(entry_id, id);
CREATE TABLE IF NOT EXISTS league_points (
  season_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  week INTEGER NOT NULL,
  division INTEGER NOT NULL,
  rank INTEGER NOT NULL,
  points INTEGER NOT NULL,
  PRIMARY KEY (season_id, user_id, week)
);
CREATE TABLE IF NOT EXISTS activity (
  id INTEGER PRIMARY KEY,
  t INTEGER NOT NULL,
  kind TEXT NOT NULL,
  text TEXT NOT NULL,
  user_id INTEGER
);
CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL);
`);

const cache = new Map();
const st = (sql) => {
  let s = cache.get(sql);
  if (!s) cache.set(sql, (s = db.prepare(sql)));
  return s;
};
export const run = (sql, ...a) => st(sql).run(...a);
export const get = (sql, ...a) => st(sql).get(...a);
export const all = (sql, ...a) => st(sql).all(...a);
export const insert = (sql, ...a) => Number(st(sql).run(...a).lastInsertRowid);
export const tx = (fn) => {
  db.exec('BEGIN');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
};
export const kvGet = (k) => get('SELECT v FROM kv WHERE k = ?', k)?.v ?? null;
export const kvSet = (k, v) => run('INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v', k, String(v));
