import { Pool } from '@neondatabase/serverless';

export function createPool() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('DATABASE_URL is not configured');
  return new Pool({ connectionString });
}

export async function ensureSchema(client) {
  await client.query(`CREATE TABLE IF NOT EXISTS posts (
    id TEXT PRIMARY KEY,
    data JSONB NOT NULL
  )`);
  await client.query(`CREATE TABLE IF NOT EXISTS processed_ops (
    op_id TEXT PRIMARY KEY,
    reason TEXT
  )`);
}
