-- SPYNX engine D1 schema (idempotent; deploy.py applies it on every deploy)
CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT, t INTEGER);
CREATE TABLE IF NOT EXISTS counters (k TEXT PRIMARY KEY, n INTEGER NOT NULL DEFAULT 0, t INTEGER);
-- distinct wallets scanned: salted hash only (the address list itself is not kept)
CREATE TABLE IF NOT EXISTS scanned (h TEXT PRIMARY KEY, first INTEGER, last INTEGER, n INTEGER NOT NULL DEFAULT 1);
-- first transaction per (chain, address), keyed by a salted hash (a first tx never changes)
CREATE TABLE IF NOT EXISTS firsttx (h TEXT PRIMARY KEY, chain INTEGER NOT NULL, hash TEXT NOT NULL, block INTEGER, time INTEGER, t INTEGER);
-- Pons launches the engine has seen in the feed (for /api/stats)
CREATE TABLE IF NOT EXISTS launches (ca TEXT PRIMARY KEY, created_at INTEGER, first_seen INTEGER);
-- Q-Seed hourly pulses (hash chain)
CREATE TABLE IF NOT EXISTS pulses (
  n INTEGER PRIMARY KEY, hour INTEGER NOT NULL UNIQUE, qrng TEXT NOT NULL, source TEXT NOT NULL, block INTEGER NOT NULL, block_hash TEXT NOT NULL,
  prev_seed TEXT NOT NULL, seed TEXT NOT NULL, signer TEXT NOT NULL, sig TEXT NOT NULL, created INTEGER NOT NULL);
-- hours the QRNG could not be read (honest gaps)
CREATE TABLE IF NOT EXISTS seed_misses (hour INTEGER PRIMARY KEY, tries INTEGER NOT NULL DEFAULT 1, error TEXT, t INTEGER);
-- Q-Bind registry
CREATE TABLE IF NOT EXISTS bindings (
  id TEXT PRIMARY KEY, wallet TEXT NOT NULL, pq_alg TEXT NOT NULL, pq_pub TEXT NOT NULL, pq_pub_sha3 TEXT NOT NULL, pq_sig TEXT NOT NULL,
  wallet_sig TEXT NOT NULL, message TEXT NOT NULL, block INTEGER NOT NULL, block_hash TEXT NOT NULL, block_time INTEGER NOT NULL,
  issued INTEGER NOT NULL, created INTEGER NOT NULL, signer TEXT NOT NULL, receipt_sig TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS bindings_wallet ON bindings (wallet, created);
CREATE INDEX IF NOT EXISTS bindings_created ON bindings (created, id);
