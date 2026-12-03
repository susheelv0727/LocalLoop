import express from "express";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const dataDir = fileURLToPath(new URL("../data/", import.meta.url));
mkdirSync(dataDir, { recursive: true });
const db = new DatabaseSync(path.join(dataDir, "social.sqlite"));
db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
CREATE TABLE IF NOT EXISTS posts(id TEXT PRIMARY KEY, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS processed_ops(op_id TEXT PRIMARY KEY, reason TEXT);`);
const app = express();
app.use(express.json({ limit: "1mb" }));
const uuid = (x) =>
  typeof x === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
const validBody = (x) =>
  typeof x === "string" && x.trim().length > 0 && x.length <= 280;
app.get("/api/posts", async (req, res, next) => {
  try {
    const rows = db.prepare("SELECT data FROM posts").all();
    res
      .set("Cache-Control", "no-store")
      .json({ posts: rows.map((x) => JSON.parse(x.data)) });
  } catch (e) {
    next(e);
  }
});
app.post("/api/push", async (req, res, next) => {
  const ops = req.body?.operations;
  if (
    !Array.isArray(ops) ||
    ops.length > 100 ||
    ops.some((o) => !o || !uuid(o.opId) || !uuid(o.postId) || !uuid(o.actor))
  )
    return res.status(400).json({ error: "Invalid operation batch" });
  let transaction = false;
  try {
    db.exec("BEGIN IMMEDIATE");
    transaction = true;
    const acknowledged = [],
      rejected = [];
    for (const o of ops) {
      const seen = db
        .prepare("SELECT reason FROM processed_ops WHERE op_id=?")
        .get(o.opId);
      if (seen) {
        const reason = seen.reason;
        if (reason) rejected.push({ opId: o.opId, reason });
        else acknowledged.push(o.opId);
        continue;
      }
      const row = db.prepare("SELECT data FROM posts WHERE id=?").get(o.postId);
      let p = row ? JSON.parse(row.data) : null,
        reason = null;
      if (o.type === "create") {
        const f = o.fields?.post;
        if (
          p ||
          !validBody(f?.body) ||
          !Number.isFinite(Date.parse(f?.createdAt))
        )
          reason = "Invalid or duplicate post";
        else
          p = {
            id: o.postId,
            author: o.actor,
            body: f.body.trim(),
            createdAt: new Date(f.createdAt).toISOString(),
            deleted: 0,
            likedBy: [],
          };
      } else if (!p || p.deleted) reason = "Post missing or deleted";
      else if (o.type === "like" && typeof o.fields?.liked === "boolean")
        p = {
          ...p,
          likedBy: o.fields.liked
            ? [...new Set([...p.likedBy, o.actor])]
            : p.likedBy.filter((x) => x !== o.actor),
        };
      else if (p.author !== o.actor) reason = "Not the author";
      else if (o.type === "edit" && validBody(o.fields?.body))
        p = { ...p, body: o.fields.body.trim() };
      else if (o.type === "delete") p = { ...p, deleted: 1 };
      else reason = "Invalid mutation";
      if (!reason)
        db.prepare(
          "INSERT INTO posts(id,data) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data",
        ).run(o.postId, JSON.stringify(p));
      db.prepare("INSERT INTO processed_ops(op_id,reason) VALUES(?,?)").run(
        o.opId,
        reason,
      );
      if (reason) rejected.push({ opId: o.opId, reason });
      else acknowledged.push(o.opId);
    }
    db.exec("COMMIT");
    transaction = false;
    res.json({ acknowledged, rejected });
  } catch (e) {
    if (transaction) db.exec("ROLLBACK");
    next(e);
  }
});
const dist = fileURLToPath(new URL("../dist/", import.meta.url));
app.use(
  express.static(dist, {
    setHeaders(res, file) {
      if (file.endsWith("sw.js")) res.setHeader("Cache-Control", "no-cache");
    },
  }),
);
app.get("/", (req, res) => res.sendFile(path.join(dist, "index.html")));
app.use((err, req, res, _next) => {
  console.error(err);
  res.status(500).json({ error: "Server error" });
});
app.listen(Number(process.env.PORT || 3000), () =>
  console.log("LocalLoop: http://localhost:" + (process.env.PORT || 3000)),
);
