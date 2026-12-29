import { executeAtomQuery } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { fileContentRevision } from "@t3tools/shared/fileContentRevision";
import * as Schema from "effect/Schema";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { projectEnvironment } from "../../state/projects";
import type { RoomData } from "../roomState";
import { Message, type Post } from "./archive";

export type Legacy = NonNullable<RoomData["legacy"]>;
const pageSize = 32;
const maxBytes = 900_000;
const maxPages = 10_000;
const digestPattern = /^[0-9a-f]{64}$/;
const Index = Schema.Struct({
  version: Schema.Literal(1),
  room: Schema.String,
  channel: Schema.String,
  posts: Schema.Int,
  hashes: Schema.Array(Schema.String.check(Schema.isPattern(digestPattern))).check(Schema.isMaxLength(maxPages)),
});
const decodeIndex = Schema.decodeUnknownSync(Schema.fromJsonString(Index));
const decodePage = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Array(Message).check(Schema.isMaxLength(pageSize))));
const hash = (text: string) => fileContentRevision(text).split(":")[1]!;
const bytes = (text: string) => new TextEncoder().encode(text).byteLength;

// No user-provided channel identifier or filename becomes part of a workspace path.
function filename(digest: string, page?: number) {
  if (!digestPattern.test(digest) || (page !== undefined &&
    (!Number.isSafeInteger(page) || page < 0 || page >= maxPages))) {
    throw new Error("Invalid timeline location.");
  }
  return ".discode/legacy/" + digest + "/" + (page ?? "index") + ".json";
}

async function read(environmentId: EnvironmentId, cwd: string, relativePath: string, allowMissing = false) {
  const result = await executeAtomQuery(
    appAtomRegistry,
    projectEnvironment.readFile({ environmentId, input: { cwd, relativePath, allowMissing } }),
    { label: "Read channel history", reportFailure: false, refresh: true },
  );
  if (result._tag !== "Success" || result.value.truncated || result.value.readOnly) {
    throw new Error("Cannot read the channel history. Check the host connection and file permissions.");
  }
  if (allowMissing && result.value.exists !== false) throw new Error("A history file already exists. Nothing was replaced.");
  return result.value.contents;
}

export async function uploadTimeline(input: {
  id: EnvironmentId;
  cwd: string;
  room: string;
  channelId: string;
  source: string;
  posts: readonly Post[];
  signal: AbortSignal;
  write: (relativePath: string, contents: string) => Promise<void>;
  progress: (text: string) => void;
}): Promise<Legacy> {
  const { id, cwd, channelId, source, posts, signal, progress } = input;
  const pages: { start: number; end: number }[] = [];
  const hashes: string[] = [];
  let start = 0;
  let size = 2;
  const finish = (end: number) => {
    if (end <= start) return;
    pages.push({ start, end });
    hashes.push(hash(JSON.stringify(posts.slice(start, end))));
    start = end;
    size = 2;
  };
  // Stage only offsets and hashes. Keep the archive in memory once, even on
  // machines with very large message bodies. Stop before uploading on overflow.
  for (const [i, post] of posts.entries()) {
    if (post.channelId !== channelId || post.deletedAt !== null) throw new Error("Unexpected archive record.");
    const length = bytes(JSON.stringify(post)) + 1;
    if (length + 2 > maxBytes) throw new Error("A single post exceeds the 900 KB limit. Use the offline archive.");
    if (size + length > maxBytes || i - start === pageSize) finish(i);
    size += length;
    if (i % 512 === 511) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      signal.throwIfAborted();
    }
  }
  finish(posts.length);
  const index = JSON.stringify({ version: 1, room: input.room, channel: channelId, posts: posts.length, hashes });
  if (pages.length > maxPages || bytes(index) > maxBytes) throw new Error("This timeline is too large. Use the offline archive.");
  // The unique room key makes every import a new namespace, even for the same
  // transcript. Stock hosts support revision checks only on existing files.
  const digest = hash(index);
  const create = async (relativePath: string, contents: string) => {
    signal.throwIfAborted();
    await read(id, cwd, relativePath, true);
    signal.throwIfAborted();
    await input.write(relativePath, contents);
  };
  for (const [i, page] of pages.entries()) {
    progress("Copying page " + (i + 1) + " of " + pages.length);
    await create(filename(digest, i), JSON.stringify(posts.slice(page.start, page.end)));
  }
  await create(filename(digest), index);
  return { channelId, source, digest, pages: pages.length, posts: posts.length };
}

export async function loadTimeline(id: EnvironmentId, cwd: string, legacy: Legacy) {
  const text = await read(id, cwd, filename(legacy.digest));
  if (hash(text) !== legacy.digest) throw new Error("Timeline index changed.");
  const index = decodeIndex(text);
  if (index.channel !== legacy.channelId || index.posts !== legacy.posts || index.hashes.length !== legacy.pages) {
    throw new Error("Timeline metadata changed.");
  }
  return async (page: number) => {
    if (!index.hashes[page]) throw new Error("Unknown timeline page.");
    const contents = await read(id, cwd, filename(legacy.digest, page));
    if (hash(contents) !== index.hashes[page]) throw new Error("Timeline page changed.");
    const posts = decodePage(contents);
    if (posts.some((post) => post.channelId !== legacy.channelId || post.deletedAt !== null)) {
      throw new Error("Timeline page contains unexpected messages.");
    }
    return posts;
  };
}
