import { createHash } from 'node:crypto';
import pg from 'pg';

export function createPool() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
  const pool = new pg.Pool({
    connectionString: process.env.DATABASE_URL,
    connectionTimeoutMillis: 3500,
  });
  pool.on('error', (error) => console.error('Idle database connection failed:', error.code || error.name));
  return pool;
}

export const digest = (value) => createHash('sha256').update(value).digest('hex');

export async function migrate(db) {
  await db.query(`
    CREATE TABLE IF NOT EXISTS pairing_codes (
      hash text PRIMARY KEY, expires timestamptz NOT NULL
    );
    CREATE TABLE IF NOT EXISTS devices (
      hash text PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS entries (
      id uuid PRIMARY KEY, kind text NOT NULL, started_at timestamptz NOT NULL,
      ended_at timestamptz, amount integer, source text NOT NULL,
      CONSTRAINT valid_kind CHECK (
        (kind = 'feed' AND amount IS NOT NULL AND amount > 0 AND ended_at IS NULL) OR
        (kind = 'nap' AND amount IS NULL AND (ended_at IS NULL OR ended_at >= started_at))
      )
    );
    CREATE UNIQUE INDEX IF NOT EXISTS one_open_nap ON entries (kind)
      WHERE kind = 'nap' AND ended_at IS NULL;
    CREATE INDEX IF NOT EXISTS entries_started ON entries (started_at DESC);
    CREATE TABLE IF NOT EXISTS voice_requests (
      id text PRIMARY KEY, action text NOT NULL, amount integer, reply text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    );
  `);
}

export async function transaction(pool, action) {
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    const result = await action(db);
    await db.query('COMMIT');
    return result;
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally {
    db.release();
  }
}
