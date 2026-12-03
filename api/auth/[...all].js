import { toNodeHandler } from 'better-auth/node';
import { auth, ensureAuthSchema } from '../../server/auth.js';

export const config = { api: { bodyParser: false } };

export default async function handler(req, res) {
  try {
    await ensureAuthSchema();
    return toNodeHandler(auth)(req, res);
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: 'Authentication service unavailable' });
  }
}
