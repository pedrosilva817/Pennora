-- Tentativas de login falhadas, por endereço (guardado só como hash) e um total global.
CREATE TABLE IF NOT EXISTS login_fail (k TEXT PRIMARY KEY, n INTEGER NOT NULL, first INTEGER NOT NULL, until INTEGER NOT NULL DEFAULT 0);
