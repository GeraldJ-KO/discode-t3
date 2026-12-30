import { useSyncExternalStore } from "react";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import { channelThreadLists, ChannelVisit } from "@t3tools/client-runtime/discode";
import { scopedProjectKey } from "@t3tools/client-runtime/environment";
import * as Schema from "effect/Schema";
import { readLocalStorageValue, writeLocalStorageValue } from "../hooks/useLocalStorage";
import { useProjects, useQuietThreadShells } from "../state/entities";
import { useRoomBook } from "./roomState";

export type ChannelView =
  | "recent"
  | "conversation"
  | "chats"
  | "tasks"
  | "new"
  | "settle"
  | "directory";
export type ChannelTarget = {
  ref: ScopedProjectRef;
  roomId?: string | undefined;
  view: ChannelView;
  draft?: boolean;
  chatId?: string | undefined;
  name?: string | undefined;
};
let active: ChannelTarget | null = null;
const listeners = new Set<() => void>();
const subscribe = (notify: () => void) => {
  listeners.add(notify);
  return () => {
    listeners.delete(notify);
  };
};
const snapshot = () => active;
const Visit = Schema.NullOr(ChannelVisit);
const visitKey = (ref: ScopedProjectRef) => "discode.recent.v1." + scopedProjectKey(ref);
export function lastChannelVisit(ref: ScopedProjectRef) {
  return readLocalStorageValue(visitKey(ref), null, Visit);
}
export function rememberChannel(ref: ScopedProjectRef, roomId: string, chatId: string) {
  writeLocalStorageValue(visitKey(ref), { roomId, chatId, at: Date.now() }, null, Visit);
}
export function useActiveChannel() {
  return useSyncExternalStore(subscribe, snapshot);
}
export function openChannel(
  ref: ScopedProjectRef,
  roomId?: string,
  view: ChannelView = "conversation",
  name?: string,
  chatId?: string,
) {
  if (
    view === "chats" &&
    roomId &&
    active?.roomId === roomId &&
    scopedProjectKey(active.ref) === scopedProjectKey(ref)
  ) {
    active = { ...active, view };
  } else {
    active = { ref, roomId, view, name, chatId, draft: view === "new" };
  }
  listeners.forEach((notify) => notify());
}
export function selectChat(target: ChannelTarget, chatId?: string) {
  if (active === target)
    openChannel(target.ref, target.roomId, "conversation", target.name, chatId);
}
export function resumeChannel(
  target: ChannelTarget,
  recent?: { roomId: string; name: string; chatId: string },
) {
  if (active !== target) return;
  if (recent)
    openChannel(target.ref, recent.roomId, "conversation", recent.name, recent.chatId);
  else openChannel(target.ref, undefined, "directory");
}
export function closeChannel() {
  if (!active) return;
  active = null;
  listeners.forEach((notify) => notify());
}
export function useChannelDirectory(ref: ScopedProjectRef) {
  const scratch = useProjects().find((p) => p.environmentId === ref.environmentId && p.isScratch);
  const threads = new Map(
    useQuietThreadShells()
      .filter((t) => t.environmentId === ref.environmentId && t.projectId === ref.projectId)
      .map((t) => [t.id, t]),
  );
  const data = useRoomBook(ref.environmentId, ref.projectId, scratch?.workspaceRoot ?? "", "");
  const lists = channelThreadLists(data.book.rooms, threads);
  return {
    threads,
    rooms: data.book.rooms,
    channels: Object.entries(data.book.rooms).map(([id, room]) => ({
      id,
      name: room.name || id,
      archived: !!room.archived,
      rows: lists.get(id) ?? [],
    })),
    ready: data.ready,
    shared: !!scratch,
    pending: data.pending,
    save: data.save,
    error: data.problem || data.error,
    refresh: data.refresh,
  };
}
