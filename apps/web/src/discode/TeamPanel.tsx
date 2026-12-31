import { useNavigate } from "@tanstack/react-router";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import { resolveThreadListRowStatus } from "@t3tools/client-runtime/state/thread-status";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  ArrowLeftIcon,
  ChevronRightIcon,
  EllipsisIcon,
  HashIcon,
  RefreshCwIcon,
  CheckCheckIcon,
  RotateCcwIcon,
  MessagesSquareIcon,
  UsersIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useEffectEvent, useState, type MouseEvent, type ReactNode } from "react";
import {
  channelThreadLists,
  directoryStamp,
  stampRoom,
  detachThread,
  recentChannel,
  roomChats,
  withChat,
  type ChannelThread,
} from "@t3tools/client-runtime/discode";
import { randomUUID } from "../lib/utils";
import { useGT } from "gt-react";
import { Button } from "../components/ui/button";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
  WorkspaceBreadcrumbText,
} from "../components/WorkspaceBreadcrumb";
import { SidebarTrigger } from "../components/ui/sidebar";
import { useWorkflowEnvironmentIds } from "../components/workflows/useWorkflowEnvironmentIds";
import { modelSelectionsEqual } from "@t3tools/shared/model";
import { openContextMenuFromKeyboard } from "../contextMenuSource";
import { chooseAction, useChatMenu } from "./channelActions";
import { useSetThreadGroups } from "../components/ThreadGroupDialog";
import { useOlderSettledShelf, useOlderSettledShelfGrowth } from "../state/olderSettledShelf";
import {
  resolveOlderSettledScopes,
  THREAD_LIST_SETTLED_PAGE_COUNT,
} from "@t3tools/client-runtime/state/thread-list";
import { scopedProjectKey } from "@t3tools/client-runtime/environment";
import { useShownThreadRouteTarget } from "../hooks/useShownThreadRouteTarget";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { useEnvironmentsWithScope } from "../state/session";
import { useScratchProject } from "../hooks/useScratchProject";
import { useProjects, useQuietThreadShells } from "../state/entities";
import { useConnectedEnvironmentIds, useEnvironments } from "../state/environments";
import { useEnvironmentQuery } from "../state/query";
import { serverEnvironment } from "../state/server";
import { buildThreadRouteParams } from "../threadRoutes";
import { useAgents } from "./agentAddress";
import { useProjectGroup, useChatDefaults } from "./projectHosts";
import { useProjectChannels } from "./channelSync";
import { ChannelUsage } from "./ChannelUsage";
import { ThreadHeaderExtras, ThreadPanelSlot } from "../components/chat/ThreadExtras";
import { RightPanelSheet } from "../components/RightPanelSheet";
import { useRightPanelSheetLayout } from "../hooks/useRightPanelSheetLayout";
import { closeRightPanel } from "../lib/closeRightPanel";
import {
  useRightPanelStore,
  selectActiveRightPanelSurface,
  selectThreadRightPanelState,
} from "../rightPanelStore";
import { useChannelRoute } from "./useChannelRoute";
import {
  closeChannel,
  lastChannelVisit,
  openChannel,
  resumeChannel,
  selectChat,
  type ChannelTarget,
} from "./directory";
import { folderPath } from "./navigation/folders";
import { useChannelChatOrder } from "./navigation/useSidebarOrder";
import { useRoomBook, type RoomData } from "./roomState";
import Settlement from "./Settlement";
import Timeline from "./legacy/Timeline";
import { TerminalTarget } from "./TerminalTarget";
import { projectSuffix } from "./workflowBundle";
import Workplans from "./Workplans";
import { JobStatus, WorkingIndicator } from "./WorkingIndicator";

function WorkingLabel({ thread, fallback }: { thread: EnvironmentThreadShell; fallback: string }) {
  const gt = useGT();
  const status = resolveThreadListRowStatus(thread);
  if (status !== "working" && status !== "preparing") return fallback;
  return (
    <span className="inline-flex items-center gap-1 align-middle">
      <WorkingIndicator />
      {gt`Working`}
    </span>
  );
}

const nativeKey = (t: EnvironmentThreadShell) => (t.group ? "group-" + t.group.id : "chat-" + t.id);
type SidePane =
  | "agents"
  | "chats"
  | { threadId: ThreadId; back: "agents" | "chats"; target: ChannelTarget }
  | null;

function ChannelHeader({
  target,
  project,
  environment,
  title,
  children,
}: {
  target: ChannelTarget;
  project: string | undefined;
  environment: string;
  title?: string;
  children?: ReactNode;
}) {
  const gt = useGT();
  return (
    <header
      data-chat-header
      className="dc-channel-header drag-region flex h-(--workspace-topbar-height) shrink-0 items-center gap-1 bg-background"
    >
      <SidebarTrigger />
      <WorkspaceBreadcrumb ariaLabel={gt`Channels`} className="mx-1 flex-1 overflow-hidden">
        <WorkspaceBreadcrumbItem className="max-w-[42%] shrink">
          {target.roomId ? (
            <button
              type="button"
              className="min-w-0 cursor-pointer hover:text-foreground"
              title={gt`Channel directory` + " · " + environment}
              onClick={() => openChannel(target.ref, undefined, "directory")}
            >
              <WorkspaceBreadcrumbText>{project ?? environment}</WorkspaceBreadcrumbText>
            </button>
          ) : (
            <WorkspaceBreadcrumbText>{project ?? environment}</WorkspaceBreadcrumbText>
          )}
        </WorkspaceBreadcrumbItem>
        <WorkspaceBreadcrumbSeparator />
        <WorkspaceBreadcrumbItem current className="flex-1">
          <WorkspaceBreadcrumbText dir="auto">
            {title ?? target.name ?? gt`Channels`}
          </WorkspaceBreadcrumbText>
        </WorkspaceBreadcrumbItem>
      </WorkspaceBreadcrumb>
      {children}
      <Button
        variant="ghost-muted"
        size="icon-sm"
        title="Return to T3 chat"
        aria-label="Return to T3 chat"
        onClick={closeChannel}
      >
        <XIcon />
      </Button>
    </header>
  );
}

export default function TeamPanel({
  target,
  children,
}: {
  target: ChannelTarget;
  children: ReactNode;
}) {
  const { environmentId: id, projectId } = target.ref;
  const { environments } = useEnvironments();
  const connected = useConnectedEnvironmentIds().includes(id);
  const { shownTarget } = useShownThreadRouteTarget();
  const cached =
    shownTarget?.kind === "server" &&
    shownTarget.threadRef.environmentId === id &&
    target.chatId === shownTarget.threadRef.threadId;
  const { openScratchProject } = useScratchProject();
  const [opening, setOpening] = useState(false);
  const projects = useProjects();
  const scratch = projects.find((p) => p.environmentId === id && p.isScratch);
  const project = projects.find((p) => p.environmentId === id && p.id === projectId);
  const label = environments.find((e) => e.environmentId === id)?.label ?? id;
  return (
    <section className="dc-workspace" aria-label="Channel workspace">
      {(!connected || !project || !scratch || !target.roomId) && (
        <ChannelHeader target={target} project={project?.title} environment={label} />
      )}
      {!connected ? (
        cached ? (
          <div className="dc-room-body">
            <div className="dc-discussion">{children}</div>
          </div>
        ) : (
          <p className="dc-pad">Reconnect to {label} to access this chat.</p>
        )
      ) : !project ? (
        <p className="dc-pad">Project unavailable on {label}.</p>
      ) : scratch ? (
        <Room
          target={target}
          project={project}
          cwd={scratch.workspaceRoot}
          environmentLabel={label}
          children={children}
        />
      ) : (
        <div className="dc-pad dc-panel">
          <p>
            Keep channels, notes and chats on {label} in T3’s “No project” folder, outside your
            repository. Clients with access to that workspace can read them. Each working chat keeps
            its native transcript.
          </p>
          <button
            className="dc-primary"
            disabled={opening}
            onClick={async () => {
              setOpening(true);
              try {
                await openScratchProject(id);
              } finally {
                setOpening(false);
              }
            }}
          >
            Enable shared channels on {label}
          </button>
        </div>
      )}
    </section>
  );
}

function Room({
  target,
  project,
  cwd,
  environmentLabel,
  children,
}: {
  children: ReactNode;
  target: ChannelTarget;
  project: EnvironmentProject;
  cwd: string;
  environmentLabel: string;
}) {
  const gt = useGT();
  const { ref, roomId = "" } = target;
  const { environmentId: id, projectId } = ref;
  const book = useRoomBook(id, projectId, cwd, roomId);
  const { pending } = book;
  const group = useProjectGroup(ref);
  const defaults = useChatDefaults();
  const online = useConnectedEnvironmentIds();
  const { environments } = useEnvironments();
  const writable = useEnvironmentsWithScope(environments, AuthOrchestrationOperateScope);
  const merged = useProjectChannels(group?.memberProjectRefs ?? [ref]);
  const localSource = (channel: (typeof merged)[number]) =>
    channel.sources.find((source) => scopedProjectKey(source.ref) === scopedProjectKey(ref));
  const channel = merged.find((c) => localSource(c)?.roomId === roomId);
  const otherRows = (channel?.sources ?? [])
    .filter((s) => scopedProjectKey(s.ref) !== scopedProjectKey(ref))
    .flatMap((source) => source.rows.map((row) => ({ ...row, source })));
  const labelOf = (host: typeof id) =>
    environments.find((e) => e.environmentId === host)?.label ?? host;
  const threads = useQuietThreadShells().filter(
    (t) => t.environmentId === id && t.projectId === projectId,
  );
  const usable = threads.filter((t) => !t.archivedAt && !t.workflowRun && !t.handoff);
  const anchor = usable.find((t) => nativeKey(t) === roomId || "chat-" + t.id === roomId);
  const room = book.room;
  const title = room.name || target.name || anchor?.group?.name || anchor?.title || roomId;
  const save = async (next: RoomData, key = roomId) => {
    const name = next.name || (key === roomId ? title : key);
    return book.save({ ...next, name }, key);
  };
  const [path, setPath] = useState(target.name ?? "");
  const [renaming, rename] = useState<string>();
  const valid = folderPath(path);
  const duplicate = (name: string) =>
    Object.entries(book.book.rooms).some(
      ([key, value]) => key !== roomId && value.name?.toLowerCase() === name.toLowerCase(),
    );
  const [currentTab, setTab] = useState({ target, view: target.view });
  const view = currentTab.target === target ? currentTab.view : target.view;
  const setView = (value: ChannelTarget["view"]) => setTab({ target, view: value });
  const [showSettled, setShowSettled] = useState(false);
  const [history, setHistory] = useState<string>();
  const sheet = useRightPanelSheetLayout();
  const [rail, setRail] = useState<SidePane>(null);
  const inspection = rail && typeof rail === "object" ? rail : null;
  const pane =
    view === "chats"
      ? "chats"
      : ((inspection && inspection.target !== target ? null : rail) ?? (sheet ? null : "agents"));
  const back = pane && typeof pane === "object" ? pane.back : (pane ?? "agents");
  const [agents] = useAgents();
  const byId = new Map(threads.map((t) => [t.id, t]));
  const resume = useEffectEvent(() => {
    resumeChannel(target, recentChannel(book.book.rooms, byId, lastChannelVisit(ref)));
  });
  useEffect(() => {
    if (target.view === "recent" && book.ready && !pending) resume();
  }, [target, book.ready, pending]);
  const navigate = useNavigate();
  const { menu, moveDialog, actions, succeeded } = useChatMenu();
  const setGroups = useSetThreadGroups();
  const [limit, setLimit] = useState(THREAD_LIST_SETTLED_PAGE_COUNT);
  const older = useOlderSettledShelf({
    scopes: resolveOlderSettledScopes({
      environmentIds: [id],
      scopedProjectKeys: new Set([scopedProjectKey(ref)]),
    }),
    expanded: showSettled && pane === "chats",
    visibleCount: limit,
  });
  const oldThreads = threads.filter((t) => t.settledOverride === "settled" && older.isListed(t));
  const retryOlder = useOlderSettledShelfGrowth(older, oldThreads);
  const lists = channelThreadLists(roomId ? { [roomId]: room } : book.book.rooms, byId);
  const rows = lists.get(roomId) ?? [];
  const { ordered, drag: dragChat } = useChannelChatOrder(
    ref,
    roomId,
    rows,
    (row) => row.thread.id,
    {
      ids: room.sync?.chatOrder?.ids
        .filter((key) => key.startsWith(id + ":"))
        .map((key) => key.slice(id.length + 1)),
      save: (ids) => {
        if (!roomId || !book.ready || pending) return;
        const sync = room.sync ?? stampRoom(roomId, room, room, randomUUID()).sync!;
        const chatOrder = {
          ids: [
            ...ids.map((key) => id + ":" + key),
            ...(sync.chatOrder?.ids.filter((key) => !key.startsWith(id + ":")) ?? []),
          ],
          at: directoryStamp([sync.chatOrder?.at], randomUUID()),
        };
        void save({ ...room, sync: { ...sync, chatOrder } });
      },
    },
  );
  const activeRows = ordered.filter((row) => !row.settled);
  const listed = showSettled ? ordered : activeRows;
  const remote = otherRows.filter((row) => showSettled || !row.settled);
  const chatCount = activeRows.length + otherRows.filter((row) => !row.settled).length;
  const conversation = view === "conversation" || view === "new" || view === "chats";
  const selected = useChannelRoute(
    target,
    title,
    room,
    rows,
    conversation && book.ready && !pending,
    !!book.book.rooms[roomId],
    save,
  );
  const selectedRef = selected ? scopeThreadRef(id, selected) : null;
  const nativeOpen = useRightPanelStore(
    (state) => selectThreadRightPanelState(state.byThreadKey, selectedRef).isOpen,
  );
  if (inspection && (inspection.target !== target || nativeOpen)) setRail(null);
  const showPane = (next: SidePane) => {
    if (nativeOpen && selectedRef) {
      closeRightPanel(
        selectedRef,
        selectActiveRightPanelSurface(useRightPanelStore.getState().byThreadKey, selectedRef),
      );
    }
    if (next === "chats" && (pane === null || pane === "agents")) setShowSettled(false);
    if (view === "chats") setView("conversation");
    setRail(next);
  };
  const inspect = (threadId: ThreadId) => showPane({ threadId, back, target });
  const detailsOpen =
    !nativeOpen && !!selected && inspection?.target === target && inspection.threadId === selected;
  const toggleDetails = () => {
    if (detailsOpen) showPane(sheet ? null : back);
    else if (selected) inspect(selected);
  };
  const current = rows.find((row) => row.thread.id === selected);
  const participants = new Map<string, { name: string; thread: EnvironmentThreadShell }>();
  for (const row of rows) {
    const { thread } = row;
    if (!thread.latestUserMessageAt && !thread.latestRun) continue;
    const name =
      row.name ??
      agents.find((a) => modelSelectionsEqual(a.modelSelection, thread.modelSelection))?.name ??
      thread.modelSelection.instanceId;
    if (!participants.has(name.toLowerCase()))
      participants.set(name.toLowerCase(), { name, thread });
  }
  const toggleSettled = async ({ thread, settled, legacy }: ChannelThread) => {
    const threadRef = scopeThreadRef(id, thread.id);
    const result = await (settled
      ? actions.unsettleThread(threadRef)
      : actions.settleThread(threadRef));
    if (!succeeded(result)) return;
    if (settled && legacy?.settled) await save(withChat(room, { ...legacy, settled: undefined }));
    if (!settled && selected === thread.id) {
      const next = activeRows.find((r) => r.thread.id !== selected);
      openChannel(ref, roomId, next ? "conversation" : "new", title, next?.thread.id);
    }
  };
  const open = async (threadId: ThreadId) => {
    if (rows.some((r) => r.thread.id === threadId)) {
      selectChat(target, threadId);
      return;
    }
    closeChannel();
    await navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(id, threadId)),
    });
  };
  const detach = async ({ thread, legacy }: ChannelThread) => {
    if (
      thread.group &&
      nativeKey(thread) === roomId &&
      (await setGroups([{ thread, group: null }])).length
    )
      return;
    let next = legacy?.attachedThreadId === thread.id ? detachThread(room, legacy) : room;
    if (room.linked?.includes(thread.id))
      next = { ...next, linked: room.linked.filter((key) => key !== thread.id) };
    if (next !== room && !(await save(next))) return;
    if (selected === thread.id) closeChannel();
  };
  const show = (panel: "settings" | "jobs", cleanup = false) =>
    window.dispatchEvent(
      new CustomEvent("discode:" + panel, { detail: { ...ref, roomId, cleanup } }),
    );
  const enabled = useWorkflowEnvironmentIds().includes(id);
  const query = useEnvironmentQuery(
    enabled && roomId ? serverEnvironment.workflowsLive({ environmentId: id, input: {} }) : null,
  );
  const known = new Set(
    room.items.flatMap((item) => [
      ...(item.previousRuns ?? []),
      ...(item.runId ? [item.runId] : []),
    ]),
  );
  const runs =
    query.data?.runs.filter(
      (r) =>
        r.workflow.endsWith(projectSuffix(projectId)) &&
        (r.tags?.includes("room-" + roomId) || known.has(r.runId)),
    ) ?? [];
  const options = new Map<string, string>();
  for (const chat of usable) {
    if (!book.book.rooms[nativeKey(chat)])
      options.set(nativeKey(chat), chat.group?.name ?? chat.title);
  }
  const refresh = book.refresh;
  const poll = useEffectEvent(() => {
    if (!pending && !document.hidden && !book.error) refresh();
  });
  useEffect(() => {
    if (!roomId) return;
    const timer = window.setInterval(poll, 30_000);
    return () => window.clearInterval(timer);
  }, [roomId]);
  const alert = (book.problem || book.error) && (
    <div className="dc-panel dc-notice dc-pad">
      <span role="alert">{book.problem || book.error}</span>
      <button className="dc-subtle" onClick={refresh}>
        Reload
      </button>
    </div>
  );
  if (!book.ready || target.view === "recent")
    return (
      <>
        {roomId && (
          <ChannelHeader target={target} project={project.title} environment={environmentLabel} />
        )}
        {alert || <p className="dc-pad">Loading channels…</p>}
      </>
    );
  const destination = view === "chats" || view === "settle" ? view : "conversation";
  if (!roomId)
    return (
      <div className="dc-panel dc-pad dc-scroll">
        {alert}
        {view === "settle" && (
          <strong>Choose a channel or native folder to settle its chats.</strong>
        )}
        {view === "chats" && <strong>Choose a channel or native folder to see its chats.</strong>}
        {[false, true].map((archived) => (
          <section className="dc-panel" key={String(archived)}>
            <strong>{archived ? "Archived channels" : "Shared channels"}</strong>
            {Object.entries(book.book.rooms)
              .filter(([, r]) => !!r.archived === archived)
              .map(([key, r]) => (
                <div className="dc-line" key={key}>
                  <button
                    className="dc-row"
                    onClick={() => openChannel(ref, key, destination, r.name)}
                  >
                    <HashIcon size={15} />
                    {r.name || options.get(key) || key} ·{" "}
                    {merged
                      .find((c) => localSource(c)?.roomId === key)
                      ?.sources.reduce((sum, s) => sum + s.rows.length, 0) ??
                      lists.get(key)?.length ??
                      0}{" "}
                    {gt`Chats`}
                  </button>
                  <button
                    className="dc-subtle"
                    disabled={pending}
                    onClick={() => void save({ ...r, archived: !archived }, key)}
                  >
                    {archived ? "Restore" : "Archive"}
                  </button>
                </div>
              ))}
          </section>
        ))}
        <details>
          <summary>Start from a native folder or chat · {options.size}</summary>
          {[...options].map(([key, text]) => (
            <button
              key={key}
              className="dc-row"
              onClick={() => openChannel(ref, key, destination, text)}
            >
              {text}
            </button>
          ))}
        </details>
      </div>
    );
  const detail = pane && typeof pane === "object" ? byId.get(pane.threadId) : undefined;
  const paneLabel = pane === "chats" ? gt`Chats` : detail ? gt`Thread details` : gt`Agents`;
  const openDiscussion = (chatId?: string) => {
    showPane(sheet ? null : "chats");
    if (chatId) selectChat(target, chatId);
    else {
      const refs = channel?.sources.map((s) => s.ref) ?? [ref];
      const destination = defaults.choose(
        group?.projectKey ?? "",
        refs,
        (p) => online.includes(p.environmentId) && writable.has(p.environmentId),
      );
      const source = channel?.sources.find(
        (s) => destination && scopedProjectKey(s.ref) === scopedProjectKey(destination),
      );
      if (destination) openChannel(destination, source?.roomId ?? roomId, "new", title);
    }
  };
  const sidebar = pane && (
    <aside className="dc-panel dc-roster" aria-label={paneLabel}>
      <div className="dc-line dc-rail-head">
        {!sheet && pane === "chats" && (
          <button aria-label={gt`Agents`} onClick={() => showPane("agents")}>
            <ArrowLeftIcon size={16} />
          </button>
        )}
        {detail && (
          <button
            aria-label={back === "chats" ? gt`Chats` : gt`Agents`}
            onClick={() => showPane(back)}
          >
            <ArrowLeftIcon size={16} />
          </button>
        )}
        <strong
          className={
            !sheet && conversation && selected
              ? "dc-rail-label dc-fill drag-region leading-(--workspace-topbar-height)"
              : "dc-rail-label dc-fill"
          }
        >
          {paneLabel}
          {pane === "chats"
            ? " · " + (listed.length + remote.length)
            : detail
              ? ""
              : " · " + participants.size}
        </strong>
        {sheet && (
          <button aria-label={gt`Close`} onClick={() => showPane(null)}>
            <XIcon size={16} />
          </button>
        )}
      </div>
      <div className="dc-panel dc-scroll dc-rail-content" key={detail?.id ?? paneLabel}>
        {pane === "chats" && (
          <button
            className="dc-subtle"
            disabled={!!room.archived}
            onClick={async (event) => {
              if (!channel || channel.sources.length < 2) return openDiscussion();
              const action = await chooseAction(
                event,
                channel.sources.map(({ ref }, index) => ({
                  id: String(index),
                  label: gt`New chat on ${{ host: labelOf(ref.environmentId) }}`,
                  disabled: !online.includes(ref.environmentId) || !writable.has(ref.environmentId),
                })),
              );
              const source = action && channel.sources[Number(action)];
              if (source) openChannel(source.ref, source.roomId, "new", title);
            }}
          >
            + {gt`New chat`}
          </button>
        )}
        {pane === "chats" ? (
          <>
            <button
              className="dc-subtle"
              aria-pressed={showSettled}
              onClick={() => setShowSettled(!showSettled)}
            >
              {showSettled ? gt`Hide settled chats` : gt`Show settled chats`}
            </button>
            {remote.map(({ source, thread, settled }) => {
              const connected = online.includes(thread.environmentId);
              return (
                <button
                  type="button"
                  key={JSON.stringify([thread.environmentId, thread.id])}
                  className="dc-row"
                  onClick={() => {
                    if (connected)
                      openChannel(source.ref, source.roomId, "conversation", title, thread.id);
                    else {
                      closeChannel();
                      void navigate({
                        to: "/$environmentId/$threadId",
                        params: buildThreadRouteParams(
                          scopeThreadRef(thread.environmentId, thread.id),
                        ),
                      });
                    }
                  }}
                >
                  <span className="dc-fill">
                    <strong dir="auto">{thread.title || gt`New chat`}</strong>
                    <small>
                      {labelOf(thread.environmentId)} ·{" "}
                      {!connected ? (
                        gt`Offline`
                      ) : settled ? (
                        gt`Settled`
                      ) : (
                        <WorkingLabel thread={thread} fallback={gt`Active`} />
                      )}
                    </small>
                  </span>
                </button>
              );
            })}
            {!listed.length && !remote.length && (
              <p>{gt`No active chats. Start a new chat above.`}</p>
            )}
            {listed.map((row) => {
              const { thread, settled, legacy } = row;
              const showMenu = (event: MouseEvent) =>
                void menu(event, thread, {
                  navigate: (ref) => openDiscussion(ref.threadId),
                  settled,
                  settle: () => toggleSettled(row),
                  reopen: () => toggleSettled(row),
                  disableTriage: pending || !!room.archived,
                });
              const detachable =
                legacy?.attachedThreadId === thread.id ||
                room.linked?.includes(thread.id) ||
                (!!thread.group && nativeKey(thread) === roomId && !legacy);
              return (
                <div
                  key={thread.id}
                  className="dc-chat-detail"
                  {...dragChat(thread.id)}
                  data-current={thread.id === selected}
                  onContextMenu={showMenu}
                  onKeyDown={openContextMenuFromKeyboard}
                >
                  <div className="dc-line">
                    <button
                      className="dc-row"
                      aria-current={selected === thread.id ? "page" : undefined}
                      onClick={() => openDiscussion(thread.id)}
                    >
                      <span className="dc-fill">
                        <strong dir="auto" title={thread.title}>
                          {thread.title || gt`New chat`}
                        </strong>
                        <small>
                          {settled ? (
                            gt`Settled`
                          ) : (
                            <WorkingLabel thread={thread} fallback={gt`Active`} />
                          )}
                          {" · "}
                          {thread.modelSelection.model}
                          {group && group.groupedProjectCount > 1 && " · " + environmentLabel}
                        </small>
                      </span>
                    </button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={gt`Thread actions for ${{ title: thread.title || gt`New chat` }}`}
                      title={gt`Thread actions`}
                      aria-haspopup="menu"
                      onClick={showMenu}
                    >
                      <EllipsisIcon />
                    </Button>
                    <button
                      aria-label={gt`Thread details`}
                      title={gt`Thread details`}
                      onClick={() => inspect(thread.id)}
                    >
                      <ChevronRightIcon size={16} />
                    </button>
                  </div>
                  <div className="dc-line dc-wrap">
                    <button
                      className="dc-subtle"
                      disabled={pending || !!room.archived}
                      onClick={() => void toggleSettled(row)}
                    >
                      {settled ? gt`Reopen` : gt`Settle chat`}
                    </button>
                    {detachable && (
                      <button
                        className="dc-subtle"
                        disabled={pending || !!room.archived}
                        onClick={() => void detach(row)}
                      >{gt`Detach chat`}</button>
                    )}
                  </div>
                </div>
              );
            })}
            {showSettled && older.unloadedCount(threads) > 0 && (
              <button
                className="dc-subtle"
                disabled={older.loading}
                onClick={() =>
                  retryOlder ? older.retry() : setLimit(limit + THREAD_LIST_SETTLED_PAGE_COUNT)
                }
              >
                {older.loading ? gt`Loading…` : retryOlder ? gt`Retry` : gt`Show more`}
              </button>
            )}
            <button
              className="dc-subtle"
              onClick={() => {
                setRail(null);
                setView("settle");
              }}
            >{gt`Bulk settle…`}</button>
            <button
              className="dc-subtle"
              onClick={() => {
                setRail(null);
                setView("tasks");
              }}
            >
              {gt`Tasks`} · {room.items.length}
            </button>
          </>
        ) : detail ? (
          <>
            <strong dir="auto">{detail.title}</strong>
            <dl className="dc-thread-info">
              <dt>{gt`Model`}</dt>
              <dd>{detail.modelSelection.model}</dd>
              <dt>{gt`Environment`}</dt>
              <dd>{environmentLabel}</dd>
              {detail.branch && (
                <>
                  <dt>{gt`Branch`}</dt>
                  <dd>{detail.branch}</dd>
                </>
              )}
              <dt>{detail.worktreePath ? gt`Worktree` : gt`Workspace`}</dt>
              <dd>{detail.worktreePath ?? project.workspaceRoot}</dd>
            </dl>
            <button
              className="dc-primary"
              disabled={!!detail.archivedAt}
              onClick={() => void open(detail.id)}
            >{gt`Open chat`}</button>
          </>
        ) : (
          <>
            {[...participants.values()].map(({ name, thread }) => (
              <button className="dc-row" key={name} onClick={() => inspect(thread.id)}>
                <span className="dc-avatar">{name[0]?.toUpperCase()}</span>
                <span className="dc-fill">
                  <strong>@{name}</strong>
                  <small>{thread.modelSelection.model}</small>
                  {thread.worktreePath && (
                    <small title={thread.worktreePath}>
                      {gt`Worktree`} · {thread.branch || thread.worktreePath}
                    </small>
                  )}
                  <small>
                    {thread.archivedAt ? (
                      gt`Archived`
                    ) : thread.hasPendingApprovals || thread.hasPendingUserInput ? (
                      gt`Needs input`
                    ) : (
                      <WorkingLabel thread={thread} fallback={gt`Idle`} />
                    )}
                  </small>
                </span>
              </button>
            ))}
            {!participants.size && <p>{gt`Agents appear here when they work in this channel.`}</p>}
            <details>
              <summary>{gt`Channel tools`}</summary>
              <div className="dc-panel">
                <button className="dc-subtle" disabled={pending} onClick={refresh}>
                  <RefreshCwIcon size={14} /> {gt`Refresh channels`}
                </button>
                {roomChats(room).map(
                  (chat) =>
                    chat.legacy && (
                      <details
                        key={chat.id}
                        open={history === chat.id}
                        onToggle={(event) => {
                          if (event.currentTarget.open) setHistory(chat.id);
                          else
                            setHistory((previous) => (previous === chat.id ? undefined : previous));
                        }}
                      >
                        <summary>
                          {chat.title || chat.legacy.source} · {chat.legacy.posts}
                        </summary>
                        {history === chat.id && <Timeline id={id} cwd={cwd} legacy={chat.legacy} />}
                      </details>
                    ),
                )}
                {roomChats(room).some((c) => c.posts?.some((p) => !p.to.length)) && (
                  <details>
                    <summary>{gt`Notes`}</summary>
                    {roomChats(room)
                      .flatMap((c) => c.posts ?? [])
                      .filter((p) => !p.to.length)
                      .map((p) => (
                        <p key={p.id} dir="auto">
                          {p.text}
                        </p>
                      ))}
                  </details>
                )}
                <button className="dc-subtle" onClick={() => setView("tasks")}>
                  {gt`Tasks`} · {room.items.length}
                </button>
                <button className="dc-subtle" onClick={() => show("jobs")}>
                  Jobs & approvals
                </button>
                <button className="dc-subtle" onClick={() => show("settings")}>
                  Integrations
                </button>
                <button className="dc-subtle" onClick={() => show("settings", true)}>
                  Worktree cleanup
                </button>
                {runs.slice(0, 8).map((r) => (
                  <button
                    key={r.runId}
                    className="dc-row"
                    onClick={() => {
                      closeChannel();
                      void navigate({ to: "/workflows", search: { env: id, run: r.runId } });
                    }}
                  >
                    {r.title} · <JobStatus run={r} />
                  </button>
                ))}
              </div>
            </details>
            {!book.book.rooms[roomId] && (
              <button className="dc-primary" disabled={pending} onClick={() => void save(room)}>
                Save channel
              </button>
            )}
            {!room.archived && (
              <details>
                <summary>Channel settings</summary>
                <label>
                  {gt`Channel name`}
                  <input
                    value={path}
                    onFocus={() => {
                      if (renaming === undefined) {
                        rename(title);
                        setPath(title);
                      }
                    }}
                    onChange={(e) => setPath(e.target.value)}
                  />
                </label>
                {renaming !== undefined && renaming !== title && (
                  <p role="alert">The channel name changed. Reload before renaming.</p>
                )}
                <button
                  className="dc-subtle"
                  disabled={
                    pending || !valid || duplicate(valid) || renaming !== title || valid === title
                  }
                  onClick={async () => {
                    if (valid && (await save({ ...room, name: valid }))) rename(undefined);
                  }}
                >{gt`Rename`}</button>
                <small>
                  Native folders retain their names. Archiving hides only this channel. Jobs and
                  working chats stay active.
                </small>
                <button
                  className="dc-subtle"
                  disabled={pending}
                  onClick={() => void save({ ...room, archived: true })}
                >
                  Archive channel
                </button>
              </details>
            )}
          </>
        )}
      </div>
      <ChannelUsage project={project} agents={agents} participants={participants} />
    </aside>
  );
  const controls = (
    <>
      <Button
        variant="ghost-muted"
        size="sm"
        aria-pressed={!nativeOpen && pane === "chats"}
        title={gt`Chats` + " · " + chatCount}
        aria-label={gt`Chats`}
        onClick={() => showPane(!nativeOpen && pane === "chats" ? null : "chats")}
      >
        <MessagesSquareIcon />
        <span className="dc-chats-label">
          {gt`Chats`} · {chatCount}
        </span>
      </Button>
      {conversation && current && !room.archived && (
        <Button
          variant="ghost-muted"
          size="icon-sm"
          disabled={pending}
          aria-label={current.settled ? gt`Reopen` : gt`Settle chat`}
          title={current.settled ? gt`Reopen` : gt`Settle chat`}
          onClick={() => void toggleSettled(current)}
        >
          {current.settled ? <RotateCcwIcon /> : <CheckCheckIcon />}
        </Button>
      )}
      <Button
        variant="ghost-muted"
        size="icon-sm"
        aria-label={gt`Agents`}
        title={gt`Agents`}
        aria-pressed={!nativeOpen && pane === "agents"}
        onClick={() => showPane(sheet && !nativeOpen && pane === "agents" ? null : "agents")}
      >
        <UsersIcon />
      </Button>
    </>
  );
  return (
    <>
      {(!conversation || !selected) && (
        <ChannelHeader
          target={target}
          project={project.title}
          environment={environmentLabel}
          title={title}
        >
          {!conversation && (
            <Button
              variant="ghost"
              size="icon-sm"
              title={gt`Back to chat`}
              aria-label={gt`Back to chat`}
              onClick={() => setView("conversation")}
            >
              <ArrowLeftIcon />
            </Button>
          )}
          {controls}
        </ChannelHeader>
      )}
      {alert}
      {moveDialog}
      {room.archived && (
        <div className="dc-panel dc-notice dc-pad">
          Archived · active jobs continue.
          <button
            className="dc-primary"
            disabled={pending}
            onClick={() => void save({ ...room, archived: false })}
          >
            Restore channel
          </button>
        </div>
      )}
      <div className="dc-room-body">
        {conversation && (
          <div className="dc-discussion">
            {selected && (
              <ThreadHeaderExtras
                value={
                  <div className="dc-thread-controls">
                    <button
                      className="dc-thread-channel"
                      title={title}
                      onClick={() => openChannel(ref, undefined, "directory")}
                    >
                      <HashIcon size={14} />
                      <span>
                        {title}
                        {group && group.groupedProjectCount > 1 && " · " + environmentLabel}
                      </span>
                    </button>
                    {controls}
                  </div>
                }
              >
                <ThreadPanelSlot value={{ content: sidebar, detailsOpen, toggleDetails }}>
                  {children}
                </ThreadPanelSlot>
              </ThreadHeaderExtras>
            )}
          </div>
        )}
        {view === "tasks" && (
          <div className="dc-pad dc-panel dc-scroll dc-main">
            <TerminalTarget id={id} projectId={projectId} />
            <Workplans
              projectId={projectId}
              id={id}
              root={project.workspaceRoot}
              roomId={roomId}
              cwd={cwd}
              room={room}
              save={save}
              close={closeChannel}
              pending={pending || !!room.archived}
            />
          </div>
        )}
        {view === "settle" && (
          <div className="dc-pad dc-panel dc-scroll dc-main">
            <Settlement
              project={project}
              roomId={roomId}
              room={room}
              save={save}
              threads={threads}
              runs={runs}
              pending={pending || !!room.archived}
              configure={() => show("settings", true)}
              open={open}
            />
          </div>
        )}
        {!sheet && (!conversation || !selected) && sidebar}
        {sheet && sidebar && !nativeOpen && !detailsOpen && (
          <RightPanelSheet open animationDurationMs={0} onClose={() => showPane(null)}>
            <div className="dc-workspace dc-channel-sheet">{sidebar}</div>
          </RightPanelSheet>
        )}
      </div>
    </>
  );
}
