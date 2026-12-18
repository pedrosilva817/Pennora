-- Server-internal values (session generation, bank link). Never sent to clients as-is.
CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL);
