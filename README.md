# LocalLoop

LocalLoop is an offline-first social app with email/password accounts, profiles, a following feed, likes, comments, and private one-to-one chats.

## Features

- Create an account and choose a unique handle.
- Search for people, follow them, and see their posts in your feed.
- Like, comment on, edit, and delete posts. The server checks post ownership against your signed-in session.
- Start a private conversation with another profile. Messages are stored in Neon and refresh every 2.5 seconds while the chat is open.
- Browse cached posts and queue post changes in IndexedDB while offline. Queued post changes sync after reconnecting. Sending chat messages requires a connection.

## Local development

Requirements: Node.js 22.13+ and npm.

1. Copy `.env.example` to `.env`.
2. Set `DATABASE_URL` to the Neon Postgres connection string and set a private `BETTER_AUTH_SECRET` of at least 32 characters. Use `BETTER_AUTH_URL=http://localhost:3000`.
3. Run `npm install`.
4. Run `npm run server` in one terminal and `npm run dev` in another.
5. Open the Vite URL, usually `http://localhost:5173`, and create an account.

Auth and social tables are created on first use. Do not commit `.env` or expose its secrets.

## Vercel environment

Set `DATABASE_URL`, `BETTER_AUTH_SECRET`, and `BETTER_AUTH_URL` for the deployment. Production `BETTER_AUTH_URL` should be the canonical app origin. The app's API routes use Neon Postgres; they do not use SQLite on Vercel.

The current Vercel project has Deployment Protection enabled. Other people must be allowed through that protection before they can use the social app. The Git-connected deployment also needs a compatible Git clone path; otherwise deploy with Vercel CLI or an uploaded source build.

## Architecture

- `src/main.jsx`: account UI, feed, people search, comments, and messaging.
- `src/db.js` and `src/sync.js`: IndexedDB post cache and authenticated offline outbox.
- `server/auth.js`: Better Auth sessions backed by Neon.
- `server/social.js`: profile, follow, comment, conversation, and message tables.
- `api/auth/[...all].js`: authentication endpoints.
- `api/posts.js` and `api/push.js`: authenticated following feed and offline post sync.
- `api/social.js`: profile discovery, follows, comments, chat lists, and messages.

## Current MVP limits

Messages need an active network connection and use periodic refresh, not push delivery. The first version has no password reset/email verification, image uploads, blocking, notifications, or moderation tools. Add those before opening the app to a large public audience.
