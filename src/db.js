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
      -- pending | declined | expired | failed | sending | sent | refunding | refunded | review
      status TEXT NOT NULL,
      payment_id TEXT UNIQUE,
      note TEXT,
      reported INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      checked_at INTEGER NOT NULL DEFAULT 0,
      settled_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS messages_phone ON messages (phone, settled_at);
    CREATE INDEX IF NOT EXISTS messages_status ON messages (status, created_at);
    CREATE TABLE IF NOT EXISTS blocked (phone TEXT PRIMARY KEY, created_at INTEGER NOT NULL);
  `);
  return db;
}
