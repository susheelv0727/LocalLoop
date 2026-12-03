import { createPool, ensureSchema } from '../server/vercel-db.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const pool = createPool();
  let client;
  try {
    client = await pool.connect();
    await ensureSchema(client);
    const { rows } = await client.query('SELECT data FROM posts');
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json({ posts: rows.map(row => row.data) });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: 'Server error' });
  } finally {
    if (client) client.release();
    await pool.end();
  }
}
