import { insert, all } from './db.js';

export function post(kind, text, userId = null) {
  insert('INSERT INTO activity (t, kind, text, user_id) VALUES (?, ?, ?, ?)', Date.now(), kind, text, userId);
}

export const feed = (limit = 30) =>
  all('SELECT id, t, kind, text FROM activity ORDER BY id DESC LIMIT ?', limit);
