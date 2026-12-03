import { createPool, ensureSchema } from '../server/vercel-db.js';
import { currentUser } from '../server/auth.js';
import { ensureSocialSchema } from '../server/social.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const user = await currentUser(req).catch(() => null);
  if (!user) return res.status(401).json({ error: 'Sign in required' });
  const pool = createPool();
  let client;
  try {
    client = await pool.connect();
    await ensureSchema(client);
    await ensureSocialSchema(client);
    const { rows } = await client.query(
      `SELECT p.data, u.name AS author_name, pr.username AS author_username
       FROM posts p JOIN "user" u ON u.id=p.data->>'author'
       JOIN profiles pr ON pr.user_id=u.id
       WHERE COALESCE((p.data->>'deleted')::int,0)=0
         AND (u.id=$1 OR EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=$1 AND f.followed_id=u.id))
       ORDER BY (p.data->>'createdAt')::timestamptz DESC LIMIT 100`, [user.id],
    );
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json({ posts: rows.map(row => ({ ...row.data, authorName: row.author_name, authorUsername: row.author_username })) });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: 'Server error' });
  } finally {
    if (client) client.release();
    await pool.end();
  }
}
