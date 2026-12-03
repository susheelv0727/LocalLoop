import { db } from "./db.js";
let running = false;
async function request(url, options = {}) {
  const res = await fetch(url, {
    ...options,
    signal: AbortSignal.timeout(10000),
    cache: "no-store",
  });
  if (!res.ok) throw Error(`Server returned ${res.status}`);
  return res.json();
}
// Web Locks prevent simultaneous syncs in different tabs on supported browsers.
export async function synchronize(report, paused = () => false) {
  if (running || paused()) return;
  running = true;
  const work = async () => {
    if (paused()) return;
    report("Syncing…");
    try {
      while (!paused()) {
        const batch = await db.outbox.orderBy("seq").limit(100).toArray();
        if (!batch.length) break;
        const { acknowledged, rejected } = await request("/api/push", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ operations: batch }),
        });
        const done = new Set([...acknowledged, ...rejected.map((x) => x.opId)]);
        if (batch.some((x) => !done.has(x.opId)))
          throw Error("Incomplete acknowledgement");
        await db.transaction("rw", db.outbox, db.meta, async () => {
          await db.outbox.bulkDelete(batch.map((x) => x.seq));
          if (rejected.length) {
            const old = (await db.meta.get("rejections"))?.value || [];
            await db.meta.put({
              key: "rejections",
              value: [...old, ...rejected].slice(-50),
            });
          }
        });
      }
      // Pull full snapshots for this small demo, not a scalable delta protocol.
      if (paused()) return;
      const { posts } = await request("/api/posts");
      await db.transaction("rw", db.posts, db.outbox, async () => {
        const pending = new Set(
          (await db.outbox.toArray()).map((x) => x.postId),
        );
        // Avoid overwriting writes made while the network request was in flight.
        const remote = new Set(posts.map((x) => x.id));
        for (const p of posts) if (!pending.has(p.id)) await db.posts.put(p);
        for (const id of await db.posts.toCollection().primaryKeys())
          if (!pending.has(id) && !remote.has(id)) await db.posts.delete(id);
      });
      report("Synced");
    } catch (e) {
      report(`Server unavailable / retrying (${e.message})`);
    }
  };
  try {
    if (navigator.locks)
      await navigator.locks.request(
        "localloop-sync",
        { ifAvailable: true },
        async (lock) => {
          if (lock) await work();
        },
      );
    else await work();
  } finally {
    running = false;
  }
}
