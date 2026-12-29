import {
  scopeProjectRef,
  scopedProjectKey,
  scopedThreadKey,
} from "@t3tools/client-runtime/environment";
import {
  deriveThreadListShelves,
  partitionThreadList,
  resolveOlderSettledScopes,
  THREAD_LIST_SETTLED_INITIAL_COUNT,
  THREAD_LIST_SETTLED_PAGE_COUNT,
} from "@t3tools/client-runtime/state/thread-list";
import { hasUnseenCompletion, resolveThreadListRowStatus } from "@t3tools/client-runtime/state/thread-status";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ThreadGroup } from "@t3tools/contracts/orchestrationV2";
import { useNavigate } from "@tanstack/react-router";
import { composerFileLinksToPlainText } from "@t3tools/shared/composerInlineTokens";
import { replaceComposerContextReferences } from "@t3tools/shared/composerContextReferences";
import { assistantCitationsToPlainText } from "@t3tools/shared/assistantCitations";
import { useGT } from "gt-react";
import {
  ChevronDownIcon, EllipsisIcon, HashIcon, PinIcon, PlusIcon, SquarePenIcon, XIcon,
} from "lucide-react";
import { memo, useState, type MouseEvent } from "react";

import { resolveThreadLastVisitedAt, useSnoozeWakeClock } from "../components/Sidebar.logic";
import { ThreadGroupIcon } from "../components/ProjectFavicon";
import { openThreadGroupDialog } from "../components/ThreadGroupDialog";
import { useActiveRowReveal, type SidebarRouteReveal } from "../components/sidebar/routeReveal";
import {
  draftTerminalLabel, useDraftTerminalLabels, useSidebarDrafts,
} from "../components/sidebar/SidebarDraftBlock";
import { useComposerDraftStore, type DraftId } from "../composerDraftStore";
import { openContextMenuFromKeyboard } from "../contextMenuSource";
import { useStableCallback } from "../hooks/useStableCallback";
import { discardComposerDraft } from "../lib/discardComposerDraft";
import type { SidebarProjectSnapshot } from "../sidebarProjectGrouping";
import { readThreadShells, useDelegatedUnderParent, useServerConfigEnvironmentIds } from "../state/entities";
import { useOlderSettledShelf, useOlderSettledShelfGrowth } from "../state/olderSettledShelf";
import { readEnvironmentScope } from "../state/session";
import { buildThreadRouteParams } from "../threadRoutes";
import { useUiStateStore } from "../uiStateStore";
import {
  channelKey, channelRef, chooseAction, useChannelActions, useChannelShortcuts, type Channel,
} from "./channelActions";

const ChannelRow = memo(function ChannelRow(props: {
  thread: Channel;
  active: boolean;
  context: string;
  reveal: ReturnType<typeof useActiveRowReveal> | null;
  navigate: (ref: ScopedThreadRef) => void;
  menu: ReturnType<typeof useChannelActions>;
}) {
  const { thread, active, reveal, navigate, menu, context } = props;
  const gt = useGT();
  const key = channelKey(thread);
  const localVisit = useUiStateStore((s) => s.threadLastVisitedAtById[key]);
  const lastVisitedAt = resolveThreadLastVisitedAt(thread.lastVisitedAt, localVisit);
  const status = resolveThreadListRowStatus({ ...thread, lastVisitedAt });
  const unread = hasUnseenCompletion({ ...thread, lastVisitedAt });
  const state = status === "ready" ? (unread ? "unread" : null) : status;
  const title = thread.title || gt`New thread`;
  const label = [title, context, thread.branch, state].filter(Boolean).join(" · ");
  const Icon = thread.pinnedAt ? PinIcon : HashIcon;
  const showMenu = (event: MouseEvent) => void menu(event, thread);
  return (
    <div
      className="dc-channel"
      data-active={active}
      data-unread={unread}
      onContextMenu={showMenu}
      onKeyDown={openContextMenuFromKeyboard}
    >
      <button
        type="button"
        title={label}
        aria-label={label}
        aria-current={active ? "page" : undefined}
        ref={reveal ? (node) => reveal(node, key) : undefined}
        onClick={() => navigate(channelRef(thread))}
      >
        <Icon size={16} />
        <span dir="auto">{title}</span>
        {state && <i className="dc-signal" data-status={state} />}
      </button>
      <button type="button" className="dc-icon dc-more" aria-label={gt`Thread actions`} onClick={showMenu}>
        <EllipsisIcon />
      </button>
    </div>
  );
});

function DraftRow(props: {
  id: DraftId;
  active: boolean;
  frozen: ReturnType<typeof useSidebarDrafts>["routeDraftComposer"];
  terminals: ReturnType<typeof useDraftTerminalLabels>;
  open: () => void;
  reveal: ReturnType<typeof useActiveRowReveal>;
}) {
  const { id, active, terminals, frozen, open, reveal } = props;
  const gt = useGT();
  const session = useComposerDraftStore((s) => s.getDraftSession(id));
  const composer = useComposerDraftStore((s) => active ? frozen : s.draftsByThreadKey[id]);
  if (!session) return null;
  const line = composer?.prompt.trim().split("\n", 1)[0] ?? "";
  const prompt = replaceComposerContextReferences(line, (token) => token.label);
  const preview = assistantCitationsToPlainText(composerFileLinksToPlainText(prompt)) ||
    draftTerminalLabel(session, terminals) || gt`New chat`;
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
        <span dir="auto">{title}</span>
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
  threads: readonly Channel[];
  threadRef: ScopedThreadRef | null;
  draftId: DraftId | null;
  routeReveal: SidebarRouteReveal;
  projectLabels: ReadonlyMap<string, string>;
  startInFolder: (event: MouseEvent, group: ThreadGroup, members: readonly Channel[]) => void;
  closeDrawer: () => void;
}) {
  const { project, threads, threadRef, draftId, routeReveal, projectLabels, startInFolder, closeDrawer } = props;
  const gt = useGT();
  const navigate = useNavigate();
  const activeKey = threadRef ? scopedThreadKey(threadRef) : draftId ? `draft:${draftId}` : null;
  const reveal = useActiveRowReveal(routeReveal, activeKey);
  const delegatedUnderParent = useDelegatedUnderParent();
  const configs = useServerConfigEnvironmentIds();
  const scopedProjectKeys = project ? new Set(project.memberProjectRefs.map(scopedProjectKey)) : null;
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
  const activeDraft = useComposerDraftStore((s) => draftId ? s.getDraftSession(draftId) : null);
  const drafts = draftId && activeDraft && !activeDraft.promotedTo &&
    !draftIds.includes(draftId) &&
    (!scopedProjectKeys || scopedProjectKeys.has(scopedProjectKey(activeDraft)))
      ? [draftId, ...draftIds]
      : draftIds;
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const folders = new Map<string, { group: ThreadGroup; threads: Channel[] }>();
  const ungrouped: Channel[] = [];
  for (const thread of [...list.pinnedThreads, ...list.activeThreads]) {
    const group = thread.group;
    if (!group) {
      ungrouped.push(thread);
      continue;
    }
    const folder = folders.get(group.id);
    if (folder) folder.threads.push(thread);
    else folders.set(group.id, { group, threads: [thread] });
  }
  const displayed = [...folders.values()].map(({ group, threads: members }) => ({
    group,
    members,
    shown: collapsed.has(group.id) ? members.filter((t) => channelKey(t) === activeKey) : members,
  }));
  const channels = [...displayed.flatMap((f) => f.shown), ...ungrouped];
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
  for (const thread of [...channels, ...shelves.visibleSnoozedThreads, ...shelves.renderedSettledThreads]) {
    rows.set(channelKey(thread), () => open(channelRef(thread)));
  }
  useChannelShortcuts(threadRef, activeKey, rows);
  const menu = useChannelActions(activeKey, channels, open);
  const renderRow = (thread: Channel) => {
    const key = channelKey(thread);
    return (
      <ChannelRow
        key={key}
        thread={thread}
        context={projectLabels.get(scopedProjectKey(scopeProjectRef(thread.environmentId, thread.projectId))) ?? ""}
        active={key === activeKey}
        reveal={key === activeKey ? reveal : null}
        navigate={open}
        menu={menu}
      />
    );
  };
  const editFolder = async (event: MouseEvent, group: ThreadGroup) => {
    // Native folder edits cover every member, including ones outside the selected project.
    const members = readThreadShells().filter((t) => t.group?.id === group.id);
    const disabled = members.some((thread) =>
      !readEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope),
    );
    const kind = await chooseAction(event, [
      { id: "rename", label: gt`Edit folder…`, disabled },
      { id: "dissolve", label: gt`Ungroup threads…`, disabled },
    ]);
    if (kind !== "rename" && kind !== "dissolve") return;
    openThreadGroupDialog({
      kind,
      group,
      threads: members,
    });
  };

  return (
    <>
      {drafts.length > 0 && <div className="dc-section">{gt`Drafts`}</div>}
      {drafts.map((id) => (
        <DraftRow
          key={id}
          id={id}
          active={id === draftId}
          frozen={routeDraftComposer}
          terminals={terminals}
          open={() => openDraft(id)}
          reveal={reveal}
        />
      ))}
      {displayed.map(({ group, members, shown }) => (
        <section key={group.id}>
          <div className="dc-section" onContextMenu={(event) => void editFolder(event, group)}>
            <button
              type="button"
              aria-expanded={!collapsed.has(group.id)}
              title={group.name}
              onClick={() => {
                const next = new Set(collapsed);
                if (!next.delete(group.id)) next.add(group.id);
                setCollapsed(next);
              }}
            >
              <ChevronDownIcon />
              {group.icon && <ThreadGroupIcon icon={group.icon} className="size-3.5" />}
              <span dir="auto">{group.name}</span>
            </button>
            <button type="button" className="dc-icon" aria-label={gt`Folder options`} onClick={(event) => void editFolder(event, group)}>
              <EllipsisIcon />
            </button>
            <button type="button" className="dc-icon" title={gt`New chat in folder`} aria-label={gt`New chat in folder`} onClick={(event) => startInFolder(event, group, members)}>
              <PlusIcon />
            </button>
          </div>
          {shown.map(renderRow)}
        </section>
      ))}
      {(ungrouped.length > 0 || folders.size === 0) && (
        <div className="dc-section">{folders.size ? gt`Ungrouped` : gt`Channels`}</div>
      )}
      {ungrouped.map(renderRow)}
      {folders.size === 0 && ungrouped.length === 0 && (
        <p className="dc-hint">{gt`No active chats. Start a new chat to open a channel.`}</p>
      )}
      {shelves.snoozedCount > 0 && (
        <>
          <div className="dc-section">
            <button type="button" aria-expanded={snoozed} onClick={() => setSnoozed(!snoozed)}>
              <ChevronDownIcon />{gt`Snoozed`} <span>{shelves.snoozedCount}</span>
            </button>
          </div>
          {shelves.visibleSnoozedThreads.map(renderRow)}
        </>
      )}
      {shelves.settledCount > 0 && (
        <>
          <div className="dc-section">
            <button type="button" aria-expanded={settled} onClick={() => setSettled(!settled)}>
              <ChevronDownIcon />{gt`Settled`} <span>{shelves.settledCount}</span>
            </button>
          </div>
          {shelves.renderedSettledThreads.map(renderRow)}
          {settled && shelves.hiddenSettledCount > 0 && (
            <button type="button" className="dc-tool" disabled={older.loading} onClick={() => {
              if (retry) older.retry();
              else setLimit(limit + THREAD_LIST_SETTLED_PAGE_COUNT);
            }}>
              {older.loading ? gt`Loading…` : retry ? gt`Retry` : gt`Show more`}
            </button>
          )}
        </>
      )}
    </>
  );
}
