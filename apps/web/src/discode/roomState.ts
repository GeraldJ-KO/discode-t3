import { EnvironmentId, ProjectId, ThreadId, MessageId, CommandId } from "@t3tools/contracts/baseSchemas";
import { fileContentRevision } from "@t3tools/shared/fileContentRevision";
import * as Schema from "effect/Schema";
import * as Atom from "effect/reactivity/Atom";
import { useAtomValue } from "@effect/atom-react";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { randomUUID } from "../lib/utils";
import { useAtomCommand } from "../state/use-atom-command";
import { projectEnvironment } from "../state/projects";
import { useEnvironmentQuery } from "../state/query";
import { aliasPattern } from "./agentAddress";

const Member = Schema.Struct({ name: Schema.String.check(Schema.isPattern(aliasPattern)), threadId: ThreadId });
const Assignment = Schema.Struct({
  name: Schema.String, model: Schema.String, instanceId: Schema.String,
});
const Item = Schema.Struct({
  id: Schema.String.check(Schema.isPattern(/^[a-z0-9-]{1,64}$/i)), title: Schema.String, brief: Schema.String,
  stage: Schema.Literals(["planned", "requested", "review", "done", "cancelled"]),
  attempt: Schema.Int, runId: Schema.optional(Schema.String),
  previousRuns: Schema.optional(Schema.Array(Schema.String)),
  assignees: Schema.Array(Assignment).check(Schema.isMaxLength(6)),
});
export const Post = Schema.Struct({
  id: Schema.String, at: Schema.String, text: Schema.String,
  to: Schema.Array(Schema.Struct({
    ...Member.fields, messageId: MessageId, commandId: Schema.optional(CommandId),
  })).check(Schema.isMaxLength(6)),
});
export type ChannelPost = typeof Post.Type;
const Room = Schema.Struct({
  posts: Schema.optional(Schema.Array(Post)),
  pages: Schema.optional(Schema.Array(Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9-]+$/)))),
  past: Schema.optional(Schema.Array(Member)),
  name: Schema.optional(Schema.String),
  archived: Schema.optional(Schema.Boolean),
  members: Schema.Array(Member).check(Schema.isMaxLength(6)),
  linked: Schema.optional(Schema.Array(ThreadId)),
  items: Schema.Array(Item),
  legacy: Schema.optional(Schema.Struct({
    channelId: Schema.String, source: Schema.String, digest: Schema.String,
    pages: Schema.Int, posts: Schema.Int,
  })),
});
const Book = Schema.Struct({
  version: Schema.Literal(1), environmentId: EnvironmentId, projectId: ProjectId,
  rooms: Schema.Record(Schema.String, Room),
});
export type RoomData = typeof Room.Type;
export type PlanItem = typeof Item.Type;
export type AgentMember = typeof Member.Type;
type RoomBook = typeof Book.Type;
const decode = Schema.decodeUnknownSync(Schema.fromJsonString(Book));
const blank: RoomData = { members: [], items: [] };
const hex = (value: string) => Array.from(new TextEncoder().encode(value),
  b => b.toString(16).padStart(2, "0")).join("");

export function useRoomFiles(environmentId: EnvironmentId | undefined, projectId: ProjectId | undefined, cwd?: string) {
  const root = useEnvironmentQuery(environmentId && cwd ? projectEnvironment.listEntries({
    environmentId, input: { cwd, directoryPath: "" },
  }) : null);
  const hasDirectory = root.data?.entries.some(e => e.kind === "directory" && e.path === ".discode");
  const entries = useEnvironmentQuery(environmentId && cwd && hasDirectory ? projectEnvironment.listEntries({
    environmentId, input: { cwd, directoryPath: ".discode" },
  }) : null);
  const prefix = ".discode/book-" + hex(projectId ?? "") + "-";
  const legacy = ".discode/rooms-" + encodeURIComponent(projectId ?? "") + ".json";
  const paths = useMemo(() => entries.data?.entries.filter(e => e.kind === "file" &&
    (e.path === legacy || (e.path.startsWith(prefix) && e.path.endsWith(".json"))))
    .map(e => e.path).sort() ?? [], [entries.data, prefix, legacy]);
  const sources = useMemo(() => environmentId && cwd ? paths.map(relativePath =>
    projectEnvironment.readFile({ environmentId, input: { cwd, relativePath } })) : [], [environmentId, cwd, paths]);
  const states = useAtomValue(useMemo(() => Atom.make(get => sources.map(atom => get(atom))), [sources]));
  const result = useMemo(() => {
    const rooms: Record<string, RoomData> = Object.create(null);
    const files: { book: RoomBook; path: string; revision: string }[] = [];
    const owners = new Map<string, { index: number; original: string }>();
    const empty = { rooms, files, owners };
    try {
      for (const [index, state] of states.entries()) {
        if (state._tag === "Failure") throw Error();
        if (state._tag !== "Success") return { ...empty, waiting: true };
        const data = state.value;
        if (data.truncated || data.readOnly || data.exists === false) throw Error();
        const book = decode(data.contents);
        if (book.environmentId !== environmentId || book.projectId !== projectId) throw Error();
        const path = paths[index]!;
        files.push({ book, path, revision: fileContentRevision(data.contents) });
        for (const [original, row] of Object.entries(book.rooms)) {
          if (new Set(row.members.map(m => m.name.toLowerCase())).size !== row.members.length ||
              new Set(row.members.map(m => m.threadId)).size !== row.members.length ||
              new Set(row.items.map(i => i.id)).size !== row.items.length) throw Error();
          // A simultaneous first edit on two devices preserves both versions.
          const key = owners.has(original) ? original + "-" + path.slice(-41, -5) : original;
          rooms[key] = row;
          owners.set(key, { index, original });
        }
      }
      return { ...empty, waiting: false };
    } catch {
      return { ...empty, waiting: false, problem: "Cannot read the channel directory. Check access and reload before editing." };
    }
  }, [states, paths, environmentId, projectId]);
  const refresh = () => {
    root.refresh();
    if (hasDirectory) entries.refresh();
    sources.forEach(atom => appAtomRegistry.refresh(atom));
  };
  const reload = useEffectEvent(() => { if (!document.hidden) refresh(); });
  useEffect(() => {
    if (!cwd) return;
    window.addEventListener("focus", reload);
    window.addEventListener("discode:refresh-rooms", reload);
    return () => {
      window.removeEventListener("focus", reload);
      window.removeEventListener("discode:refresh-rooms", reload);
    };
  }, [cwd]);
  const problem = root.error || entries.error || ("problem" in result ? result.problem : null) ||
    (root.data?.truncated || entries.data?.truncated ? "Incomplete channel directory. No changes were made." : null);
  const pending = root.isPending || entries.isPending || result.waiting || states.some(s => s.waiting);
  const ready = !!root.data && (!hasDirectory || !!entries.data) && !result.waiting && !problem;
  return { ...result, problem, prefix, pending, ready, refresh };
}

export function useRoomBook(environmentId: EnvironmentId, projectId: ProjectId, cwd: string, key: string) {
  const directory = useRoomFiles(environmentId, projectId, cwd);
  const write = useAtomCommand(projectEnvironment.writeFile, { reportFailure: false });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  const book: RoomBook = { version: 1, environmentId, projectId, rooms: directory.rooms };
  const room = book.rooms[key] ?? blank;
  const save = async (next: RoomData, id = key) => {
    if (lock.current || !directory.ready || directory.pending || !id || !Schema.is(Room)(next)) return false;
    lock.current = true;
    setPending(true);
    setError("");
    try {
      // Stock T3 has compare-and-write for existing files only. Allocate a unique
      // file for the first writer. Never create a shared filename unconditionally.
      const owner = directory.owners.get(id);
      const file = owner ? directory.files[owner.index] : directory.files.find(f => Object.keys(f.book.rooms).length < 3 && JSON.stringify(f.book).length < 170_000);
      const relativePath = file?.path ?? directory.prefix + randomUUID() + ".json";
      const contents = JSON.stringify({ version: 1, environmentId, projectId,
        rooms: { ...file?.book.rooms, [owner?.original ?? id]: next } });
      if (new TextEncoder().encode(contents).length > 950_000) {
        setError("This directory file is full. Remove completed items before saving.");
        return false;
      }
      const result = await write({ environmentId, input: {
        cwd, relativePath, contents, ...(file ? { ifRevisions: [file.revision] } : {}),
      } });
      if (result._tag !== "Success") {
        setError("Change not saved. Refresh and check permissions or a concurrent edit.");
        return false;
      }
      if (document.hidden) directory.refresh();
      window.dispatchEvent(new Event("discode:refresh-rooms"));
      return true;
    } finally { lock.current = false; setPending(false); }
  };
  return { room, book, save, problem: directory.problem, error, ready: directory.ready,
    pending: pending || directory.pending, refresh: () => { setError(""); directory.refresh(); } };
}
