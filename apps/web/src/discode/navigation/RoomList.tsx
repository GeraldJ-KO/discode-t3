import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import { useGT } from "gt-react";
import {
  CheckCheckIcon, ChevronDownIcon, EllipsisIcon, FolderIcon, HashIcon, ListTreeIcon,
  PlusIcon, RefreshCwIcon, UsersIcon,
} from "lucide-react";
import { useState, type MouseEvent, type ReactNode } from "react";

import { openContextMenuFromKeyboard } from "../../contextMenuSource";
import { chooseAction } from "../channelActions";
import { openChannel, useChannelDirectory } from "../directory";
import { childPath, inBranch } from "./folders";

type Room = ReturnType<typeof useChannelDirectory>["channels"][number];

interface Node {
  key: string;
  name: string;
  path: string;
  room: Room | null;
  children: Map<string, Node>;
}

function roomTree(rooms: readonly Room[]) {
  const roots = new Map<string, Node>();
  for (const room of rooms) {
    let children = roots;
    let path = "";
    const parts = room.name.split(" / ");
    for (const [depth, name] of parts.entries()) {
      path = childPath(path, name);
      const leaf = depth === parts.length - 1;
      const primary = JSON.stringify([path]);
      const key = leaf && children.get(primary)?.room ? JSON.stringify([path, room.id]) : primary;
      let node = children.get(key);
      if (!node) {
        node = { key, name, path, room: null, children: new Map() };
        children.set(key, node);
      }
      if (leaf) node.room = room;
      children = node.children;
    }
  }
  return roots;
}

export function RoomList({ project, activeId, shared, closeDrawer }: {
  project: ScopedProjectRef;
  activeId: string | undefined;
  shared: boolean;
  closeDrawer: () => void;
}) {
  const gt = useGT();
  const { channels, ready, error, refresh } = useChannelDirectory(project);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const current = channels.find((room) => room.id === activeId);
  const visible = channels.filter((room) => !room.archived);
  const launch = (view: "conversation" | "plans" | "directory" | "create" | "settle", node?: Node) => {
    closeDrawer();
    if (view === "create") {
      openChannel(project, undefined, view, node ? childPath(node.path, "") : undefined);
    } else {
      const selected = view === "directory" ? undefined : node?.room ?? (view === "settle" ? current : undefined);
      openChannel(project, selected?.id, view, selected?.name);
    }
  };
  const menu = async (event: MouseEvent, node: Node) => {
    const action = await chooseAction(event, [
      { id: "conversation", label: gt`Open channel` },
      { id: "plans", label: gt`Workplans` },
      { id: "settle", label: gt`Bulk settle…` },
      { id: "create", label: gt`New subchannel…`, separatorBefore: true },
      { id: "directory", label: gt`Channel directory…` },
    ]);
    if (action === "create" || action === "plans" || action === "conversation" ||
        action === "directory" || action === "settle") launch(action, node);
  };
  const toggle = (key: string) => setCollapsed((previous) => {
    const next = new Set(previous);
    if (!next.delete(key)) next.add(key);
    return next;
  });
  const renderTree = (nodes: Map<string, Node>, depth = 0): ReactNode =>
    [...nodes.values()].map((node) => {
      const room = node.room;
      const open = !collapsed.has(node.key);
      const active = room && room.id === activeId;
      const branch = !!current && inBranch(current.name, node.path);
      const label = room ? [
        room.name, gt`Open items · ${{ count: room.openItems }}`, gt`Members · ${{ count: room.members }}`,
      ].join(" · ") : node.path;
      return (
        <div key={node.key}>
          <div
            className="dc-room-row"
            data-current={active || (!open && branch)}
            style={{ paddingInlineStart: `${Math.min(depth, 5) * 0.6}rem` }}
            onKeyDown={room ? openContextMenuFromKeyboard : undefined}
            onContextMenu={room ? (event) => void menu(event, node) : undefined}
          >
            {node.children.size > 0 && (
              <button type="button" className="dc-room-toggle" aria-expanded={open}
                aria-label={node.path} onClick={() => toggle(node.key)}>
                <ChevronDownIcon size={13} />
              </button>
            )}
            <button
              type="button"
              className="dc-room-name"
              title={label}
              aria-label={label}
              aria-current={active ? "page" : undefined}
              aria-expanded={!room ? open : undefined}
              onClick={() => room ? launch("conversation", node) : toggle(node.key)}
            >
              {room ? <HashIcon size={16} /> : <FolderIcon size={15} />}
              <span dir="auto">{node.name}</span>
              {room && room.openItems > 0 ?
                <strong>{room.openItems}</strong> :
                room && room.members > 0 && <small><UsersIcon size={11} />{room.members}</small>}
            </button>
            {room ? (
              <button type="button" className="dc-icon" aria-label={gt`Channel options`}
                onClick={(event) => void menu(event, node)}>
                <EllipsisIcon />
              </button>
            ) : (
              <button type="button" className="dc-icon" aria-label={gt`New subchannel`}
                onClick={() => launch("create", node)}>
                <PlusIcon />
              </button>
            )}
          </div>
          {open && node.children.size > 0 && renderTree(node.children, depth + 1)}
        </div>
      );
    });
  return (
    <section className="dc-rooms" aria-label={gt`Project channels`}>
      <div className="dc-section">
        <button type="button" title={gt`Channel directory`} onClick={() => launch("directory")}>
          <ListTreeIcon />{gt`Channels`}<small>{visible.length}</small>
        </button>
        <button type="button" className="dc-icon" title={gt`Refresh channels`}
          aria-label={gt`Refresh channels`} onClick={() => refresh()}>
          <RefreshCwIcon />
        </button>
        <button type="button" className="dc-icon" title={gt`Create channel`}
          aria-label={gt`Create channel`} onClick={() => launch("create")}>
          <PlusIcon />
        </button>
      </div>
      {!shared ? (
        <button type="button" className="dc-tool dc-new-room" onClick={() => launch("create")}>
          <PlusIcon />{gt`Set up project channels`}
        </button>
      ) : error ? <p className="dc-hint" role="alert">{error}</p> :
        !ready ? <p className="dc-hint">{gt`Loading channels…`}</p> :
        visible.length === 0 && (
          <button type="button" className="dc-tool dc-new-room" onClick={() => launch("create")}>
            <PlusIcon />{gt`Create channel`}
          </button>
        )}
      {renderTree(roomTree(visible))}
      <div className="dc-tools">
        <button type="button" className="dc-tool" onClick={() => launch("directory")}>
          <ListTreeIcon />{gt`Directory`}
        </button>
        <button type="button" className="dc-tool" onClick={() => launch("settle")}>
          <CheckCheckIcon />{gt`Bulk settle`}
        </button>
      </div>
    </section>
  );
}
