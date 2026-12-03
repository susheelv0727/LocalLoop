import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { toNodeHandler } from 'better-auth/node';
import { auth, ensureAuthSchema } from './auth.js';
import postsHandler from '../api/posts.js';
import pushHandler from '../api/push.js';
import socialHandler from '../api/social.js';

const app = express();
const authHandler = toNodeHandler(auth);
app.all('/api/auth/*', async (req, res) => {
  try {
    await ensureAuthSchema();
    return authHandler(req, res);
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: 'Authentication service unavailable' });
  }
});
app.use(express.json({ limit: '1mb' }));
app.all('/api/posts', postsHandler);
app.all('/api/push', pushHandler);
app.all('/api/social', socialHandler);

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
app.use(express.static(dist, { setHeaders(res, file) {
  if (file.endsWith('sw.js')) res.setHeader('Cache-Control', 'no-cache');
} }));
app.get('/', (req, res) => res.sendFile(path.join(dist, 'index.html')));
app.use((err, req, res, _next) => {
  console.error(err);
  res.status(500).json({ error: 'Server error' });
});

const port = Number(process.env.PORT || 3000);
app.listen(port, () => console.log(`LocalLoop: http://localhost:${port}`));
