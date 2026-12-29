import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { fileContentRevision } from "@t3tools/shared/fileContentRevision";
import * as Schema from "effect/Schema";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Effect from "effect/Effect";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useMemo, useRef, useState } from "react";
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
  assignees: Schema.Array(Assignment).check(Schema.isMaxLength(6)),
});
const Room = Schema.Struct({
  members: Schema.Array(Member).check(Schema.isMaxLength(6)),
  items: Schema.Array(Item),
});
const Book = Schema.Struct({
  version: Schema.Literal(1), environmentId: EnvironmentId, projectId: ProjectId,
  rooms: Schema.Record(Schema.String, Room),
});
export type RoomData = typeof Room.Type;
export type PlanItem = typeof Item.Type;
export type AgentMember = typeof Member.Type;
const decode = Schema.decodeUnknownSync(Schema.fromJsonString(Book));

export function useRoomBook(environmentId: EnvironmentId, projectId: ProjectId, cwd: string, key: string) {
  const relativePath = ".discode/rooms-" + encodeURIComponent(projectId) + ".json";
  const query = projectEnvironment.readFile({
    environmentId, input: { cwd, relativePath, allowMissing: true },
  });
  const file = useEnvironmentQuery(query);
  const write = useAtomCommand(projectEnvironment.writeFile);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  const data = file.data;
  const empty: typeof Book.Type = { version: 1, environmentId, projectId, rooms: {} };
  const parsed = useMemo(() => {
    if (!data || data.exists === false) return undefined;
    try {
      const value = decode(data.contents);
      if (value.environmentId !== environmentId || value.projectId !== projectId || data.truncated || data.readOnly)
        return null;
      for (const row of Object.values(value.rooms)) {
        if (new Set(row.members.map(m => m.name.toLowerCase())).size !== row.members.length ||
            new Set(row.members.map(m => m.threadId)).size !== row.members.length ||
            new Set(row.items.map(i => i.id)).size !== row.items.length) return null;
      }
      return value;
    } catch { return null; }
  }, [data, environmentId, projectId]);
  const problem = file.error || (parsed === null ? "Invalid or read-only room data. The original file is intact." : null);
  const book = parsed ?? empty;
  const room = book.rooms[key] ?? { members: [], items: [] };
  const save = async (next: RoomData) => {
    if (lock.current || !data || problem || file.isPending) return false;
    lock.current = true;
    setPending(true);
    setError("");
    try {
      const contents = JSON.stringify({ ...book, rooms: { ...book.rooms, [key]: next } });
      if (new TextEncoder().encode(contents).length > 450_000) {
        setError("The room book is full. Remove finished items before saving.");
        return false;
      }
      // The stock revision guard only accepts existing files. Read again before
      // the first creation to avoid replacing a book created since opening.
      if (data.exists === false) {
        appAtomRegistry.refresh(query);
        const latest = await Effect.runPromise(AtomRegistry.getResult(appAtomRegistry, query,
          { suspendOnWaiting: true }).pipe(Effect.timeout("10 seconds"), Effect.orElseSucceed(() => null)));
        if (latest?.exists !== false) {
          setError("Another client initialized this project or the read failed. Review and retry.");
          return false;
        }
      }
      const result = await write({ environmentId, input: {
        cwd, relativePath, contents,
        ...(data.exists === false ? {} : { ifRevisions: [fileContentRevision(data.contents)] }),
      } });
      if (result._tag !== "Success") {
        setError("Change not saved. Refresh and check permissions or a concurrent edit.");
        return false;
      }
      file.refresh();
      return true;
    } finally { lock.current = false; setPending(false); }
  };
  return { room, save, problem, error, ready: !!data && !problem, pending: pending || file.isPending,
    refresh: () => { setError(""); file.refresh(); } };
}
