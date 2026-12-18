-- One row per item of each store (tx, inv, rec, cfg), saved as JSON.
CREATE TABLE IF NOT EXISTS items (
  store   TEXT    NOT NULL,
  id      TEXT    NOT NULL,
  data    TEXT    NOT NULL,
  updated INTEGER NOT NULL,
  PRIMARY KEY (store, id)
);
