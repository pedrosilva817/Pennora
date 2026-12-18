-- Várias contas com dados isolados.
-- users: uma linha por pessoa. A password só existe como PBKDF2 (sal + 100 000 iterações).
-- "acct" é a casa de dados: tu e a tua namorada partilham a "h1" (os dados atuais); cada conta nova tem a sua.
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

-- os itens passam a pertencer a uma casa de dados; os que já existem são da "h1"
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

-- as sessões antigas (por perfil) deixam de existir
DELETE FROM kv WHERE k LIKE 'gen:%';
