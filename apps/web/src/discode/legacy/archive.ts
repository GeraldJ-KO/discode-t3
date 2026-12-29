import * as Schema from "effect/Schema";
import { randomUUID } from "../../lib/utils";

const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const Manifest = Schema.Struct({
  source: Schema.Literals(["statev2.sqlite", "hub.sqlite"]),
  entitiesSha256: Schema.optional(Schema.String),
  chat: Schema.Struct({
    messages: Count,
    deletedMessages: Count,
    channels: Schema.Array(Schema.Struct({
      channelId: Schema.NonEmptyString,
      label: Schema.String,
      messages: Count,
      deleted: Count,
      threads: Schema.Array(Schema.Struct({
        threadId: Schema.NonEmptyString,
        projectId: Schema.NullOr(Schema.String),
        title: Schema.NullOr(Schema.String),
      })),
    })),
  }),
});
const Message = Schema.Struct({
  id: Schema.NonEmptyString,
  channelId: Schema.NonEmptyString,
  content: Schema.String,
  createdAt: Schema.String,
  deletedAt: Schema.NullOr(Schema.String),
  authorName: Schema.String,
  replyToMessageId: Schema.NullOr(Schema.String),
  sequence: Count,
  pinned: Schema.Boolean,
  attachments: Schema.optional(Schema.Array(Schema.Struct({
    id: Schema.String,
    name: Schema.String,
  }))),
});
const decodeManifest = Schema.decodeUnknownSync(Schema.fromJsonString(Manifest));
const decodeMessage = Schema.decodeUnknownSync(Message);
type Post = typeof Message.Type;
export type Archive = { chat: typeof Manifest.Type["chat"]; posts: Post[] };
export type ArchiveInfo = {
  id: string;
  name: string;
  source: string;
  messages: number;
  environment: string;
};

export async function parseArchive(manifest: File, entities: File, label: string) {
  if (manifest.size > 32 * 1024 * 1024 || entities.size > 128 * 1024 * 1024) {
    throw new Error("The viewer accepts a manifest up to 32 MB and entities up to 128 MB. Use index.html for larger archives.");
  }
  const { chat, source, entitiesSha256 } = decodeManifest(await manifest.text());
  if (entitiesSha256) {
    if (!crypto.subtle) throw new Error("Open the desktop app or a secure browser origin to verify this archive.");
    const hash = await crypto.subtle.digest("SHA-256", await entities.arrayBuffer());
    const hex = Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
    if (hex !== entitiesSha256) throw new Error("The posts file does not match this manifest.");
  }
  const remaining = new Map(chat.channels.map((c) => [c.channelId, { posts: c.messages, deleted: c.deleted }]));
  if (remaining.size !== chat.channels.length) throw new Error("Duplicate channel identifiers.");
  const ids = new Set<string>();
  const posts: Post[] = [];
  let deleted = 0;
  const lines = (await entities.text()).split("\n");
  for (const [index, line] of lines.entries()) {
    if (!line.trim()) continue;
    if (index % 1000 === 999) await new Promise((resolve) => setTimeout(resolve, 0));
    const row: unknown = JSON.parse(line);
    if (!row || typeof row !== "object" || !("kind" in row)) throw new Error("Invalid archive entity.");
    if (row.kind !== "message") continue;
    if (!("value" in row)) throw new Error("Missing post.");
    const post = decodeMessage(row.value);
    const channel = remaining.get(post.channelId);
    if (!channel || ids.has(post.id)) throw new Error("Duplicate post or unknown channel.");
    ids.add(post.id);
    channel.posts--;
    if (post.deletedAt !== null) {
      channel.deleted--;
      deleted++;
    }
    posts.push(post);
  }
  if (posts.length !== chat.messages || deleted !== chat.deletedMessages ||
    [...remaining.values()].some((c) => c.posts || c.deleted)) {
    throw new Error("Post counts differ from the conversion manifest.");
  }
  const info: ArchiveInfo = {
    id: randomUUID(),
    name: label.trim() || (source === "hub.sqlite" ? "Shared hub" : "Legacy server"),
    source,
    messages: posts.length,
    environment: "",
  };
  posts.sort((a, b) => b.sequence - a.sequence);
  return { info, archive: { chat, posts } };
}

// Keep each import atomic. Listing saved archives never loads their transcripts.
function transact<T>(mode: IDBTransactionMode, run: (tx: IDBTransaction) => IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    const request = indexedDB.open("discode-legacy-archives", 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("archives");
      request.result.createObjectStore("catalog");
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction(["archives", "catalog"], mode);
      try {
        const result = run(tx);
        tx.oncomplete = () => resolve(result.result);
        tx.onabort = () => reject(tx.error);
      } catch (error) {
        tx.abort();
        reject(error);
      } finally {
        db.close();
      }
    };
  });
}

export const listArchives = () =>
  transact<ArchiveInfo[]>("readonly", (tx) => tx.objectStore("catalog").getAll());
export const readArchive = (id: string) =>
  transact<Archive | undefined>("readonly", (tx) => tx.objectStore("archives").get(id));
export const saveArchive = (info: ArchiveInfo, archive: Archive) =>
  transact("readwrite", (tx) => {
    tx.objectStore("archives").add(archive, info.id);
    return tx.objectStore("catalog").add(info, info.id);
  });
export const forgetArchive = (id: string) =>
  transact("readwrite", (tx) => {
    tx.objectStore("archives").delete(id);
    return tx.objectStore("catalog").delete(id);
  });
export const mapArchive = (info: ArchiveInfo) =>
  transact("readwrite", (tx) => {
    const catalog = tx.objectStore("catalog");
    const current = catalog.get(info.id);
    current.onsuccess = () => {
      if (current.result) catalog.put(info, info.id);
      else tx.abort();
    };
    return current;
  });
