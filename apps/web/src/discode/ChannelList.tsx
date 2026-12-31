import { scopedProjectKey, scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  deriveThreadListShelves,
  partitionThreadList,
  resolveOlderSettledScopes,
  THREAD_LIST_SETTLED_INITIAL_COUNT,
  THREAD_LIST_SETTLED_PAGE_COUNT,
} from "@t3tools/client-runtime/state/thread-list";
import { canAttachThread, chatSignal, channelGroupId } from "@t3tools/client-runtime/discode";
import type { ScopedProjectRef, ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ThreadGroup } from "@t3tools/contracts/orchestrationV2";
import { useNavigate } from "@tanstack/react-router";
import { composerFileLinksToPlainText } from "@t3tools/shared/composerInlineTokens";
import { replaceComposerContextReferences } from "@t3tools/shared/composerContextReferences";
import { assistantCitationsToPlainText } from "@t3tools/shared/assistantCitations";
import { useGT } from "gt-react";
import {
  ChevronDownIcon,
  CornerDownRightIcon,
  EllipsisIcon,
  FolderIcon,
  HashIcon,
  MessageSquareIcon,
  PinIcon,
  PlusIcon,
  SquarePenIcon,
  XIcon,
} from "lucide-react";
import { Fragment, memo, useState, type MouseEvent } from "react";

import { resolveThreadLastVisitedAt, useSnoozeWakeClock } from "../components/Sidebar.logic";
import { ThreadGroupIcon } from "../components/ProjectFavicon";
import { ChatSignal } from "./WorkingIndicator";
import { openChannel } from "./directory";
import { useChannelIndex } from "./roomState";
import { startChatDrag, endChatDrag } from "./navigation/chatDrag";
import { useActiveRowReveal, type SidebarRouteReveal } from "../components/sidebar/routeReveal";
import {
  draftTerminalLabel,
  useDraftTerminalLabels,
  useSidebarDrafts,
} from "../components/sidebar/SidebarDraftBlock";
import { useComposerDraftStore, type DraftId } from "../composerDraftStore";
import { openContextMenuFromKeyboard } from "../contextMenuSource";
import { useStableCallback } from "../hooks/useStableCallback";
import { discardComposerDraft } from "../lib/discardComposerDraft";
import type { SidebarProjectSnapshot } from "../sidebarProjectGrouping";
import {
  readThreadShells,
  useDelegatedUnderParent,
  useServerConfigEnvironmentIds,
} from "../state/entities";
import { useConnectedEnvironmentIds } from "../state/environments";
import { useOlderSettledShelf, useOlderSettledShelfGrowth } from "../state/olderSettledShelf";
import { resolveThreadOpenRoute } from "../lib/sideChatPane";
import { selectActiveRightPanelSurface, useRightPanelStore } from "../rightPanelStore";
import { randomUUID } from "../lib/utils";
import { FolderDialog, type FolderRequest } from "./navigation/FolderDialog";
import { buildFolders, flattenFolders, folderSnapshot, type Folder } from "./navigation/folders";
import { NewSubchat, subchatsByParent } from "./navigation/Subchats";
import { useSidebarOrder } from "./navigation/useSidebarOrder";
import { buildThreadRouteParams } from "../threadRoutes";
import { useUiStateStore } from "../uiStateStore";
import {
  channelKey,
  channelRef,
  chooseAction,
  useChannelActions,
  useChannelShortcuts,
  type Channel,
} from "./channelActions";

const ChannelRow = memo(function ChannelRow(props: {
  thread: Channel;
  active: boolean;
  canStartSubchat: boolean;
  showContext: boolean;
  canAttach: boolean;
  reorder: ReturnType<ReturnType<typeof useSidebarOrder>["drag"]> | undefined;
  context: string;
  reveal: ReturnType<typeof useActiveRowReveal> | null;
  navigate: (ref: ScopedThreadRef) => void;
  menu: ReturnType<typeof useChannelActions>["menu"];
}) {
  const { thread, active, reveal, navigate, menu, context } = props;
  const gt = useGT();
  const key = channelKey(thread);
  const localVisit = useUiStateStore((s) => s.threadLastVisitedAtById[key]);
  const lastVisitedAt = resolveThreadLastVisitedAt(thread.lastVisitedAt, localVisit);
  const connected = useConnectedEnvironmentIds().includes(thread.environmentId);
  const { state, unread } = chatSignal(connected ? [thread] : [], () => lastVisitedAt);
  const title = thread.title || gt`New thread`;
  const label = [title, context, thread.branch, state].filter(Boolean).join(" · ");
  const side = thread.lineage.sideChat === true;
  const attach = props.canAttach && canAttachThread(thread);
  const Icon = side ? CornerDownRightIcon : thread.pinnedAt ? PinIcon : MessageSquareIcon;
  const showMenu = (event: MouseEvent) => void menu(event, thread);
  return (
    <div
      className="dc-channel"
      data-active={active}
      data-unread={unread}
      data-subchat={side}
      {...props.reorder}
      draggable={!!props.reorder || attach}
      onDragStart={(event) => {
        props.reorder?.onDragStart(event);
        if (attach) startChatDrag(event, channelRef(thread));
      }}
      onDragEnd={() => {
        props.reorder?.onDragEnd();
        endChatDrag();
      }}
      onContextMenu={showMenu}
      onKeyDown={openContextMenuFromKeyboard}
    >
      <button
        type="button"
        title={label}
        aria-label={label}
        aria-current={active ? "page" : undefined}
        ref={reveal ? (node) => reveal(node, key) : undefined}
        onClick={() => navigate(resolveThreadOpenRoute(channelRef(thread), thread, false))}
      >
        <Icon size={16} />
        <span dir="auto">
          {title}
          {(props.showContext || !connected) && (
            <small>{[context, !connected && gt`Offline`].filter(Boolean).join(" · ")}</small>
          )}
        </span>
        {state && <ChatSignal state={state} />}
      </button>
      {props.canStartSubchat && <NewSubchat parent={thread} />}
      <button
        type="button"
        className="dc-icon dc-more"
        aria-label={gt`Thread actions`}
        onClick={showMenu}
      >
        <EllipsisIcon />
      </button>
    </div>
  );
});

function DraftRow(props: {
  id: DraftId;
  labels: ReadonlyMap<string, string> | null;
  active: boolean;
  frozen: ReturnType<typeof useSidebarDrafts>["routeDraftComposer"];
  terminals: ReturnType<typeof useDraftTerminalLabels>;
  open: () => void;
  reveal: ReturnType<typeof useActiveRowReveal>;
}) {
  const { id, active, terminals, frozen, open, reveal } = props;
  const gt = useGT();
  const session = useComposerDraftStore((s) => s.getDraftSession(id));
  const composer = useComposerDraftStore((s) => (active ? frozen : s.draftsByThreadKey[id]));
  if (!session) return null;
  const context = props.labels?.get(scopedProjectKey(session));
  const line = composer?.prompt.trim().split("\n", 1)[0] ?? "";
  const prompt = replaceComposerContextReferences(line, (token) => token.label);
  const preview =
    assistantCitationsToPlainText(composerFileLinksToPlainText(prompt)) ||
    draftTerminalLabel(session, terminals) ||
    gt`New chat`;
  const title = session.group ? `${session.group.name} / ${preview}` : preview;
  return (
    <div className="dc-channel" data-active={active}>
      <button
        type="button"
        ref={active ? (node) => reveal(node, `draft:${id}`) : undefined}
        onClick={open}
        title={title}
        aria-current={active ? "page" : undefined}
      >
        <SquarePenIcon size={15} />
        <span dir="auto">
          {title}
          {context && <small>{context}</small>}
        </span>
      </button>
      <button
        className="dc-icon dc-more"
        type="button"
        aria-label={gt`Discard draft`}
        onClick={() => discardComposerDraft(id)}
      >
        <XIcon />
      </button>
    </div>
  );
}

export function ChannelList(props: {
  project: SidebarProjectSnapshot | null;
  startChat: (() => void) | null;
  threads: readonly Channel[];
  threadRef: ScopedThreadRef | null;
  routeRef: ScopedThreadRef | null;
  checkout: ScopedProjectRef | null;
  inRoom: boolean;
  draftId: DraftId | null;
  routeReveal: SidebarRouteReveal;
  projectLabels: ReadonlyMap<string, string>;
  startInFolder: (
    event: MouseEvent | null,
    group: ThreadGroup,
    members: readonly Channel[],
  ) => void;
  closeDrawer: () => void;
  hideDrawer: () => void;
}) {
  const { project, threadRef, draftId, routeReveal, projectLabels, startInFolder, closeDrawer } =
    props;
  const books = useChannelIndex(project?.memberProjectRefs.map(scopedProjectKey) ?? null);
  const threads = props.threads.filter(
    (thread) => !books.get(scopedProjectKey(thread))?.some((book) => book.contains(thread)),
  );
  const sessions = useComposerDraftStore((s) => s.draftThreadsByThreadKey);
  const gt = useGT();
  const navigate = useNavigate();
  const activeKey = props.inRoom
    ? null
    : threadRef
      ? scopedThreadKey(threadRef)
      : draftId
        ? `draft:${draftId}`
        : null;
  const routeKey = props.routeRef ? scopedThreadKey(props.routeRef) : activeKey;
  const surface = useRightPanelStore((s) =>
    selectActiveRightPanelSurface(s.byThreadKey, threadRef),
  );
  const sideKey =
    surface?.kind === "thread" && threadRef
      ? scopedThreadKey({ environmentId: threadRef.environmentId, threadId: surface.threadId })
      : null;
  const reveal = useActiveRowReveal(routeReveal, activeKey);
  const delegatedUnderParent = useDelegatedUnderParent();
  const configs = useServerConfigEnvironmentIds();
  const scopedProjectKeys = props.checkout
    ? new Set([scopedProjectKey(props.checkout)])
    : project
      ? new Set(project.memberProjectRefs.map(scopedProjectKey))
      : null;
  const now = new Date(useSnoozeWakeClock(threads)).toISOString();
  const list = partitionThreadList({ threads, scopedProjectKeys, delegatedUnderParent, now });
  const [settled, setSettled] = useState(false);
  const [snoozed, setSnoozed] = useState(false);
  const [limit, setLimit] = useState(THREAD_LIST_SETTLED_INITIAL_COUNT);
  const older = useOlderSettledShelf({
    scopes: resolveOlderSettledScopes({ environmentIds: [...configs], scopedProjectKeys }),
    expanded: settled,
    visibleCount: limit,
  });
  const shelves = deriveThreadListShelves({
    ...list,
    workingShelfExpanded: false,
    snoozedShelfExpanded: snoozed,
    settledShelfExpanded: settled,
    workingRouteThreadKey: null,
    parkedRouteThreadKey: activeKey,
    settledLimit: limit,
    isListedSettled: older.isListed,
    unloadedSettledCount: older.unloadedCount(list.visibleThreads),
  });
  const retry = useOlderSettledShelfGrowth(older, shelves.listedSettledThreads);

  const terminals = useDraftTerminalLabels();
  const { draftIds, routeDraftComposer } = useSidebarDrafts(scopedProjectKeys, draftId, terminals);
  const activeDraft = useComposerDraftStore((s) => (draftId ? s.getDraftSession(draftId) : null));
  const candidates =
    draftId &&
    activeDraft &&
    !activeDraft.promotedTo &&
    !draftIds.includes(draftId) &&
    (!scopedProjectKeys || scopedProjectKeys.has(scopedProjectKey(activeDraft)))
      ? [draftId, ...draftIds]
      : draftIds;
  const drafts = candidates.filter((id) => {
    const session = sessions[id];
    return (
      !session?.group ||
      !books
        .get(scopedProjectKey(session))
        ?.some((book) =>
          Object.keys(book.rooms).some((key) => channelGroupId(key) === session.group?.id),
        )
    );
  });
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const [editing, setEditing] = useState<FolderRequest | null>(null);
  const { roots, ungrouped } = buildFolders([...list.pinnedThreads, ...list.activeThreads]);
  const displayed = flattenFolders(roots, collapsed, activeKey, channelKey);
  const channels = [...displayed.flatMap((f) => f.shown), ...ungrouped];
  const { ordered: sideChats, drag: dragSideChat } = useSidebarOrder(
    "discode.sideChats.order.v1",
    threads.filter((thread) => thread.lineage.sideChat && !thread.archivedAt),
    channelKey,
  );
  const subchats = subchatsByParent(sideChats);
  const open = useStableCallback((ref: ScopedThreadRef) => {
    closeDrawer();
    void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(ref) });
  });
  const openDraft = (id: DraftId) => {
    closeDrawer();
    void navigate({ to: "/draft/$draftId", params: { draftId: id } });
  };
  const rows = new Map<string, () => void>();
  for (const id of drafts) rows.set(`draft:${id}`, () => openDraft(id));
  for (const thread of [
    ...channels,
    ...shelves.visibleSnoozedThreads,
    ...shelves.renderedSettledThreads,
  ]) {
    const key = channelKey(thread);
    rows.set(key, () => open(channelRef(thread)));
    for (const side of subchats.get(key) ?? []) {
      rows.set(channelKey(side), () => open(resolveThreadOpenRoute(channelRef(side), side, false)));
    }
  }
  const focusedKey = props.inRoom
    ? null
    : sideKey && rows.has(sideKey)
      ? sideKey
      : routeKey && rows.has(routeKey)
        ? routeKey
        : activeKey;
  useChannelShortcuts(threadRef, focusedKey, rows);
  const { menu, moveDialog } = useChannelActions(activeKey, channels, open);
  const renderChannel = (thread: Channel, parentKey?: string) => {
    const key = channelKey(thread);
    return (
      <ChannelRow
        key={key}
        thread={thread}
        context={projectLabels.get(scopedProjectKey(thread)) ?? ""}
        showContext={(!project || project.groupedProjectCount > 1) && !thread.lineage.sideChat}
        canAttach={!!project && !!props.startChat}
        reorder={parentKey ? dragSideChat(key, parentKey) : undefined}
        active={key === focusedKey}
        canStartSubchat={key === activeKey && key === routeKey}
        reveal={key === activeKey ? reveal : null}
        navigate={open}
        menu={menu}
      />
    );
  };
  const renderRow = (thread: Channel) => {
    const key = channelKey(thread);
    return (
      <Fragment key={key}>
        {renderChannel(thread)}
        {subchats.get(key)?.map((side) => renderChannel(side, key))}
      </Fragment>
    );
  };
  const groupFor = (folder: Folder) =>
    folder.group ??
    folderSnapshot(folder, threads).paths.get(folder.path) ?? {
      id: randomUUID(),
      name: folder.path,
    };
  const openFolderChannel = (ref: ScopedProjectRef, group: ThreadGroup) => {
    props.hideDrawer();
    openChannel(ref, "group-" + group.id, "conversation", group.name);
  };
  const editFolder = async (event: MouseEvent, folder: Folder) => {
    const snapshot = folderSnapshot(folder, readThreadShells());
    const action = await chooseAction(event, [
      ...(folder.group ? [{ id: "room", label: gt`Open channel room` }] : []),
      { id: "create", label: gt`New subfolder…` },
      { id: "rename", label: folder.group ? gt`Edit name and icon…` : gt`Rename folder…` },
      { id: "move", label: gt`Move folder…` },
      { id: "ungroup", label: gt`Ungroup folder…`, separatorBefore: true },
    ]);
    if (action === "room" && folder.group) {
      openFolderChannel(folder.ref, folder.group);
    } else if (
      action === "create" ||
      action === "move" ||
      action === "rename" ||
      action === "ungroup"
    ) {
      setEditing({ action, folder, ...snapshot });
    }
  };

  return (
    <>
      {moveDialog}
      {editing && (
        <FolderDialog
          request={editing}
          close={() => setEditing(null)}
          start={(group, members) => startInFolder(null, group, members)}
        />
      )}
      {drafts.length > 0 && <div className="dc-section">{gt`Drafts`}</div>}
      {drafts.map((id) => (
        <DraftRow
          key={id}
          id={id}
          active={!props.inRoom && id === draftId}
          labels={project ? null : projectLabels}
          frozen={routeDraftComposer}
          terminals={terminals}
          open={() => openDraft(id)}
          reveal={reveal}
        />
      ))}
      {roots.size > 0 && <div className="dc-section dc-chat-heading">{gt`Chat folders`}</div>}
      {displayed.map(({ folder, shown }) => (
        <section
          key={folder.key}
          className="dc-folder"
          data-nested={folder.depth > 0}
          style={{ paddingInlineStart: `${Math.min(folder.depth, 4) * 0.58}rem` }}
        >
          <div className="dc-section" onContextMenu={(event) => void editFolder(event, folder)}>
            <button
              type="button"
              aria-expanded={!collapsed.has(folder.key)}
              title={[folder.path, projectLabels.get(scopedProjectKey(folder.ref))]
                .filter(Boolean)
                .join(" · ")}
              onClick={() => {
                const next = new Set(collapsed);
                if (!next.delete(folder.key)) next.add(folder.key);
                setCollapsed(next);
              }}
            >
              <ChevronDownIcon />
              {folder.group?.icon ? (
                <ThreadGroupIcon icon={folder.group.icon} className="size-3.5" />
              ) : (
                <FolderIcon size={13} />
              )}
              <span dir="auto">{folder.name}</span>
              {collapsed.has(folder.key) && <small>{folder.members.length}</small>}
            </button>
            <button
              type="button"
              className="dc-icon"
              aria-label={gt`Folder options`}
              onClick={(event) => void editFolder(event, folder)}
            >
              <EllipsisIcon />
            </button>
            <button
              type="button"
              className="dc-icon"
              title={gt`New chat in folder`}
              aria-label={gt`New chat in folder`}
              onClick={(event) => startInFolder(event, groupFor(folder), folder.members)}
            >
              <PlusIcon />
            </button>
          </div>
          {folder.group && !collapsed.has(folder.key) && (
            <button
              type="button"
              className="dc-folder-room"
              title={folder.group.name}
              onClick={() => {
                if (folder.group) openFolderChannel(folder.ref, folder.group);
              }}
            >
              <HashIcon size={14} />
              <span dir="auto">{folder.group.name}</span>
            </button>
          )}
          {shown.map(renderRow)}
        </section>
      ))}
      <div className="dc-section">
        <span className="flex-1">{roots.size ? gt`Ungrouped chats` : gt`Chats`}</span>
        {props.startChat && (
          <button
            type="button"
            className="dc-icon"
            title={gt`New chat`}
            aria-label={gt`New chat`}
            onClick={props.startChat}
          >
            <PlusIcon />
          </button>
        )}
      </div>
      {ungrouped.map(renderRow)}
      {roots.size === 0 && ungrouped.length === 0 && (
        <p className="dc-hint">{gt`No active chats. Start a new chat above.`}</p>
      )}
      {shelves.snoozedCount > 0 && (
        <>
          <div className="dc-section">
            <button type="button" aria-expanded={snoozed} onClick={() => setSnoozed(!snoozed)}>
              <ChevronDownIcon />
              {gt`Snoozed`} <span>{shelves.snoozedCount}</span>
            </button>
          </div>
          {shelves.visibleSnoozedThreads.map(renderRow)}
        </>
      )}
      {shelves.settledCount > 0 && (
        <>
          <div className="dc-section">
            <button type="button" aria-expanded={settled} onClick={() => setSettled(!settled)}>
              <ChevronDownIcon />
              {gt`Settled`} <span>{shelves.settledCount}</span>
            </button>
          </div>
          {shelves.renderedSettledThreads.map(renderRow)}
          {settled && shelves.hiddenSettledCount > 0 && (
            <button
              type="button"
              className="dc-tool"
              disabled={older.loading}
              onClick={() => {
                if (retry) older.retry();
                else setLimit(limit + THREAD_LIST_SETTLED_PAGE_COUNT);
              }}
            >
              {older.loading ? gt`Loading…` : retry ? gt`Retry` : gt`Show more`}
            </button>
          )}
        </>
      )}
    </>
  );
}
