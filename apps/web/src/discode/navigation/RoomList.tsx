import { scopedProjectKey, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { useNavigate } from "@tanstack/react-router";
import { useConnectedEnvironmentIds, useEnvironmentIdentities } from "../../state/environments";
import { buildThreadRouteParams } from "../../threadRoutes";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import {
  directoryStamp,
  orderedChannels,
  stampRoom,
  channelGroupId,
  canAttachThread,
  channelMembership,
  chatSignal,
  type ProjectChannel,
  type ProjectChannelSource,
} from "@t3tools/client-runtime/discode";
import { useGT } from "gt-react";
import {
  CheckIcon,
  ChevronDownIcon,
  EllipsisIcon,
  HashIcon,
  ListTreeIcon,
  MessageSquareIcon,
  PlusIcon,
  RefreshCwIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type DragEvent, type MouseEvent } from "react";
import { openContextMenuFromKeyboard } from "../../contextMenuSource";
import { resolveThreadLastVisitedAt } from "../../components/Sidebar.logic";
import { useUiStateStore } from "../../uiStateStore";
import { useScratchProject } from "../../hooks/useScratchProject";
import { randomUUID } from "../../lib/utils";
import { readThreadShell } from "../../state/entities";
import { useComposerDraftStore } from "../../composerDraftStore";
import { discardComposerDraft } from "../../lib/discardComposerDraft";
import { useShownThreadRouteTarget } from "../../hooks/useShownThreadRouteTarget";
import { channelKey, channelRef, chooseAction, useChatMenu, type Channel } from "../channelActions";
import { useDirectoryGroups } from "../directoryGroups";
import { ChatSignal } from "../WorkingIndicator";
import {
  openChannel,
  closeChannel,
  useChannelDirectory,
  type ChannelTarget,
  type ChannelView,
} from "../directory";
import { folderPath } from "./folders";
import { draggedChat, endChatDrag } from "./chatDrag";
import { useSidebarOrder } from "./useSidebarOrder";

type Room = ProjectChannel;

export function RoomList({
  project,
  members,
  channels,
  available,
  newChat,
  activeChannel,
  serverKey,
  closeDrawer,
}: {
  project: ScopedProjectRef;
  members: readonly ScopedProjectRef[];
  channels: readonly Room[];
  available: (ref: ScopedProjectRef) => boolean;
  newChat: (event: MouseEvent | null, room: Room) => void;
  activeChannel: ChannelTarget | null;
  serverKey: string;
  closeDrawer: () => void;
}) {
  const gt = useGT();
  const [dropTarget, setDropTarget] = useState<ScopedProjectRef | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- A cancelled drag can end outside the channel list.
  useEffect(() => {
    if (!dropTarget) return;
    const reset = () => setDropTarget(null);
    window.addEventListener("dragend", reset);
    return () => window.removeEventListener("dragend", reset);
  }, [dropTarget]);
  const { rooms, ready, error, refresh, shared, pending, save } = useChannelDirectory(
    dropTarget ?? project,
  );
  const online = useConnectedEnvironmentIds();
  const hosts = useEnvironmentIdentities();
  const navigate = useNavigate();
  const hostLabel = (ref: ScopedProjectRef) =>
    hosts.find((h) => h.environmentId === ref.environmentId)?.label ?? ref.environmentId;
  const canWrite = available(project);
  const { shownTarget } = useShownThreadRouteTarget();
  const { menu: chatMenu, moveDialog, actions, succeeded } = useChatMenu();
  const sessions = useComposerDraftStore((s) => s.draftThreadsByThreadKey);
  const shown =
    shownTarget?.kind === "server"
      ? shownTarget.threadRef
      : shownTarget?.kind === "draft"
        ? sessions[shownTarget.draftId]
        : undefined;
  const selectedThread = shown && scopedThreadKey(shown);
  const section = useRef<HTMLElement>(null);
  const [hovered, hover] = useState<string | null>(null);
  const visits = useUiStateStore((s) => s.threadLastVisitedAtById);
  const { openScratchProject } = useScratchProject();
  const [text, setText] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const name = folderPath(text ?? "");
  const duplicate = name && channels.some((room) => room.name.toLowerCase() === name.toLowerCase());
  const begin = () => {
    setText(text ?? "");
    input.current?.focus();
    if (!shared && text === null) void openScratchProject(project.environmentId);
  };
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const [realms] = useDirectoryGroups();
  const realm = realms[project.environmentId] ?? "local";
  const permitted = (ref: ScopedProjectRef) =>
    ref.environmentId === project.environmentId ||
    (realm !== "local" && realms[ref.environmentId] === realm);
  const order = orderedChannels(channels);
  const reorder = (
    room: Room | undefined,
    field: "chatOrder" | "channelOrder",
    ids: readonly string[],
  ) => {
    const source = room?.sources.find((s) => scopedProjectKey(s.ref) === scopedProjectKey(project));
    const row = source && rooms[source.roomId];
    if (!source || !row || dropTarget || !canWrite || !ready || pending) return;
    const before = field === "chatOrder" ? room?.chatOrder : order;
    const sync = row.sync ?? stampRoom(source.roomId, row, row, randomUUID()).sync!;
    const at = directoryStamp([before?.at], randomUUID());
    void save({ ...row, sync: { ...sync, [field]: { at, ids } } }, source.roomId);
  };
  const { ordered: visible, drag } = useSidebarOrder(
    "discode.channels.order.v1." + serverKey,
    channels.filter((room) => !room.archived),
    (room) => room.id,
    {
      ids: order?.ids,
      save: (ids, moved) => {
        const localIds = new Set(
          channels.filter((c) => c.sources.some((s) => permitted(s.ref))).map((c) => c.id),
        );
        reorder(
          channels.find((c) => c.id === moved),
          "channelOrder",
          ids.filter((id) => localIds.has(id)),
        );
      },
    },
  );
  const sourceFor = (room: Room, ref: ScopedProjectRef) =>
    room.sources.find((source) => scopedProjectKey(source.ref) === scopedProjectKey(ref));
  const launch = (
    view: ChannelView,
    room?: Room,
    source?: ProjectChannelSource,
    chatId?: ThreadId,
  ) => {
    closeDrawer();
    const destination =
      source ??
      (room &&
        (sourceFor(room, project) ??
          room.sources.find((s) => available(s.ref)) ??
          room.sources[0]));
    const ref = destination?.ref ?? project;
    if (chatId && view === "conversation" && !online.includes(ref.environmentId)) {
      closeChannel();
      void navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams({ environmentId: ref.environmentId, threadId: chatId }),
      });
      return;
    }
    openChannel(ref, destination?.roomId, view, room?.name, chatId);
  };
  const menu = async (event: MouseEvent, room: Room) => {
    const action = await chooseAction(event, [
      { id: "new", label: gt`New chat` },
      { id: "chats", label: gt`Chats` },
      { id: "tasks", label: gt`Tasks` },
      { id: "settle", label: gt`Bulk settle…`, separatorBefore: true },
      { id: "directory", label: gt`Channel directory…` },
    ]);
    if (action === "directory") launch(action);
    if (action === "new") return newChat(null, room);
    if (action === "chats" || action === "tasks" || action === "settle") launch(action, room);
  };
  const toggle = (key: string) =>
    setCollapsed((previous) => {
      const next = new Set(previous);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  const chatDrop = (room: Room) => ({
    "data-attach": hovered === room.id,
    onDragOver(event: DragEvent) {
      const ref = draggedChat(event);
      const thread = ref && readThreadShell(ref);
      const local = thread && sourceFor(room, thread);
      if (!local || !available(local.ref)) return;
      if (scopedProjectKey(dropTarget ?? project) !== scopedProjectKey(local.ref))
        setDropTarget(local.ref);
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      if (hovered !== room.id) hover(room.id);
    },
    onDragLeave(event: DragEvent) {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
        hover(null);
        setDropTarget(null);
      }
    },
    async onDrop(event: DragEvent) {
      const ref = draggedChat(event);
      hover(null);
      setDropTarget(null);
      if (!ref) return;
      event.preventDefault();
      endChatDrag();
      const thread = readThreadShell(ref);
      const local = sourceFor(room, dropTarget ?? project);
      const destination = local && rooms[local.roomId];
      if (
        !ready ||
        pending ||
        !destination ||
        destination.archived ||
        !thread ||
        !available(local.ref) ||
        scopedProjectKey(thread) !== scopedProjectKey(local.ref) ||
        !canAttachThread(thread) ||
        channelMembership(rooms)(thread)
      )
        return;
      if (
        (await save(
          { ...destination, linked: [...(destination.linked ?? []), thread.id] },
          local.roomId,
        )) &&
        section.current
      ) {
        if (collapsed.has(room.id)) toggle(room.id);
        launch("conversation", room, local, thread.id);
      }
    },
  });
  return (
    <section ref={section} className="dc-rooms" aria-label={gt`Project channels`}>
      {moveDialog}
      <div className="dc-section">
        <button type="button" title={gt`Channel directory`} onClick={() => launch("directory")}>
          <ListTreeIcon />
          {gt`Channels`}
          <small>{visible.length}</small>
        </button>
        <button
          type="button"
          className="dc-icon"
          title={gt`Refresh channels`}
          aria-label={gt`Refresh channels`}
          onClick={() => {
            if (!shared && text !== null) void openScratchProject(project.environmentId);
            refresh();
            window.dispatchEvent(new Event("discode:retry-sync"));
          }}
        >
          <RefreshCwIcon />
        </button>
        <button
          type="button"
          className="dc-icon"
          title={gt`Create channel`}
          aria-label={gt`Create channel`}
          disabled={!canWrite}
          aria-expanded={text !== null}
          onClick={begin}
        >
          <PlusIcon />
        </button>
      </div>
      {text !== null && (
        <form
          className="dc-create"
          onKeyDown={(event) => {
            if (event.key !== "Escape" || saving || event.nativeEvent.isComposing) return;
            event.preventDefault();
            event.stopPropagation();
            setText(null);
          }}
          onSubmit={async (event) => {
            event.preventDefault();
            if (dropTarget || !canWrite || !name || duplicate || !ready || pending || saving)
              return;
            const id = "group-" + randomUUID();
            setSaving(true);
            try {
              if (!(await save({ name, members: [], items: [] }, id))) return;
              if (!input.current) return;
              setText(null);
              closeDrawer();
              openChannel(project, id, "conversation", name);
            } finally {
              setSaving(false);
            }
          }}
        >
          <div>
            <HashIcon size={15} />
            <input
              autoFocus
              ref={input}
              placeholder={gt`Channel name`}
              aria-label={gt`Channel name`}
              aria-invalid={!!duplicate}
              value={text}
              maxLength={80}
              readOnly={saving}
              onChange={(event) => setText(event.target.value)}
            />
            <button
              type="submit"
              className="dc-icon"
              aria-label={gt`Create channel`}
              disabled={!name || !!duplicate || !ready || pending || saving}
            >
              <CheckIcon />
            </button>
            <button
              type="button"
              className="dc-icon"
              aria-label={gt`Cancel`}
              disabled={saving}
              onClick={() => setText(null)}
            >
              <XIcon />
            </button>
          </div>
          {duplicate && <p role="alert">{gt`That channel already exists.`}</p>}
        </form>
      )}
      {!canWrite ? (
        <p className="dc-hint">{gt`Offline`}</p>
      ) : error ? (
        <p className="dc-hint" role="alert">
          {error}
        </p>
      ) : (shared || text !== null) && !ready ? (
        <p className="dc-hint">{gt`Loading channels…`}</p>
      ) : (
        text === null &&
        visible.length === 0 && (
          <button type="button" className="dc-tool dc-new-room" onClick={begin}>
            <PlusIcon />
            {gt`Create channel`}
          </button>
        )
      )}
      {visible.map((room) => {
        const open = !collapsed.has(room.id);
        const current =
          !!activeChannel &&
          room.sources.some(
            (source) =>
              scopedProjectKey(activeChannel.ref) === scopedProjectKey(source.ref) &&
              activeChannel.roomId === source.roomId,
          );
        const selected = current ? selectedThread : null;
        const items = room.sources
          .flatMap((source) => {
            const { ref, roomId } = source;
            const drafts = Object.values(sessions).filter(
              (session) =>
                !session.promotedTo &&
                session.environmentId === ref.environmentId &&
                session.projectId === ref.projectId &&
                session.group?.id === channelGroupId(roomId) &&
                !source.rows.some((row) => row.thread.id === session.threadId),
            );
            return [
              ...(source.missing ?? [])
                .filter((id) => !drafts.some((d) => d.threadId === id))
                .map((id) => ({ source, id, thread: null, at: 0 })),
              ...drafts.map((draft) => ({ source, id: draft.threadId, thread: null, at: 0 })),
              ...source.rows
                .filter((row) => !row.settled)
                .map((row) => ({ source, id: row.thread.id, thread: row.thread, at: row.at })),
            ];
          })
          .sort((a, b) => b.at - a.at);
        const rows = items.flatMap((item) =>
          item.thread && online.includes(item.thread.environmentId) ? [item.thread] : [],
        );
        const signal = (items: typeof rows) =>
          chatSignal(items, (thread) =>
            resolveThreadLastVisitedAt(thread.lastVisitedAt, visits[channelKey(thread)]),
          );
        const collapsedSignal = open ? null : signal(rows);
        return (
          <div key={room.id} {...chatDrop(room)}>
            <div {...drag(room.id)}>
              <div
                className="dc-room-row"
                data-current={current && !open}
                data-unread={collapsedSignal?.unread}
                onKeyDown={openContextMenuFromKeyboard}
                onContextMenu={(event) => void menu(event, room)}
              >
                <button
                  type="button"
                  className="dc-room-toggle"
                  aria-expanded={open}
                  aria-label={room.name}
                  onClick={() => toggle(room.id)}
                >
                  <ChevronDownIcon size={13} />
                </button>
                <button
                  type="button"
                  className="dc-room-name"
                  title={room.name}
                  aria-label={
                    collapsedSignal?.state ? room.name + " · " + collapsedSignal.state : undefined
                  }
                  onClick={() => {
                    if (!open) toggle(room.id);
                    launch(
                      "conversation",
                      room,
                      items.find((i) => i.thread && online.includes(i.source.ref.environmentId))
                        ?.source,
                    );
                  }}
                >
                  <HashIcon size={16} />
                  <span dir="auto">{room.name}</span>
                  {collapsedSignal?.state && <ChatSignal state={collapsedSignal.state} />}
                </button>
                <button
                  type="button"
                  className="dc-icon"
                  aria-label={gt`New chat`}
                  title={gt`New chat`}
                  onClick={(event) => {
                    if (!open) toggle(room.id);
                    newChat(event, room);
                  }}
                >
                  <PlusIcon />
                </button>
                <button
                  type="button"
                  className="dc-icon"
                  aria-label={gt`Channel options`}
                  onClick={(event) => void menu(event, room)}
                >
                  <EllipsisIcon />
                </button>
              </div>
              <RoomChats
                orderKey={
                  members.length === 1
                    ? "discode.channelChats.order.v1." +
                      JSON.stringify([scopedProjectKey(project), room.id])
                    : "discode.projectChats.order.v1." + JSON.stringify([serverKey, room.id])
                }
                multiple={members.length > 1}
                sharedOrder={room.chatOrder?.ids}
                reorder={(ids) =>
                  reorder(
                    room,
                    "chatOrder",
                    ids.filter((id) =>
                      room.sources.some(
                        (s) => permitted(s.ref) && id.startsWith(s.ref.environmentId + ":"),
                      ),
                    ),
                  )
                }

                open={open}
                selected={selected}
                items={items}
                hostLabel={hostLabel}
                signal={signal}
                launch={(source, id, draft) =>
                  launch(draft ? "new" : "conversation", room, source, id)
                }
                newChat={(event) => newChat(event, room)}
                menu={(event, source, thread, next) =>
                  chatMenu(event, thread, {
                    navigate: (ref) => launch("conversation", room, source, ref.threadId),
                    disableTriage: pending || !available(source.ref),
                    settle: async () => {
                      if (!succeeded(await actions.settleThread(channelRef(thread)))) return;
                      if (selected === channelKey(thread)) {
                        if (next) launch("conversation", room, next.source, next.id);
                        else closeChannel();
                      }
                    },
                  })
                }
              />
            </div>
          </div>
        );
      })}
    </section>
  );
}

type Item = { source: ProjectChannelSource; id: ThreadId; thread: Channel | null };
function RoomChats({
  orderKey,
  sharedOrder,
  reorder,
  multiple,
  open,
  selected,
  items,
  hostLabel,
  signal,
  launch,
  newChat,
  menu,
}: {
  orderKey: string;
  sharedOrder: readonly string[] | undefined;
  reorder: (ids: readonly string[]) => void;
  multiple: boolean;
  open: boolean;
  selected: string | null | undefined;
  items: Item[];
  hostLabel: (ref: ScopedProjectRef) => string;
  signal: (items: Channel[]) => ReturnType<typeof chatSignal>;
  launch: (source: ProjectChannelSource, id: ThreadId, draft: boolean) => void;
  newChat: (event: MouseEvent) => void;
  menu: (event: MouseEvent, source: ProjectChannelSource, thread: Channel, next?: Item) => void;
}) {
  const gt = useGT();
  const online = useConnectedEnvironmentIds();
  const keyOf = ({ source, id }: Item) =>
    scopedThreadKey({ environmentId: source.ref.environmentId, threadId: id });
  const orderId = (item: Item) => (multiple ? keyOf(item) : item.id);
  const byScope = new Map(items.map((item) => [keyOf(item), orderId(item)]));
  const byItem = new Map(items.map((item) => [orderId(item), keyOf(item)]));
  const { ordered, drag } = useSidebarOrder(orderKey, items, orderId, {
    ids: sharedOrder?.map((key) => byScope.get(key) ?? key),
    save: (ids) => reorder(ids.map((id) => byItem.get(id) ?? id)),
  });
  if (!open) return null;
  if (!ordered.length)
    return (
      <div className="dc-room-row ps-6 text-xs">
        <button type="button" className="dc-room-name" onClick={newChat}>
          <PlusIcon size={13} />
          <span>{gt`New chat`}</span>
        </button>
      </div>
    );
  return ordered.map((item) => {
    const { source, id, thread } = item;
    const project = source.ref;
    const connected = online.includes(project.environmentId);
    const context = [multiple && hostLabel(project), !connected && gt`Offline`]
      .filter(Boolean)
      .join(" · ");
    const status = thread && connected ? signal([thread]) : null;
    const missing = source.missing?.includes(id);
    const title = thread?.title || (missing ? id : gt`New chat`);
    const label = [title, context, status?.state].filter(Boolean).join(" · ");
    const current = selected === keyOf(item);
    const openChat = () => launch(source, id, !thread);
    const showMenu = async (event: MouseEvent) => {
      if (thread) {
        const next = ordered.find((other) => other.thread && other !== item);
        return menu(event, source, thread, next);
      }
      if (!id) return;
      const action = await chooseAction(event, [
        { id: "open", label: gt`Open thread` },
        { id: "discard", label: gt`Discard draft`, separatorBefore: true },
      ]);
      const store = useComposerDraftStore.getState();
      const draftId = store.getDraftIdByRef({ environmentId: project.environmentId, threadId: id });
      if (!draftId || store.getDraftSession(draftId)?.promotedTo) return;
      if (action === "open") openChat();
      if (action === "discard") discardComposerDraft(draftId);
    };
    return (
      <div
        key={keyOf(item)}
        {...drag(orderId(item))}
        className="dc-room-row ps-6 text-xs"
        data-current={current}
        data-unread={status?.unread}
        onContextMenu={connected ? showMenu : undefined}
        onKeyDown={id ? openContextMenuFromKeyboard : undefined}
      >
        <button
          type="button"
          className="dc-room-name"
          title={label}
          aria-label={label}
          aria-current={current ? "page" : undefined}
          disabled={missing}
          onClick={openChat}
        >
          <MessageSquareIcon size={13} />
          <span dir="auto">{title}</span>
          {context && <small className="dc-chat-host">{context}</small>}
          {status?.state && <ChatSignal state={status.state} />}
        </button>
        {connected && (
          <button
            type="button"
            className="dc-icon dc-more"
            aria-label={gt`Thread actions for ${{ title }}`}
            title={gt`Thread actions`}
            aria-haspopup="menu"
            onClick={showMenu}
          >
            <EllipsisIcon />
          </button>
        )}
      </div>
    );
  });
}
