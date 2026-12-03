import Dexie from "dexie";
export const db = new Dexie("localloop-v1");
db.version(1).stores({
  posts: "id,createdAt,deleted",
  outbox: "++seq,&opId,postId",
  meta: "key",
});
// A stable anonymous device profile, not authentication.
export async function profile() {
  return db.transaction("rw", db.meta, async () => {
    let p = await db.meta.get("profile");
    if (!p) {
      p = { key: "profile", value: crypto.randomUUID() };
      await db.meta.put(p);
    }
    return p.value;
  });
}
// All mutations are applied locally first, together with the durable outbox.
export async function mutate(type, postId, fields = {}) {
  const actor = await profile();
  return db.transaction("rw", db.posts, db.outbox, async () => {
    const old = await db.posts.get(postId);
    let next;
    if (type === "create") {
      if (old) throw Error("Post already exists");
      next = {
        id: postId,
        author: actor,
        body: fields.body.trim(),
        createdAt: new Date().toISOString(),
        deleted: 0,
        likedBy: [],
      };
      if (!next.body || next.body.length > 280)
        throw Error("Post must contain 1–280 characters");
      fields = { post: next };
    } else {
      if (!old || old.deleted) throw Error("Post no longer exists");
      if (type !== "like" && old.author !== actor)
        throw Error("Only the author can edit or delete");
      if (type === "edit") {
        const body = fields.body.trim();
        if (!body || body.length > 280)
          throw Error("Post must contain 1–280 characters");
        fields = { body };
        next = { ...old, body };
      } else if (type === "delete") next = { ...old, deleted: 1 };
      else if (type === "like") {
        const liked = !old.likedBy.includes(actor);
        fields = { liked };
        next = {
          ...old,
          likedBy: liked
            ? [...old.likedBy, actor]
            : old.likedBy.filter((x) => x !== actor),
        };
      } else throw Error("Unknown mutation");
    }
    await db.posts.put(next);
    await db.outbox.add({
      opId: crypto.randomUUID(),
      postId,
      actor,
      type,
      fields,
    });
  });
}
