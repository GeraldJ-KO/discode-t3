import { useSyncExternalStore } from "react";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import { useProjects } from "../state/entities";
import { useRoomFiles } from "./roomState";
import type { AddressRequest } from "./agentAddress";

export type ChannelView = "conversation" | "plans" | "settle" | "create" | "directory";
export type ChannelTarget = {
  ref: ScopedProjectRef;
  roomId?: string | undefined;
  view: ChannelView;
  name?: string | undefined;
  request?: AddressRequest | undefined;
};
let active: ChannelTarget | null = null;
const listeners = new Set<() => void>();
const subscribe = (notify: () => void) => {
  listeners.add(notify);
  return () => { listeners.delete(notify); };
};
const snapshot = () => active;
export function useActiveChannel() {
  return useSyncExternalStore(subscribe, snapshot);
}
export function openChannel(ref: ScopedProjectRef, roomId?: string, view: ChannelView = "conversation",
  name?: string, request?: AddressRequest) {
  active = { ref, roomId, view, name, request };
  listeners.forEach(notify => notify());
}
export function closeChannel() {
  if (!active) return;
  active = null;
  listeners.forEach(notify => notify());
}
export function useChannelDirectory(ref: ScopedProjectRef | null) {
  const scratch = useProjects().find(p => p.environmentId === ref?.environmentId && p.isScratch);
  const data = useRoomFiles(ref?.environmentId, ref?.projectId, scratch?.workspaceRoot);
  return {
    channels: Object.entries(data.rooms).map(([id, room]) => ({
      id, name: room.name || id, archived: !!room.archived, members: room.members.length,
      openItems: room.items.filter(item => item.stage !== "done" && item.stage !== "cancelled").length,
    })),
    ready: data.ready, error: data.problem ?? null, refresh: data.refresh,
  };
}
