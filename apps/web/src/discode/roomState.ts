import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import { parseScopedProjectKey, scopedProjectKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { fileContentRevision } from "@t3tools/shared/fileContentRevision";
import * as Schema from "effect/Schema";
import * as Atom from "effect/reactivity/Atom";
import { useAtomValue } from "@effect/atom-react";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { randomUUID } from "../lib/utils";
import { useAtomCommand } from "../state/use-atom-command";
import { projectEnvironment } from "../state/projects";
import { useProjects } from "../state/entities";
import { useConnectedEnvironmentIds } from "../state/environments";
import { useEnvironmentQuery } from "../state/query";
import { readLocalStorageValue, writeLocalStorageValue } from "../hooks/useLocalStorage";
import { executeAtomQuery } from "@t3tools/client-runtime/state/runtime";
import { notifyDirectory } from "./DirectoryWatch";
import {
  Room,
  rebaseRoom,
  stampReplica,
  stampRoom,
  channelIndexSnapshot,
  channelMembership,
  roomChats,
  type RoomData,
} from "@t3tools/client-runtime/discode";
export type { AgentMember, RoomData, PlanItem } from "@t3tools/client-runtime/discode";

const Book = Schema.Struct({
  version: Schema.Literals([1, 2]),
  environmentId: EnvironmentId,
  projectId: ProjectId,
  rooms: Schema.Record(Schema.String, Room),
});
type RoomBook = typeof Book.Type;
const decode = Schema.decodeUnknownSync(Schema.fromJsonString(Book));
const blank: RoomData = { members: [], items: [] };
const hex = (value: string) =>
  Array.from(new TextEncoder().encode(value), (b) => b.toString(16).padStart(2, "0")).join("");
const bookPrefix = (id: string) => ".discode/book-" + hex(id) + "-";
const legacyBook = (id: string) => ".discode/rooms-" + encodeURIComponent(id) + ".json";
const isBook = (path: string, prefix: string, legacy: string) =>
  path === legacy || (path.startsWith(prefix) && path.endsWith(".json"));

// All projects needs membership even for channels that haven't been opened this session.
// Share the directory and file query atoms with the channel view.
type Membership = {
  projectId: ProjectId;
  rooms: RoomBook["rooms"];
  contains: ReturnType<typeof channelMembership>;
};
const memberships = new WeakMap<object, Membership>();
export function useStandaloneThreads(
  threads: readonly EnvironmentThreadShell[],
  checkout: ScopedProjectRef | null,
) {
  const index = useChannelIndex(checkout ? [scopedProjectKey(checkout)] : null);
  return threads.filter(
    (thread) => !index.get(scopedProjectKey(thread))?.some((book) => book.contains(thread)),
  );
}

const offlineIndex = Schema.Record(Schema.String, Room);
const offlineKey = (ref: ScopedProjectRef) => "discode.channelIndex.v1." + scopedProjectKey(ref);

export function cacheChannelIndex(ref: ScopedProjectRef, rooms: RoomBook["rooms"]) {
  writeLocalStorageValue(offlineKey(ref), channelIndexSnapshot(rooms), {}, offlineIndex);
}

export function useChannelIndex(projectKeys: readonly string[] | null) {
  const projects = useProjects();
  const online = useConnectedEnvironmentIds();
  const keys = JSON.stringify(projectKeys);
  return useAtomValue(
    useMemo(
      () =>
        Atom.make((get) => {
          const byProject = new Map<string, Membership[]>();
          const scope = JSON.parse(keys) as string[] | null;
          const refs = scope?.flatMap((key) => parseScopedProjectKey(key) ?? []);
          for (const { environmentId, workspaceRoot: cwd, isScratch } of projects) {
            if (!isScratch || !online.includes(environmentId)) continue;
            const patterns = refs
              ?.filter((ref) => ref.environmentId === environmentId)
              .map((ref) => ({
                prefix: bookPrefix(ref.projectId),
                legacy: legacyBook(ref.projectId),
              }));
            if (patterns?.length === 0) continue;
            const root = get(
              projectEnvironment.listEntries({ environmentId, input: { cwd, directoryPath: "" } }),
            );
            if (
              root._tag !== "Success" ||
              !root.value.entries.some((e) => e.kind === "directory" && e.path === ".discode")
            )
              continue;
            const entries = get(
              projectEnvironment.listEntries({
                environmentId,
                input: { cwd, directoryPath: ".discode" },
              }),
            );
            if (entries._tag !== "Success") continue;
            for (const { kind, path } of entries.value.entries.toSorted((a, b) =>
              a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
            )) {
              if (kind !== "file" || !/^\.discode\/(book-|rooms-).+\.json$/.test(path)) continue;
              if (patterns && !patterns.some(({ prefix, legacy }) => isBook(path, prefix, legacy)))
                continue;
              const file = get(
                projectEnvironment.readFile({ environmentId, input: { cwd, relativePath: path } }),
              );
              if (file._tag !== "Success" || file.value.truncated || file.value.exists === false)
                continue;
              let data = memberships.get(file.value);
              if (!data) {
                try {
                  const book = decode(file.value.contents);
                  if (
                    book.environmentId !== environmentId ||
                    !isBook(path, bookPrefix(book.projectId), legacyBook(book.projectId))
                  )
                    continue;
                  data = {
                    projectId: book.projectId,
                    rooms: book.rooms,
                    contains: channelMembership(book.rooms),
                  };
                  memberships.set(file.value, data);
                } catch {
                  // An unreadable book must not hide unrelated native threads.
                  continue;
                }
              }
              const key = scopedProjectKey({ environmentId, projectId: data.projectId });
              const checks = byProject.get(key) ?? [];
              checks.push(data);
              byProject.set(key, checks);
            }
          }
          for (const project of projects) {
            if (project.isScratch || project.archivedAt || online.includes(project.environmentId))
              continue;
            const ref = { environmentId: project.environmentId, projectId: project.id };
            const key = scopedProjectKey(ref);
            if (scope && !scope.includes(key)) continue;
            const rooms = readLocalStorageValue(offlineKey(ref), {}, offlineIndex);
            byProject.set(key, [
              { projectId: project.id, rooms, contains: channelMembership(rooms) },
            ]);
          }
          return byProject;
        }),
      [projects, online, keys],
    ),
  );
}

export function useRoomFiles(
  environmentId: EnvironmentId | undefined,
  projectId: ProjectId | undefined,
  cwd?: string,
) {
  const root = useEnvironmentQuery(
    environmentId && cwd
      ? projectEnvironment.listEntries({
          environmentId,
          input: { cwd, directoryPath: "" },
        })
      : null,
  );
  const hasDirectory = root.data?.entries.some(
    (e) => e.kind === "directory" && e.path === ".discode",
  );
  const entries = useEnvironmentQuery(
    environmentId && cwd && hasDirectory
      ? projectEnvironment.listEntries({
          environmentId,
          input: { cwd, directoryPath: ".discode" },
        })
      : null,
  );
  const prefix = bookPrefix(projectId ?? "");
  const legacy = legacyBook(projectId ?? "");
  const paths = useMemo(
    () =>
      entries.data?.entries
        .filter((e) => e.kind === "file" && isBook(e.path, prefix, legacy))
        .map((e) => e.path)
        .sort() ?? [],
    [entries.data, prefix, legacy],
  );
  const sources = useMemo(
    () =>
      environmentId && cwd
        ? paths.map((relativePath) =>
            projectEnvironment.readFile({ environmentId, input: { cwd, relativePath } }),
          )
        : [],
    [environmentId, cwd, paths],
  );
  const states = useAtomValue(
    useMemo(() => Atom.make((get) => sources.map((atom) => get(atom))), [sources]),
  );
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
          const chats = roomChats(row);
          if (
            new Set(chats.map((c) => c.id)).size !== chats.length ||
            chats.some(
              (c) =>
                new Set(c.members.map((m) => m.name.toLowerCase())).size !== c.members.length ||
                new Set(c.members.map((m) => m.threadId)).size !== c.members.length,
            ) ||
            new Set(row.items.map((i) => i.id)).size !== row.items.length
          )
            throw Error();
          // Two clients can independently materialize an empty replica. Prefer the edited
          // copy, keeping both only when the two rows have real local content.
          if (owners.has(original) && row.sync?.replica) continue;
          if (rooms[original]?.sync?.replica) owners.delete(original);
          // A simultaneous first edit on two devices preserves both versions.
          const key = owners.has(original) ? original + "-" + path.slice(-41, -5) : original;
          rooms[key] = row;
          owners.set(key, { index, original });
        }
      }
      return { ...empty, waiting: false };
    } catch {
      return {
        ...empty,
        waiting: false,
        problem: "Cannot read the channel directory. Check access and reload before editing.",
      };
    }
  }, [states, paths, environmentId, projectId]);
  const refresh = () => {
    root.refresh();
    if (hasDirectory) entries.refresh();
    sources.forEach((atom) => appAtomRegistry.refresh(atom));
  };
  const reload = useEffectEvent(() => {
    if (!document.hidden) refresh();
  });
  useEffect(() => {
    if (!cwd) return;
    window.addEventListener("discode:refresh-rooms", reload);
    return () => {
      window.removeEventListener("discode:refresh-rooms", reload);
    };
  }, [cwd]);
  const problem =
    root.error ||
    entries.error ||
    ("problem" in result ? result.problem : null) ||
    (root.data?.truncated || entries.data?.truncated
      ? "Incomplete channel directory. No changes were made."
      : null);
  const pending =
    root.isPending || entries.isPending || result.waiting || states.some((s) => s.waiting);
  const ready = !!root.data && (!hasDirectory || !!entries.data) && !result.waiting && !problem;
  return { ...result, problem, prefix, pending, ready, refresh };
}

export function useRoomBook(
  environmentId: EnvironmentId,
  projectId: ProjectId,
  cwd: string,
  key: string,
) {
  const directory = useRoomFiles(environmentId, projectId, cwd);
  const write = useAtomCommand(projectEnvironment.writeFile, { reportFailure: false });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  const book: RoomBook = { version: 2, environmentId, projectId, rooms: directory.rooms };
  const room = book.rooms[key] ?? blank;
  const save = async (next: RoomData, id = key, replica = false) => {
    if (lock.current || !directory.ready || directory.pending || !id || !Schema.is(Room)(next))
      return false;
    lock.current = true;
    setPending(true);
    setError("");
    try {
      // Stock T3 has compare-and-write for existing files only. Allocate a unique
      // file for the first writer. Never create a shared filename unconditionally.
      const owner = directory.owners.get(id);
      const file = owner
        ? directory.files[owner.index]
        : directory.files.find(
            (f) => Object.keys(f.book.rooms).length < 3 && JSON.stringify(f.book).length < 170_000,
          );
      const relativePath = file?.path ?? directory.prefix + randomUUID() + ".json";
      // Older clients drop unknown fields on read. They must reject a multi-chat
      // book before they can overwrite its transcripts during an unrelated edit.
      const original = owner?.original ?? id;
      let current = file?.book;
      let revision = file?.revision;
      let edit = next;
      for (let attempt = 0; attempt < 3; attempt++) {
        const before = current?.rooms[original];
        const row = replica
          ? stampReplica(before, edit, randomUUID())
          : stampRoom(original, before, edit, randomUUID());
        const contents = JSON.stringify({
          version: row.chats ? 2 : (current?.version ?? 1),
          environmentId,
          projectId,
          rooms: { ...current?.rooms, [original]: row },
        });
        if (new TextEncoder().encode(contents).length > 950_000) {
          setError("This directory file is full. Remove completed items before saving.");
          return false;
        }
        const result = await write({
          environmentId,
          input: {
            cwd,
            relativePath,
            contents,
            ...(revision ? { ifRevisions: [revision] } : {}),
          },
        });
        if (result._tag === "Success") {
          notifyDirectory(environmentId, cwd);
          directory.refresh();
          return true;
        }
        if (!revision || replica || attempt === 2) break;
        const fresh = await executeAtomQuery(
          appAtomRegistry,
          projectEnvironment.readFile({
            environmentId,
            input: { cwd, relativePath },
          }),
          { refresh: true, reportFailure: false, label: "Reload Discode directory" },
        );
        if (fresh._tag !== "Success" || fresh.value.truncated || fresh.value.readOnly) break;
        const latest = Schema.decodeUnknownOption(Schema.fromJsonString(Book))(
          fresh.value.contents,
        );
        if (
          latest._tag !== "Some" ||
          latest.value.environmentId !== environmentId ||
          latest.value.projectId !== projectId
        )
          break;
        const updated = latest.value.rooms[original];
        if (updated && JSON.stringify(updated) === JSON.stringify(row)) return true;
        if (before && updated) {
          const merged = rebaseRoom(before, edit, updated);
          if (!merged) break;
          edit = merged;
        } else if (before || updated) break;
        const nextRevision = fileContentRevision(fresh.value.contents);
        if (nextRevision === revision) break;
        current = latest.value;
        revision = nextRevision;
      }
      directory.refresh();
      setError("Change not saved. Refresh and check permissions or a concurrent edit.");
      return false;
    } finally {
      lock.current = false;
      setPending(false);
    }
  };
  return {
    room,
    book,
    save,
    problem: directory.problem,
    error,
    ready: directory.ready,
    pending: pending || directory.pending,
    refresh: () => {
      setError("");
      directory.refresh();
    },
  };
}
