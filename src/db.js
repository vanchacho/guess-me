import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export function openDb(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      block_token TEXT NOT NULL UNIQUE,
      phone TEXT,
      text TEXT,
      -- pending | checking | unpaid | declined | expired | failed
      -- sending | sent | refunding | refunded | review
      status TEXT NOT NULL,
      payment_id TEXT UNIQUE,
      note TEXT,
      reported INTEGER NOT NULL DEFAULT 0,
      attempts INTEGER NOT NULL DEFAULT 0,
      reason TEXT,
      created_at INTEGER NOT NULL,
      checked_at INTEGER NOT NULL DEFAULT 0,
      settled_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS messages_phone ON messages (phone, settled_at);
    CREATE INDEX IF NOT EXISTS messages_status ON messages (status, created_at);
    CREATE TABLE IF NOT EXISTS proofs (
      message_id TEXT PRIMARY KEY REFERENCES messages (id),
      type TEXT NOT NULL, sha256 TEXT NOT NULL, image BLOB NOT NULL, created_at INTEGER NOT NULL,
      ai TEXT
    );
    CREATE INDEX IF NOT EXISTS proofs_sha ON proofs (sha256);
    CREATE TABLE IF NOT EXISTS used_tx (tx TEXT PRIMARY KEY, message_id TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS blocked (phone TEXT PRIMARY KEY, created_at INTEGER NOT NULL);
  `);
  return db;
}
