import {
  ChannelCatalog,
  channelReplica,
  type ChannelDefinition,
} from "@t3tools/client-runtime/discode";
import { scopeProjectRef, scopedProjectKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import { useGT } from "gt-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { toastManager } from "../components/ui/toast";
import { useLocalStorage, writeLocalStorageValue } from "../hooks/useLocalStorage";
import type { SidebarProjectSnapshot } from "../sidebarProjectGrouping";
import { projectEnvironment } from "../state/projects";
import { useAtomCommand } from "../state/use-atom-command";
import { useRoomBook } from "./roomState";

const key = "discode.channels.v1";
type Catalog = typeof ChannelCatalog.Type;
const update = (change: (channels: Catalog) => Catalog) =>
  writeLocalStorageValue(key, change, [] as Catalog, ChannelCatalog, { keepRejected: true });

export function publishChannel(serverKey: string, ref: ScopedProjectRef, id: string, name: string) {
  update((channels) => [
    ...channels,
    {
      serverKey,
      id,
      name,
      archived: false,
      delivered: [scopedProjectKey(ref)],
    },
  ]);
}

export function changeChannel(ref: ScopedProjectRef, id: string, name: string, archived: boolean) {
  const source = scopedProjectKey(ref);
  update((channels) =>
    channels.map((channel) =>
      (channel.localIds?.[source] ?? channel.id) === id && channel.delivered.includes(source)
        ? { ...channel, name, archived, delivered: [source] }
        : channel,
    ),
  );
}

function delivered(definition: ChannelDefinition, destination: string, localId: string) {
  update((channels) =>
    channels.map((channel) =>
      channel.serverKey === definition.serverKey &&
      channel.id === definition.id &&
      channel.name === definition.name &&
      channel.archived === definition.archived &&
      !channel.delivered.includes(destination)
        ? {
            ...channel,
            delivered: [...channel.delivered, destination],
            ...(localId === channel.id
              ? {}
              : { localIds: { ...channel.localIds, [destination]: localId } }),
          }
        : channel,
    ),
  );
}

function SyncRoom({
  project,
  cwd,
  channel,
  failed,
}: {
  project: ScopedProjectRef;
  cwd: string;
  channel: ChannelDefinition;
  failed: () => void;
}) {
  const gt = useGT();
  const open = useAtomCommand(projectEnvironment.openScratch);
  const directory = useRoomBook(project.environmentId, project.projectId, cwd, channel.id);
  const started = useRef(false);
  const sync = useEffectEvent(async () => {
    if (started.current) return;
    if (!cwd) {
      started.current = true;
      const result = await open({ environmentId: project.environmentId, input: {} });
      if (result._tag !== "Success") started.current = false;
      return;
    }
    if (directory.pending || (!directory.ready && !directory.problem)) return;
    started.current = true;
    const destination = scopedProjectKey(project);
    const next = channelReplica(directory.book.rooms, channel, destination);
    if (
      directory.ready &&
      next !== "duplicate" &&
      (next.room === null || (await directory.save(next.room, next.id)))
    ) {
      delivered(channel, destination, next.id);
      return;
    }
    failed();
    toastManager.add({
      type: "error",
      title: gt`Could not sync channel`,
      description: [
        channel.name,
        project.environmentId,
        next === "duplicate" ? gt`That channel already exists.` : directory.problem,
      ]
        .filter(Boolean)
        .join(" · "),
    });
  });
  useEffect(() => {
    void sync();
  }, [directory.pending, directory.ready, directory.problem]);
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
  const [channels] = useLocalStorage(key, [] as Catalog, ChannelCatalog);
  const [skipped, skip] = useState<ReadonlySet<string>>(() => new Set());
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const retry = () => {
      skip(new Set());
      setAttempt((value) => value + 1);
    };
    window.addEventListener("discode:retry-sync", retry);
    return () => window.removeEventListener("discode:retry-sync", retry);
  }, []);
  if (!channels.length) return null;
  // One writer per checkout, even when reconnecting with several queued channels.
  return groups.flatMap((group) =>
    group.memberProjects.map((member) => {
      const project = scopeProjectRef(member.environmentId, member.id);
      if (member.archivedAt || !available(project)) return null;
      const destination = scopedProjectKey(project);
      const job = (item: ChannelDefinition) =>
        JSON.stringify([destination, item.id, item.name, item.archived]);
      const channel = channels.find(
        (item) =>
          item.serverKey === group.projectKey &&
          !item.delivered.includes(destination) &&
          !skipped.has(job(item)),
      );
      if (!channel) return null;
      const cwd =
        projects.find((p) => p.environmentId === member.environmentId && p.isScratch)
          ?.workspaceRoot ?? "";
      return (
        <SyncRoom
          key={JSON.stringify([job(channel), cwd, cwd ? null : attempt])}
          project={project}
          cwd={cwd}
          channel={channel}
          failed={() => skip((previous) => new Set(previous).add(job(channel)))}
        />
      );
    }),
  );
}
