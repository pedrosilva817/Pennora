-- The one guest: someone who shares only the house-build ledger with the owner.
-- Kept apart from "users" on purpose: older deployments share this database and do not check roles,
-- so they must not be able to sign a guest in. The fixed slot allows a single guest.
-- Same statement as GUEST_TABLE in lib/auth.js, which creates it on first use.
CREATE TABLE IF NOT EXISTS guests (slot INTEGER PRIMARY KEY CHECK (slot = 1), id TEXT NOT NULL UNIQUE, username TEXT NOT NULL UNIQUE, hash TEXT NOT NULL, gen INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL);
