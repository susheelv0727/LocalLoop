import { toNodeHandler } from 'better-auth/node';
import { auth, ensureAuthSchema } from './auth.js';

const nodeHandler = toNodeHandler(auth);

export async function handleAuth(req, res) {
  try {
    await ensureAuthSchema();
    return nodeHandler(req, res);
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: 'Authentication service unavailable' });
  }
}
