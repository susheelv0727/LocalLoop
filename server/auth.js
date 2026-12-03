import { betterAuth } from 'better-auth';
import { getMigrations } from 'better-auth/db/migration';
import { fromNodeHeaders } from 'better-auth/node';
import { Pool } from '@neondatabase/serverless';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

export const auth = betterAuth({
  database: pool,
  secret: process.env.BETTER_AUTH_SECRET,
  baseURL: process.env.BETTER_AUTH_URL,
  emailAndPassword: { enabled: true },
  trustedOrigins: [
    'http://localhost:3000',
    'http://localhost:5173',
    'https://localloop-pearl.vercel.app',
    'https://localloop-susheels-projects-a2b891ab.vercel.app',
    'https://*.vercel.app',
  ],
  session: { cookieCache: { enabled: true, maxAge: 300 } },
});

let migration;
export async function ensureAuthSchema() {
  if (!migration) {
    migration = getMigrations(auth.options).then(({ runMigrations }) => runMigrations());
  }
  await migration;
}

export async function currentUser(req) {
  await ensureAuthSchema();
  const session = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
  return session?.user ?? null;
}
