import { randomUUID } from 'node:crypto';
import { currentUser } from '../server/auth.js';
import { createPool, ensureSchema } from '../server/vercel-db.js';
import { ensureSocialSchema, validText } from '../server/social.js';

const handlePattern = /^[a-z0-9_]{3,24}$/;
const getAction = req => new URL(req.url, 'http://localhost').searchParams.get('action');

export default async function handler(req, res) {
  const user = await currentUser(req).catch(error => {
    console.error(error);
    return null;
  });
  if (!user) return res.status(401).json({ error: 'Sign in required' });

  const pool = createPool();
  let client;
  try {
    client = await pool.connect();
    await ensureSchema(client);
    await ensureSocialSchema(client);
    const action = getAction(req);

    if (action === 'profile' && req.method === 'GET') {
      const { rows } = await client.query('SELECT username, bio FROM profiles WHERE user_id = $1', [user.id]);
      return res.status(200).json({ profile: rows[0] ?? null, user: { id: user.id, name: user.name, email: user.email, image: user.image } });
    }

    if (action === 'profile' && req.method === 'POST') {
      const username = String(req.body?.username ?? '').trim().toLowerCase();
      const bio = String(req.body?.bio ?? '').trim().slice(0, 160);
      if (!handlePattern.test(username)) return res.status(400).json({ error: 'Handle must be 3–24 characters: lowercase letters, numbers, or underscores.' });
      const { rows } = await client.query(
        `INSERT INTO profiles(user_id, username, bio) VALUES($1, $2, $3)
         ON CONFLICT(user_id) DO UPDATE SET bio = EXCLUDED.bio
         RETURNING username, bio`, [user.id, username, bio],
      ).catch(async error => {
        if (error.code === '23505') return { rows: [], conflict: true };
        throw error;
      });
      if (!rows[0]) return res.status(409).json({ error: 'That handle is already taken.' });
      return res.status(200).json({ profile: rows[0] });
    }

    if (action === 'people' && req.method === 'GET') {
      const q = String(new URL(req.url, 'http://localhost').searchParams.get('q') ?? '').trim();
      if (q.length < 2) return res.status(200).json({ people: [] });
      const { rows } = await client.query(
        `SELECT u.id, u.name, u.image, p.username, p.bio,
           EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=$1 AND f.followed_id=u.id) AS following
         FROM profiles p JOIN "user" u ON u.id=p.user_id
         WHERE u.id <> $1 AND (p.username ILIKE $2 OR u.name ILIKE $2)
         ORDER BY p.username LIMIT 30`, [user.id, `%${q}%`],
      );
      return res.status(200).json({ people: rows });
    }

    if (action === 'follow' && ['POST', 'DELETE'].includes(req.method)) {
      const target = String(req.body?.userId ?? '');
      if (!target || target === user.id) return res.status(400).json({ error: 'Choose another user to follow.' });
      if (req.method === 'POST') {
        await client.query('INSERT INTO follows(follower_id, followed_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [user.id, target]);
      } else {
        await client.query('DELETE FROM follows WHERE follower_id=$1 AND followed_id=$2', [user.id, target]);
      }
      return res.status(200).json({ following: req.method === 'POST' });
    }

    if (action === 'feed' && req.method === 'GET') {
      const { rows } = await client.query(
        `SELECT p.data, u.name AS author_name, pr.username AS author_username
         FROM posts p JOIN "user" u ON u.id = p.data->>'author'
         JOIN profiles pr ON pr.user_id = u.id
         WHERE COALESCE((p.data->>'deleted')::int, 0) = 0
           AND (u.id = $1 OR EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=$1 AND f.followed_id=u.id))
         ORDER BY (p.data->>'createdAt')::timestamptz DESC LIMIT 100`, [user.id],
      );
      return res.status(200).json({ posts: rows.map(row => ({ ...row.data, authorName: row.author_name, authorUsername: row.author_username })) });
    }

    if (action === 'comments' && req.method === 'GET') {
      const postId = String(new URL(req.url, 'http://localhost').searchParams.get('postId') ?? '');
      const { rows } = await client.query(
        `SELECT c.id, c.post_id, c.body, c.created_at, u.name AS author_name, p.username AS author_username
         FROM comments c JOIN "user" u ON u.id=c.author_id JOIN profiles p ON p.user_id=u.id
         WHERE c.post_id=$1 ORDER BY c.created_at ASC LIMIT 100`, [postId],
      );
      return res.status(200).json({ comments: rows });
    }

    if (action === 'comments' && req.method === 'POST') {
      const { postId, body } = req.body ?? {};
      if (!postId || !validText(body, 500)) return res.status(400).json({ error: 'Comment must be 1–500 characters.' });
      const exists = await client.query(`SELECT 1 FROM posts WHERE id=$1 AND COALESCE((data->>'deleted')::int,0)=0`, [postId]);
      if (!exists.rowCount) return res.status(404).json({ error: 'Post not found.' });
      const { rows } = await client.query('INSERT INTO comments(id,post_id,author_id,body) VALUES($1,$2,$3,$4) RETURNING id,post_id,body,created_at', [randomUUID(), postId, user.id, body.trim()]);
      return res.status(201).json({ comment: { ...rows[0], author_name: user.name } });
    }

    if (action === 'chats' && req.method === 'GET') {
      const { rows } = await client.query(
        `SELECT c.id AS conversation_id, u.id AS user_id, u.name, u.image, p.username,
           m.body AS last_message, m.created_at AS last_message_at
         FROM conversations c
         JOIN "user" u ON u.id = CASE WHEN c.user_low=$1 THEN c.user_high ELSE c.user_low END
         JOIN profiles p ON p.user_id=u.id
         LEFT JOIN LATERAL (SELECT body,created_at FROM messages WHERE conversation_id=c.id ORDER BY created_at DESC LIMIT 1) m ON true
         WHERE c.user_low=$1 OR c.user_high=$1
         ORDER BY m.created_at DESC NULLS LAST`, [user.id],
      );
      return res.status(200).json({ chats: rows });
    }

    if (action === 'chats' && req.method === 'POST') {
      const other = String(req.body?.userId ?? '');
      if (!other || other === user.id) return res.status(400).json({ error: 'Choose another user.' });
      const [low, high] = [user.id, other].sort();
      const found = await client.query('SELECT id FROM profiles WHERE user_id=$1', [other]);
      if (!found.rowCount) return res.status(404).json({ error: 'User not found.' });
      await client.query('INSERT INTO conversations(id,user_low,user_high) VALUES($1,$2,$3) ON CONFLICT(user_low,user_high) DO NOTHING', [randomUUID(), low, high]);
      const { rows } = await client.query('SELECT id FROM conversations WHERE user_low=$1 AND user_high=$2', [low, high]);
      return res.status(200).json({ conversationId: rows[0].id });
    }

    if (action === 'messages' && req.method === 'GET') {
      const conversationId = String(new URL(req.url, 'http://localhost').searchParams.get('conversationId') ?? '');
      const member = await client.query('SELECT 1 FROM conversations WHERE id=$1 AND (user_low=$2 OR user_high=$2)', [conversationId, user.id]);
      if (!member.rowCount) return res.status(404).json({ error: 'Conversation not found.' });
      const { rows } = await client.query(
        `SELECT m.id,m.sender_id,m.body,m.created_at,u.name AS sender_name,p.username AS sender_username
         FROM messages m JOIN "user" u ON u.id=m.sender_id JOIN profiles p ON p.user_id=u.id
         WHERE m.conversation_id=$1 ORDER BY m.created_at DESC LIMIT 100`, [conversationId],
      );
      return res.status(200).json({ messages: rows.reverse() });
    }

    if (action === 'messages' && req.method === 'POST') {
      const { conversationId, body } = req.body ?? {};
      if (!conversationId || !validText(body, 4000)) return res.status(400).json({ error: 'Message must be 1–4000 characters.' });
      const { rows } = await client.query(
        `INSERT INTO messages(id,conversation_id,sender_id,body)
         SELECT $1,c.id,$3,$4 FROM conversations c WHERE c.id=$2 AND (c.user_low=$3 OR c.user_high=$3)
         RETURNING id,conversation_id,sender_id,body,created_at`, [randomUUID(), conversationId, user.id, body.trim()],
      );
      if (!rows[0]) return res.status(404).json({ error: 'Conversation not found.' });
      return res.status(201).json({ message: { ...rows[0], sender_name: user.name } });
    }

    return res.status(404).json({ error: 'Unknown social action.' });
  } catch (error) {
    console.error(error);
    if (error.code === '23505') return res.status(409).json({ error: 'That handle is already taken.' });
    return res.status(500).json({ error: 'Social service unavailable.' });
  } finally {
    if (client) client.release();
    await pool.end();
  }
}
