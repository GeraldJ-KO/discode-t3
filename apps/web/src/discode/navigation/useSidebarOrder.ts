import { moveSidebarItem, sidebarOrder } from "@t3tools/client-runtime/discode";
import { scopedProjectKey } from "@t3tools/client-runtime/environment";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import * as Schema from "effect/Schema";
import { useEffect, useRef, useState, type DragEvent } from "react";
import { useLocalStorage } from "../../hooks/useLocalStorage";

const Order = Schema.Array(Schema.String);
type Drop = { id: string; edge: "before" | "after" };

export function useChannelChatOrder<T>(
  project: ScopedProjectRef,
  roomId: string,
  items: readonly T[],
  getId: (item: T) => string,
  shared: { ids: readonly string[] | undefined; save: (ids: readonly string[]) => void },
) {
  return useSidebarOrder(
    "discode.channelChats.order.v1." + JSON.stringify([scopedProjectKey(project), roomId]),
    items,
    getId,
    shared,
  );
}

export function useSidebarOrder<T>(
  key: string,
  items: readonly T[],
  getId: (item: T) => string,
  shared?: {
    ids: readonly string[] | undefined;
    save: (ids: readonly string[], moved: string) => void;
  },
) {
  const [saved, save] = useLocalStorage(key, [] as readonly string[], Order);
  const ids = items.map(getId);
  const order = sidebarOrder(shared?.ids ?? saved, ids);
  const byId = new Map(items.map((item) => [getId(item), item]));
  const source = useRef<{ id: string; group: string } | null>(null);
  const [drop, setDrop] = useState<Drop | null>(null);

  useEffect(() => {
    if (!shared?.ids && order.length > saved.length)
      save((previous) => sidebarOrder(previous, ids));
  }, [ids, order.length, saved.length, save, shared?.ids]);

  function end() {
    source.current = null;
    setDrop(null);
  }
  function edge(event: DragEvent) {
    const rect = event.currentTarget.getBoundingClientRect();
    return event.clientY < rect.top + rect.height / 2 ? "before" : "after";
  }
  function drag(id: string, group = key) {
    return {
      draggable: true,
      "data-insert": drop?.id === id ? drop.edge : undefined,
      onDragStart(event: DragEvent) {
        // A chat row lives inside a draggable channel.
        event.stopPropagation();
        source.current = { id, group };
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("application/x-discode-sidebar", id);
      },
      onDragOver(event: DragEvent) {
        if (source.current?.group !== group || source.current.id === id) return;
        event.stopPropagation();
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        const side = edge(event);
        if (drop?.id !== id || drop.edge !== side) setDrop({ id, edge: side });
      },
      onDragLeave(event: DragEvent) {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDrop(null);
      },
      onDrop(event: DragEvent) {
        const from = source.current;
        if (from?.group !== group) return;
        event.stopPropagation();
        event.preventDefault();
        const side = edge(event);
        const next = moveSidebarItem(order, from.id, id, side);
        save(next);
        shared?.save(next, from.id);
        end();
      },
      onDragEnd: end,
    };
  }
  return { ordered: order.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : [])), drag };
}
