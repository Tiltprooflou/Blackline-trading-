"""Append-only, hash-chained audit log. Editing or deleting a past record breaks the chain.
Live, simulated and agent-system records live in separate database files and cannot be mixed."""
from __future__ import annotations

import hashlib
import json
import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator

SCHEMA = """
CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS records (
  seq INTEGER PRIMARY KEY,
  ts TEXT NOT NULL,
  kind TEXT NOT NULL,
  actor TEXT NOT NULL,
  ref TEXT,
  payload TEXT NOT NULL,
  prev TEXT NOT NULL,
  hash TEXT NOT NULL UNIQUE
);
CREATE INDEX IF NOT EXISTS records_kind ON records(kind, seq);
CREATE INDEX IF NOT EXISTS records_ref ON records(ref);
CREATE TRIGGER IF NOT EXISTS no_update BEFORE UPDATE ON records BEGIN SELECT RAISE(ABORT, 'ledger is append-only'); END;
CREATE TRIGGER IF NOT EXISTS no_delete BEFORE DELETE ON records BEGIN SELECT RAISE(ABORT, 'ledger is append-only'); END;
"""


def canonical(x: Any) -> str:
    return json.dumps(x, sort_keys=True, separators=(",", ":"), default=str)


def digest(*parts: str) -> str:
    return hashlib.sha256("\x1f".join(parts).encode()).hexdigest()


class Ledger:
    def __init__(self, path: str | Path = ":memory:", book: str = "live"):
        if book not in ("live", "shadow", "os"):
            raise ValueError("book must be 'live', 'shadow' or 'os'")
        self.db = sqlite3.connect(str(path), isolation_level=None, check_same_thread=False)
        self.db.execute("PRAGMA busy_timeout=5000")
        self.db.executescript(SCHEMA)
        self.db.execute("INSERT OR IGNORE INTO meta VALUES ('book', ?)", (book,))
        found = self.db.execute("SELECT v FROM meta WHERE k='book'").fetchone()[0]
        if found != book:
            raise ValueError(f"{path} is the {found} book, not the {book} book")
        self.book = book

    def append(self, kind: str, payload: dict, actor: str, ref: str | None = None, ts: datetime | None = None) -> dict:
        when = (ts or datetime.now(timezone.utc)).astimezone(timezone.utc).isoformat()
        body = canonical(payload)
        self.db.execute("BEGIN IMMEDIATE")
        try:
            last = self.db.execute("SELECT seq, hash FROM records ORDER BY seq DESC LIMIT 1").fetchone() or (0, "genesis")
            seq, h = last[0] + 1, digest(last[1], str(last[0] + 1), when, kind, actor, ref or "", body)
            self.db.execute("INSERT INTO records VALUES (?,?,?,?,?,?,?,?)", (seq, when, kind, actor, ref, body, last[1], h))
            self.db.execute("COMMIT")
        except BaseException:
            self.db.execute("ROLLBACK")
            raise
        return {"seq": seq, "ts": when, "kind": kind, "actor": actor, "ref": ref, "payload": json.loads(body), "hash": h}

    def note(self, key: str, value: str | None):
        """A small mutable marker beside the record, such as a heartbeat. It is not evidence and not part of the chain."""
        self.db.execute("INSERT OR REPLACE INTO meta VALUES (?, ?)", ("note." + key, value or ""))

    def noted(self, key: str) -> str | None:
        return (self.db.execute("SELECT v FROM meta WHERE k=?", ("note." + key,)).fetchone() or ("",))[0] or None

    def last_seq(self) -> int:
        return self.db.execute("SELECT COALESCE(MAX(seq), 0) FROM records").fetchone()[0]

    def records(self, kind: str | None = None, ref: str | None = None, limit: int | None = None, after: int | None = None) -> Iterator[dict]:
        """Oldest first. `kind` may end in '%' to match a prefix. `limit` keeps the newest N. `after` skips records up to that number."""
        where, args = [], []
        if kind:
            where.append("kind LIKE ?"), args.append(kind)
        if ref:
            where.append("ref = ?"), args.append(ref)
        if after is not None:
            where.append("seq > ?"), args.append(after)
        sql = "SELECT seq, ts, kind, actor, ref, payload, hash FROM records" + (" WHERE " + " AND ".join(where) if where else "")
        sql += " ORDER BY seq DESC" + (f" LIMIT {int(limit)}" if limit else "")
        for r in reversed(self.db.execute(sql, args).fetchall()):
            yield dict(zip(("seq", "ts", "kind", "actor", "ref", "payload", "hash"), r)) | {"payload": json.loads(r[5])}

    def verify(self) -> tuple[bool, str]:
        prev, n = "genesis", 0
        for seq, ts, kind, actor, ref, body, p, h in self.db.execute("SELECT * FROM records ORDER BY seq"):
            n += 1
            if seq != n or p != prev or h != digest(prev, str(seq), ts, kind, actor, ref or "", body):
                return False, f"chain broken at record {seq}"
            prev = h
        return True, f"{n} records verified"
