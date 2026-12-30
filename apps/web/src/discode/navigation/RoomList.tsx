import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import {
  channelGroupId,
  canAttachThread,
  channelMembership,
  chatSignal,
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
import { useRef, useState, type DragEvent, type MouseEvent } from "react";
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
import { publishChannel } from "../channelSync";
import { ChatSignal } from "../WorkingIndicator";
import {
  openChannel,
  selectChat,
  useChannelDirectory,
  type ChannelTarget,
  type ChannelView,
} from "../directory";
import { folderPath } from "./folders";
import { draggedChat, endChatDrag } from "./chatDrag";
import { useChannelChatOrder, useSidebarOrder } from "./useSidebarOrder";

type Room = ReturnType<typeof useChannelDirectory>["channels"][number];

export function RoomList({
  project,
  activeChannel,
  serverKey,
  closeDrawer,
}: {
  project: ScopedProjectRef;
  activeChannel: ChannelTarget | null;
  serverKey: string;
  closeDrawer: () => void;
}) {
  const gt = useGT();
  const { channels, rooms, threads, ready, error, refresh, shared, pending, save } =
    useChannelDirectory(project);
  const { shownTarget } = useShownThreadRouteTarget();
  const { menu: chatMenu, moveDialog, actions, succeeded } = useChatMenu();
  const sessions = useComposerDraftStore((s) => s.draftThreadsByThreadKey);
  const selectedThread =
    shownTarget?.kind === "server"
      ? shownTarget.threadRef.threadId
      : shownTarget?.kind === "draft"
        ? sessions[shownTarget.draftId]?.threadId
        : undefined;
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
  const { ordered: visible, drag } = useSidebarOrder(
    "discode.channels.order.v1." + serverKey,
    channels.filter((room) => !room.archived),
    (room) => room.id,
  );
  const launch = (view: ChannelView, room?: Room, chatId?: string) => {
    closeDrawer();
    openChannel(project, room?.id, view, room?.name, chatId);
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
    if (action === "chats" || action === "tasks" || action === "settle" || action === "new")
      launch(action, room);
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
      if (
        !ref ||
        ref.environmentId !== project.environmentId ||
        !threads.has(ref.threadId) ||
        !ready ||
        pending
      )
        return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      if (hovered !== room.id) hover(room.id);
    },
    onDragLeave(event: DragEvent) {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) hover(null);
    },
    async onDrop(event: DragEvent) {
      const ref = draggedChat(event);
      hover(null);
      if (!ref) return;
      event.preventDefault();
      endChatDrag();
      const thread = readThreadShell(ref);
      const destination = rooms[room.id];
      if (
        !ready ||
        pending ||
        !destination ||
        destination.archived ||
        !thread ||
        thread.environmentId !== project.environmentId ||
        thread.projectId !== project.projectId ||
        !canAttachThread(thread) ||
        channelMembership(rooms)(thread)
      )
        return;
      if (
        (await save(
          { ...destination, linked: [...(destination.linked ?? []), thread.id] },
          room.id,
        )) &&
        section.current
      ) {
        if (collapsed.has(room.id)) toggle(room.id);
        launch("conversation", room, thread.id);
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
            if (!name || duplicate || !ready || pending || saving) return;
            const id = "group-" + randomUUID();
            setSaving(true);
            try {
              if (!(await save({ name, members: [], items: [] }, id))) return;
              publishChannel(serverKey, project, id, name);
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
      {error ? (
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
        const current = activeChannel?.roomId === room.id;
        const selected = current ? selectedThread : null;
        const drafts = Object.values(sessions).filter(
          (session) =>
            !session.promotedTo &&
            session.environmentId === project.environmentId &&
            session.projectId === project.projectId &&
            session.group?.id === channelGroupId(room.id) &&
            !threads.has(session.threadId),
        );
        const rows = room.rows.filter((row) => !row.settled).map((row) => row.thread);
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
                    launch("conversation", room);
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
                  onClick={() => {
                    if (!open) toggle(room.id);
                    launch("new", room);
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
                project={project}
                roomId={room.id}
                open={open}
                selected={selected}
                draftIds={drafts.map((draft) => draft.threadId)}
                threads={rows}
                signal={signal}
                launch={(view, id) => launch(view, room, id)}
                menu={(event, thread, next) =>
                  chatMenu(event, thread, {
                    navigate: (ref) => launch("conversation", room, ref.threadId),
                    disableTriage: pending,
                    settle: async () => {
                      if (!succeeded(await actions.settleThread(channelRef(thread)))) return;
                      if (activeChannel && selected === thread.id) selectChat(activeChannel, next);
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

function RoomChats({
  project,
  roomId,
  open,
  selected,
  draftIds,
  threads,
  signal,
  launch,
  menu,
}: {
  project: ScopedProjectRef;
  roomId: string;
  open: boolean;
  selected: ThreadId | null | undefined;
  draftIds: ThreadId[];
  threads: Channel[];
  signal: (items: Channel[]) => ReturnType<typeof chatSignal>;
  launch: (view: "new" | "conversation", id?: ThreadId) => void;
  menu: (event: MouseEvent, thread: Channel, next?: ThreadId) => void;
}) {
  const gt = useGT();
  const { ordered, drag } = useChannelChatOrder(
    project,
    roomId,
    [
      ...draftIds.map((id) => ({ id, thread: null })),
      ...threads.map((thread) => ({ id: thread.id, thread })),
    ],
    (row) => row.id,
  );
  if (!open) return null;
  const items = ordered.length ? ordered : [{ id: undefined, thread: null }];
  return items.map(({ id, thread }) => {
    const status = thread ? signal([thread]) : null;
    const title = thread?.title || gt`New chat`;
    const label = status?.state ? title + " · " + status.state : title;
    const current = !!id && selected === id;
    const openChat = () => launch(thread ? "conversation" : "new", id);
    const showMenu = async (event: MouseEvent) => {
      if (thread) {
        const next = ordered.find((item) => item.thread && item.id !== id);
        return menu(event, thread, next?.id);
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
        key={id ?? "new"}
        {...(id ? drag(id) : {})}
        className="dc-room-row ps-6 text-xs"
        data-current={current}
        data-unread={status?.unread}
        onContextMenu={id ? showMenu : undefined}
        onKeyDown={id ? openContextMenuFromKeyboard : undefined}
      >
        <button
          type="button"
          className="dc-room-name"
          title={label}
          aria-label={label}
          aria-current={current ? "page" : undefined}
          onClick={openChat}
        >
          <MessageSquareIcon size={13} />
          <span dir="auto">{title}</span>
          {status?.state && <ChatSignal state={status.state} />}
        </button>
        {id && (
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
