import {
  channelReplica,
  deriveDirectory,
  projectChannels,
  type ChannelDefinition,
} from "@t3tools/client-runtime/discode";
import { scopeProjectRef, scopedProjectKey } from "@t3tools/client-runtime/environment";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import { AuthFilesystemWriteScope } from "@t3tools/contracts/auth";
import { useGT } from "gt-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { toastManager } from "../components/ui/toast";
import type { SidebarProjectSnapshot } from "../sidebarProjectGrouping";
import { projectEnvironment } from "../state/projects";
import { useAtomCommand } from "../state/use-atom-command";
import { useQuietThreadShells } from "../state/entities";
import { useConnectedEnvironmentIds } from "../state/environments";
import { useEnvironmentScope } from "../state/session";
import { cacheChannelIndex, useChannelIndex, useRoomBook } from "./roomState";
import { DirectoryWatch } from "./DirectoryWatch";
import { useDirectoryGroups } from "./directoryGroups";

export function useProjectChannels(members: readonly ScopedProjectRef[]) {
  const books = useChannelIndex(members.map(scopedProjectKey));
  const threads = useQuietThreadShells();
  const online = useConnectedEnvironmentIds();
  const offline = new Set(
    members.filter((p) => !online.includes(p.environmentId)).map(scopedProjectKey),
  );
  return projectChannels(deriveDirectory(members, books), members, books, threads, offline);
}

function Replica({
  project,
  cwd,
  directory,
  threads,
}: {
  project: ScopedProjectRef;
  cwd: string;
  directory: readonly ChannelDefinition[];
  threads: ReadonlyMap<ThreadId, EnvironmentThreadShell> | undefined;
}) {
  const gt = useGT();
  const { environmentId, projectId } = project;
  const writable = useEnvironmentScope(environmentId, AuthFilesystemWriteScope);
  const open = useAtomCommand(projectEnvironment.openScratch);
  const book = useRoomBook(environmentId, projectId, cwd, "");
  const {
    ready,
    pending,
    book: { rooms },
  } = book;
  const destination = scopedProjectKey(project);
  let next = null;
  if (writable) {
    for (const group of directory) {
      next = channelReplica(rooms, group, destination, threads);
      if (next) break;
    }
  }
  const job = next && JSON.stringify([next.id, next.room.name, next.room.archived, next.room.sync]);
  const busy = useRef(false);
  const [revision, bump] = useState(0);
  const [paused, pause] = useState<string | null>(null);
  const failures = useRef(0);
  const timer = useRef<number | undefined>(undefined);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keep a local metadata-only index for disconnected checkouts.
  useEffect(() => {
    if (ready && !pending) cacheChannelIndex({ environmentId, projectId }, rooms);
  }, [rooms, ready, pending, environmentId, projectId]);

  const sync = useEffectEvent(async () => {
    if (
      busy.current ||
      timer.current !== undefined ||
      !job ||
      !next ||
      paused === job ||
      (cwd && (!ready || pending))
    )
      return;
    busy.current = true;
    const ok = cwd
      ? await book.save(next.room, next.id, true)
      : (await open({ environmentId, input: {} }))._tag === "Success";
    busy.current = false;
    if (ok) {
      failures.current = 0;
      return;
    }
    if (++failures.current >= 3) {
      pause(job);
      toastManager.add({
        type: "error",
        title: gt`Could not sync channel`,
        description: next.room.name,
      });
      return;
    }
    timer.current = window.setTimeout(() => {
      timer.current = undefined;
      bump((n) => n + 1);
    }, 300 * failures.current);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Serialize revision-checked writes and retry from fresh books after races.
  useEffect(() => {
    void sync();
  }, [cwd, ready, pending, job, revision, paused]);
  useEffect(() => {
    const retry = () => {
      failures.current = 0;
      pause(null);
      bump((n) => n + 1);
    };
    window.addEventListener("discode:retry-sync", retry);
    return () => {
      window.clearTimeout(timer.current);
      timer.current = undefined;
      window.removeEventListener("discode:retry-sync", retry);
    };
  }, []);
  return null;
}

export function ChannelSync({
  groups,
  projects,
  available,
}: {
  groups: readonly SidebarProjectSnapshot[];
  projects: readonly EnvironmentProject[];
  available: (ref: ScopedProjectRef) => boolean;
}) {
  const books = useChannelIndex(null);
  const threads = new Map<string, Map<ThreadId, EnvironmentThreadShell>>();
  for (const thread of useQuietThreadShells()) {
    const key = scopedProjectKey(thread);
    const local = threads.get(key) ?? new Map<ThreadId, EnvironmentThreadShell>();
    local.set(thread.id, thread);
    threads.set(key, local);
  }
  const [realms] = useDirectoryGroups();
  const online = useConnectedEnvironmentIds();
  const scratch = new Map(
    projects
      .filter((p) => p.isScratch && !p.archivedAt && online.includes(p.environmentId))
      .map((p) => [p.environmentId, p.workspaceRoot]),
  );
  return (
    <>
      {Array.from(scratch, ([environmentId, cwd]) => (
        <DirectoryWatch key={environmentId} environmentId={environmentId} cwd={cwd} />
      ))}
      {groups.flatMap((group) => {
        const refs = group.memberProjects
          .filter((m) => !m.archivedAt)
          .map((m) => scopeProjectRef(m.environmentId, m.id));
        const directoryFor = (realm: "personal" | "work") => {
          const peers = refs.filter((p) => realms[p.environmentId] === realm);
          return peers.length > 1 ? deriveDirectory(peers, books) : [];
        };
        const directories = {
          local: [],
          personal: directoryFor("personal"),
          work: directoryFor("work"),
        };
        return refs.map((ref) => {
          if (!available(ref)) return null;
          const cwd = scratch.get(ref.environmentId) ?? "";
          return (
            <Replica
              key={scopedProjectKey(ref)}
              project={ref}
              cwd={cwd}
              threads={threads.get(scopedProjectKey(ref))}
              directory={directories[realms[ref.environmentId] ?? "local"]}
            />
          );
        });
      })}
    </>
  );
}
