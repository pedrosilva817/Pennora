-- Valores internos do servidor (geração das sessões, ligação ao banco). Nunca enviados ao telemóvel tal como estão.
CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL);
