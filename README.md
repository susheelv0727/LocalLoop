# LocalLoop — offline-first social media demo

LocalLoop includes email/password accounts, searchable profiles, following, comments, and one-to-one messaging. Posts are still saved to IndexedDB first and sync when the signed-in user is online. Messages are stored in Neon and refreshed every 2.5 seconds while a conversation is open.

## Local setup

1. Copy `.env.example` to `.env` and set `DATABASE_URL` to the Neon connection string.
2. Generate a private `BETTER_AUTH_SECRET` (at least 32 characters). Set `BETTER_AUTH_URL=http://localhost:3000`.
3. Run `npm install`, then `npm run server` in one terminal and `npm run dev` in another.
4. Open the Vite URL and create an account. Better Auth and LocalLoop tables are created on first use.

For Vercel, set `DATABASE_URL`, `BETTER_AUTH_SECRET`, and `BETTER_AUTH_URL` in project environment variables. Do not commit `.env`.

A minimal X-style text feed with React, Dexie/IndexedDB, Express and SQLite. The browser always writes locally first. This is a learning project, not a production social network.

## Run in VS Code

Requirements: Node.js 22.13+, npm, and a modern browser. Extract the ZIP and open its `offline-social-no-docker` folder in VS Code. In its terminal:

```sh
npm install
npm run build
npm start
```

Open http://localhost:3000. Wait for the service worker to install, then reload once while online. For development with hot reload, run `npm run server` in one terminal and `npm run dev` in another; open the URL Vite prints (typically http://localhost:5173). The development server does not install a service worker. IndexedDB is origin-specific; the two ports have separate local databases.

## Deploy to Vercel

Import the `susheelv0727/LocalLoop` repository as a Vercel project. Connect a Neon Postgres database through the Vercel Marketplace and make its pooled connection string available to the project as `DATABASE_URL` for Production, Preview, and Development. The Vercel API functions create their tables on first use. The existing local SQLite database is only for `npm start`; Vercel uses Postgres and does not import SQLite data automatically.

Vercel serves the Vite build as static assets and runs `api/posts.js` and `api/push.js` as Node.js Functions. The browser still writes to IndexedDB first and syncs the outbox through those API routes when online.

## Test offline

1. Publish a post while online. Wait until pending operations reaches zero.
2. Click **Simulate offline** (pauses sync, not the real network). Add a post, edit it, like it, delete another post. The feed changes immediately and the pending count grows.
3. Click **Resume sync**. The outbox drains and the remote snapshot is fetched.
4. For real network loss, use Chrome DevTools > Network > Offline, or stop the API with Ctrl+C (the production app shell must already have been cached). Add/edit/delete posts, reload the page, and check that pending writes survive. Restore the connection/API and watch sync resume. The simulation switch itself resets on reload; use actual network offline for reload tests.
5. Open a separate browser profile or private window online, visit the same URL, and see the shared feed. Each browser profile gets its own anonymous ID. Like a post from the other profile; the original profile should reflect it after the next sync. Private storage may be temporary.

Inspect browser data: DevTools > Application > IndexedDB > localloop-v1. Stores: posts, outbox, meta. Inspect SQLite:

The server creates `data/social.sqlite` automatically. Open it with a SQLite viewer or run the following queries there.

```sql
SELECT id, data FROM posts;
SELECT COUNT(*) FROM processed_ops;
```

## Implementation map

- `src/main.jsx`: feed, composer, edit/delete/like, offline simulation and sync status.
- `src/db.js`: IndexedDB schema, anonymous device ID, transactional local mutations and outbox.
- `src/sync.js`: push batches (100), retry every five seconds while open, pull snapshots, durable acknowledgement and rejection logging, Web Locks when supported.
- `server/index.js`: local Express API and SQLite transactions for `npm start`.
- `api/posts.js`, `api/push.js`, `server/vercel-db.js`: Vercel API functions, Neon Postgres transactions and operation-ID deduplication.
- `sw.template`, `vite.config.js`: generated service worker caches the production application shell; API requests are never cached by it.
- `data/social.sqlite`: persistent server database, created at startup.

## Sync contract

POST /api/push accepts `{operations: [...]}`. Each operation includes opId, postId, actor, type and fields. The server returns acknowledged IDs and rejected IDs with reasons. An acknowledged/rejected operation is recorded in SQLite in the same transaction as its effect, so a lost response can safely be retried. A rejected mutation is removed from the queue, logged locally, and reconciled with the next server snapshot. GET /api/posts returns all posts, including deletion tombstones. Local pending edits are preserved during pulls. Likes are explicit per-user set/unset operations; text edits use last accepted server write; deletion is terminal. Rejected changes may be lost locally after reconciliation, and this demo does not provide recovery UI.

## Deliberate v0 limitations

- Text only (280 characters), no images, comments, follows, messaging or real accounts.
- Anonymous IDs are not authentication. Anyone with access to the API can impersonate IDs. Do not expose this development server publicly or use real personal data.
- Full feed snapshots and client-side filtering are deliberately simple; not appropriate for millions of posts. Next step: cursor-based deltas, indexed feed queries and selective replication.
- Sync runs only while the app is open, no service-worker background sync. The browser can evict local storage; offline data is not a backup. First visit must be online. HTTPS is required for service workers outside localhost.
- No production-grade conflict UI, log compaction, rate limits, or authorization. Local clock controls post order. Web Locks are required for reliable multi-tab synchronization; without them use one tab.
- Simulation does not cancel an already in-flight sync request. Status is not a guarantee of server reachability until a sync succeeds.
- PORT defaults to 3000; Vite proxy assumes 3000.

Stop the backend with Ctrl+C. To reset server data, stop it and remove the data directory. Clear browser site data separately to reset IndexedDB.
