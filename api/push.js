import { createPool, ensureSchema } from '../server/vercel-db.js';
import { currentUser } from '../server/auth.js';

const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const validActor = value => typeof value === 'string' && value.length > 0 && value.length <= 128;
const validBody = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 280;

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const operations = req.body?.operations;
  if (!Array.isArray(operations) || operations.length > 100 || operations.some(operation =>
    !operation || !uuid(operation.opId) || !uuid(operation.postId) || !validActor(operation.actor)
  )) {
    return res.status(400).json({ error: 'Invalid operation batch' });
  }

  const user = await currentUser(req).catch(() => null);
  if (!user) return res.status(401).json({ error: 'Sign in required' });
  if (operations.some(operation => operation.actor !== user.id)) {
    return res.status(403).json({ error: 'Queued changes belong to a different signed-in account.' });
  }

  const pool = createPool();
  let client;
  let transaction = false;
  try {
    client = await pool.connect();
    await ensureSchema(client);
    await client.query('BEGIN');
    transaction = true;
    // Keep the idempotency check and post update atomic across concurrent function calls.
    await client.query('LOCK TABLE processed_ops, posts IN SHARE ROW EXCLUSIVE MODE');

    const acknowledged = [];
    const rejected = [];
    for (const operation of operations) {
      const seen = await client.query('SELECT reason FROM processed_ops WHERE op_id = $1', [operation.opId]);
      if (seen.rowCount) {
        const reason = seen.rows[0].reason;
        if (reason) rejected.push({ opId: operation.opId, reason });
        else acknowledged.push(operation.opId);
        continue;
      }

      const result = await client.query('SELECT data FROM posts WHERE id = $1', [operation.postId]);
      let post = result.rows[0]?.data ?? null;
      let reason = null;

      if (operation.type === 'create') {
        const draft = operation.fields?.post;
        if (post || !validBody(draft?.body) || !Number.isFinite(Date.parse(draft?.createdAt))) {
          reason = 'Invalid or duplicate post';
        } else {
          post = {
            id: operation.postId,
            author: operation.actor,
            body: draft.body.trim(),
            createdAt: new Date(draft.createdAt).toISOString(),
            deleted: 0,
            likedBy: [],
          };
        }
      } else if (!post || post.deleted) {
        reason = 'Post missing or deleted';
      } else if (operation.type === 'like' && typeof operation.fields?.liked === 'boolean') {
        const likedBy = Array.isArray(post.likedBy) ? post.likedBy : [];
        post = {
          ...post,
          likedBy: operation.fields.liked
            ? [...new Set([...likedBy, operation.actor])]
            : likedBy.filter(actor => actor !== operation.actor),
        };
      } else if (post.author !== operation.actor) {
        reason = 'Not the author';
      } else if (operation.type === 'edit' && validBody(operation.fields?.body)) {
        post = { ...post, body: operation.fields.body.trim() };
      } else if (operation.type === 'delete') {
        post = { ...post, deleted: 1 };
      } else {
        reason = 'Invalid mutation';
      }

      if (!reason) {
        await client.query(
          'INSERT INTO posts (id, data) VALUES ($1, $2::jsonb) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data',
          [operation.postId, JSON.stringify(post)],
        );
      }
      await client.query('INSERT INTO processed_ops (op_id, reason) VALUES ($1, $2)', [operation.opId, reason]);
      if (reason) rejected.push({ opId: operation.opId, reason });
      else acknowledged.push(operation.opId);
    }

    await client.query('COMMIT');
    transaction = false;
    return res.status(200).json({ acknowledged, rejected });
  } catch (error) {
    if (transaction && client) await client.query('ROLLBACK').catch(() => {});
    console.error(error);
    return res.status(500).json({ error: 'Server error' });
  } finally {
    if (client) client.release();
    await pool.end();
  }
}
