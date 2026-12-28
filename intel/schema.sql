-- BLACKLINE Intelligence. SQLite. Created by server/intel.js at start.
-- Nothing here can place an order: there is no order, broker or position table, by design.
CREATE TABLE IF NOT EXISTS intel_runs (          -- one War Room
  id TEXT PRIMARY KEY, trade_date TEXT NOT NULL, minute INTEGER NOT NULL,   -- New York minute of the day
  source TEXT NOT NULL, real INTEGER NOT NULL,                              -- 0 = simulated prices
  seal TEXT NOT NULL, body TEXT NOT NULL,                                   -- digest: 40 report seals and decisions
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS intel_decisions (     -- one director's decision
  run_id TEXT NOT NULL REFERENCES intel_runs(id), desk TEXT NOT NULL, call TEXT NOT NULL,
  agent TEXT, side INTEGER NOT NULL, entry REAL, stop REAL, target REAL, strength INTEGER NOT NULL,
  reaper TEXT, PRIMARY KEY (run_id, desk)
);
CREATE TABLE IF NOT EXISTS intel_minority (      -- overruled opinions, kept for scoring
  run_id TEXT NOT NULL REFERENCES intel_runs(id), desk TEXT NOT NULL, agent TEXT NOT NULL,
  side INTEGER NOT NULL, quality INTEGER NOT NULL, PRIMARY KEY (run_id, desk, agent)
);
CREATE TABLE IF NOT EXISTS intel_outcomes (      -- written once, after the bars that settle it exist
  run_id TEXT NOT NULL REFERENCES intel_runs(id), desk TEXT NOT NULL, agent TEXT NOT NULL,
  side INTEGER NOT NULL, state TEXT NOT NULL, r REAL NOT NULL, filled INTEGER NOT NULL,
  is_primary INTEGER NOT NULL, is_minority INTEGER NOT NULL, PRIMARY KEY (run_id, desk, agent)
);
CREATE INDEX IF NOT EXISTS intel_outcomes_agent ON intel_outcomes(desk, agent);
CREATE TABLE IF NOT EXISTS intel_forecasts (     -- an economic forecast after its release. Never updated.
  id TEXT PRIMARY KEY, seal TEXT NOT NULL, body TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS intel_league (        -- a saved walk-forward test
  id TEXT PRIMARY KEY, body TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS intel_approvals (     -- founder decisions. Every one is a new row.
  seq INTEGER PRIMARY KEY, id TEXT NOT NULL, key TEXT NOT NULL,
  choice TEXT NOT NULL CHECK (choice IN ('approved','declined')), user_id INTEGER NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS intel_jobs (          -- what the scheduler did, or why it did nothing
  day TEXT NOT NULL, job TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('DONE','NO DATA','BY HAND','FAILED')),
  detail TEXT NOT NULL, body TEXT, created_at TEXT NOT NULL, PRIMARY KEY (day, job)
);
CREATE TABLE IF NOT EXISTS intel_ai_calls (      -- every language model call and what it cost
  seq INTEGER PRIMARY KEY, day TEXT NOT NULL, agent TEXT NOT NULL, model TEXT NOT NULL, stop TEXT NOT NULL,
  tokens_in INTEGER NOT NULL, tokens_cached INTEGER NOT NULL, tokens_out INTEGER NOT NULL, usd REAL NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS intel_bars (          -- closed five-minute bars from the TradingView feed. First delivery wins.
  desk TEXT NOT NULL, t INTEGER NOT NULL, o REAL NOT NULL, h REAL NOT NULL, l REAL NOT NULL, c REAL NOT NULL,
  v REAL NOT NULL, dl REAL, at TEXT NOT NULL, PRIMARY KEY (desk, t)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS intel_signals (       -- signals sent by the founder's own TradingView scripts
  id TEXT PRIMARY KEY, strategy TEXT NOT NULL, name TEXT NOT NULL, desk TEXT NOT NULL, t INTEGER NOT NULL,   -- t = close of the bar
  side INTEGER NOT NULL, entry REAL NOT NULL, stop REAL NOT NULL, t1 REAL NOT NULL, t2 REAL, note TEXT, at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS intel_feed_keys (     -- only a hash is kept. The newest row is the key in force.
  seq INTEGER PRIMARY KEY, hash TEXT NOT NULL, user_id INTEGER NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS intel_audit (         -- hash chain: changing any row breaks every later one
  seq INTEGER PRIMARY KEY, at TEXT NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, ref TEXT NOT NULL,
  body_hash TEXT NOT NULL, prev TEXT NOT NULL, hash TEXT NOT NULL
);
CREATE TRIGGER IF NOT EXISTS intel_audit_no_update BEFORE UPDATE ON intel_audit BEGIN SELECT RAISE(ABORT, 'the audit log is append-only'); END;
CREATE TRIGGER IF NOT EXISTS intel_audit_no_delete BEFORE DELETE ON intel_audit BEGIN SELECT RAISE(ABORT, 'the audit log is append-only'); END;
CREATE TRIGGER IF NOT EXISTS intel_forecast_once BEFORE UPDATE ON intel_forecasts BEGIN SELECT RAISE(ABORT, 'a scored forecast cannot change'); END;
