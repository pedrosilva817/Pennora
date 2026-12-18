-- Um registo por item de cada lista (tx, inv, rec, cfg), guardado como JSON.
CREATE TABLE IF NOT EXISTS items (
  store   TEXT    NOT NULL,
  id      TEXT    NOT NULL,
  data    TEXT    NOT NULL,
  updated INTEGER NOT NULL,
  PRIMARY KEY (store, id)
);
