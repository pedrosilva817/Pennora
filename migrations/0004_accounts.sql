-- Multiple users with isolated data.
-- users: one row per person. The password only exists as PBKDF2 (salt + 100,000 iterations).
-- "acct" is the data account: the original users share "h1" (the pre-existing data); each new sign-up gets its own.
CREATE TABLE IF NOT EXISTS users (
  id      TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  hash    TEXT NOT NULL,
  acct    TEXT NOT NULL,
  role    TEXT NOT NULL DEFAULT 'all',
  gen     INTEGER NOT NULL DEFAULT 0,
  created INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS users_acct ON users (acct);

-- items now belong to a data account; existing ones go to "h1"
CREATE TABLE items_new (
  acct    TEXT    NOT NULL,
  store   TEXT    NOT NULL,
  id      TEXT    NOT NULL,
  data    TEXT    NOT NULL,
  updated INTEGER NOT NULL,
  PRIMARY KEY (acct, store, id)
);
INSERT INTO items_new (acct, store, id, data, updated) SELECT 'h1', store, id, data, updated FROM items;
DROP TABLE items;
ALTER TABLE items_new RENAME TO items;

-- the old per-role sessions are dropped
DELETE FROM kv WHERE k LIKE 'gen:%';
