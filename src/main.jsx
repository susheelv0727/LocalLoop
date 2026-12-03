import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { useLiveQuery } from "dexie-react-hooks";
import { db, profile, mutate } from "./db.js";
import { synchronize } from "./sync.js";
import "./style.css";
function App() {
  const [actor, setActor] = useState(""),
    [body, setBody] = useState(""),
    [editing, setEditing] = useState(null),
    [status, setStatus] = useState("Starting…"),
    [offline, setOffline] = useState(false),
    [connected, setConnected] = useState(navigator.onLine),
    [error, setError] = useState(""),
    [limit, setLimit] = useState(30);
  const paused = useRef(false);
  const sync = () =>
    synchronize(setStatus, () => paused.current || !navigator.onLine);
  const posts = useLiveQuery(
    () =>
      db.posts
        .orderBy("createdAt")
        .reverse()
        .filter((p) => !p.deleted)
        .limit(limit)
        .toArray(),
    [limit],
    [],
  );
  const count = useLiveQuery(
    () => db.posts.where("deleted").equals(0).count(),
    [],
    0,
  );
  const pending = useLiveQuery(() => db.outbox.count(), [], 0);
  const rejected = useLiveQuery(
    async () => (await db.meta.get("rejections"))?.value || [],
    [],
    [],
  );
  useEffect(() => {
    profile()
      .then(setActor)
      .catch((e) => setError(e.message));
    const online = () => {
      setConnected(true);
      sync();
    };
    const off = () => {
      setConnected(false);
      setStatus("Offline — changes saved locally");
    };
    window.addEventListener("online", online);
    window.addEventListener("offline", off);
    const timer = setInterval(sync, 5000);
    sync();
    return () => {
      clearInterval(timer);
      window.removeEventListener("online", online);
      window.removeEventListener("offline", off);
    };
  }, []);
  async function action(type, id, fields) {
    try {
      setError("");
      await mutate(type, id, fields);
      sync();
      return true;
    } catch (e) {
      setError(e.message);
      return false;
    }
  }
  async function submit(e) {
    e.preventDefault();
    if (
      await action(
        editing ? "edit" : "create",
        editing || crypto.randomUUID(),
        { body },
      )
    ) {
      setBody("");
      setEditing(null);
    }
  }
  function toggle() {
    paused.current = !paused.current;
    setOffline(paused.current);
    if (paused.current) setStatus("Offline simulation — sync paused");
    else sync();
  }
  return (
    <div className="layout">
      <aside>
        <div className="brand">
          <span className="logo">↻</span> LocalLoop
        </div>
        <p className="tag">Social, even without signal.</p>
        <nav>
          <strong>⌂ &nbsp; Home feed</strong>
          <span>◎ &nbsp; Local profile</span>
        </nav>
        <div className="profile">
          <span className="avatar">Y</span>
          <div>
            <b>You</b>
            <small>@{actor.slice(0, 8) || "loading"}</small>
          </div>
        </div>
      </aside>
      <main>
        <header>
          <div>
            <small>YOUR TIMELINE</small>
            <h1>Home</h1>
          </div>
          <span className={"pill " + (offline || !connected ? "warn" : "")}>
            {offline || !connected ? "● Offline" : "● Network available"}
          </span>
        </header>
        <section className="composer">
          <form onSubmit={submit}>
            <label htmlFor="post">
              {editing ? "Edit your post" : "What’s happening?"}
            </label>
            <textarea
              id="post"
              value={body}
              onChange={(e) => setBody(e.target.value)}
              maxLength={280}
              placeholder="Share something with the world…"
            />
            <div className="composefoot">
              <small>{body.length}/280</small>
              <div>
                {editing && (
                  <button
                    type="button"
                    className="quiet"
                    onClick={() => {
                      setEditing(null);
                      setBody("");
                    }}
                  >
                    Cancel
                  </button>
                )}{" "}
                <button disabled={!actor || !body.trim()}>
                  {editing ? "Save changes" : "Post"}
                </button>
              </div>
            </div>
          </form>
        </section>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <div className="feedhead">
          <b>Latest posts</b>
          <small>{count} posts on this device</small>
        </div>
        {posts.length === 0 && (
          <section className="empty">
            <h2>Start the conversation</h2>
            <p>Your first post will be saved here, even when you’re offline.</p>
          </section>
        )}
        {posts.map((p) => (
          <article key={p.id}>
            <div className="posttop">
              <span className="avatar">
                {p.author === actor ? "Y" : p.author.slice(0, 1).toUpperCase()}
              </span>
              <div>
                <b>{p.author === actor ? "You" : "Member"}</b>
                <small>
                  @{p.author.slice(0, 8)} ·{" "}
                  {new Date(p.createdAt).toLocaleString()}
                </small>
              </div>
            </div>
            <p className="postbody">{p.body}</p>
            <div className="actions">
              <button
                className={
                  "quiet " + (p.likedBy.includes(actor) ? "liked" : "")
                }
                onClick={() => action("like", p.id)}
                aria-label={p.likedBy.includes(actor) ? "Unlike" : "Like"}
              >
                {p.likedBy.includes(actor) ? "♥" : "♡"} {p.likedBy.length}
              </button>
              {p.author === actor && (
                <>
                  <button
                    className="quiet"
                    onClick={() => {
                      setEditing(p.id);
                      setBody(p.body);
                      document.getElementById("post").focus();
                    }}
                  >
                    Edit
                  </button>
                  <button
                    className="quiet danger"
                    onClick={() => {
                      if (confirm("Delete this post?")) action("delete", p.id);
                    }}
                  >
                    Delete
                  </button>
                </>
              )}
            </div>
          </article>
        ))}
        {count > limit && (
          <button className="quiet" onClick={() => setLimit((x) => x + 30)}>
            Load more
          </button>
        )}
      </main>
      <aside className="inspector">
        <h2>Sync monitor</h2>
        <p className="tag">Watch the local-first architecture in action.</p>
        <div className="metric">
          <small>LOCAL POSTS</small>
          <strong>{count}</strong>
        </div>
        <div className="metric">
          <small>PENDING OPERATIONS</small>
          <strong className={pending ? "amber" : ""}>{pending}</strong>
        </div>
        <p role="status" className="status">
          {offline || !connected ? "Offline — local CRUD enabled" : status}
        </p>
        <button className="wide secondary" onClick={toggle}>
          {offline ? "Resume sync" : "Simulate offline"}
        </button>
        <button
          className="wide quiet"
          disabled={offline || !connected}
          onClick={sync}
        >
          Sync now
        </button>
        <div className="explain">
          <b>How it works</b>
          <p>
            Every write goes to IndexedDB first. Pending operations are sent to
            SQLite when the server is reachable.
          </p>
        </div>
        {rejected.length > 0 && (
          <div className="error">
            <b>Rejected operations ({rejected.length})</b>
            {rejected.slice(-3).map((x) => (
              <p key={x.opId}>{x.reason}</p>
            ))}
          </div>
        )}
      </aside>
    </div>
  );
}
createRoot(document.getElementById("root")).render(<App />);
if (import.meta.env.PROD && "serviceWorker" in navigator)
  navigator.serviceWorker.register("/sw.js").catch(console.error);
