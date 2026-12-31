import { useAtomValue } from "@effect/atom-react";
import {
  scopeProjectRef,
  scopedProjectKey,
  scopedThreadKey,
} from "@t3tools/client-runtime/environment";
import {
  pickableProjectGroups,
  selectProjectGroupingSettings,
} from "@t3tools/client-runtime/state/project-grouping";
import { threadGroupDestinations } from "@t3tools/client-runtime/state/thread-groups";
import { resolveListedAncestorThreadRef } from "@t3tools/client-runtime/state/threads";
import { AuthOrchestrationOperateScope, AuthSettingsWriteScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { ScopedProjectRef } from "@t3tools/contracts/environment";
import type { ThreadGroup } from "@t3tools/contracts/orchestrationV2";
import { useLocation, useNavigate, useSearch } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import {
  ArchiveIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  BotIcon,
  CalendarClockIcon,
  CheckIcon,
  ChevronDownIcon,
  FolderPlusIcon,
  GitPullRequestIcon,
  HashIcon,
  HistoryIcon,
  MessagesSquareIcon,
  PanelLeftIcon,
  PlugIcon,
  SearchIcon,
  SettingsIcon,
  SquarePenIcon,
  TicketIcon,
  WorkflowIcon,
  CirclePlayIcon,
  XIcon,
} from "lucide-react";
import { useRef, useState, type MouseEvent } from "react";

import { openCommandPalette } from "../commandPaletteBus";
import NativeSidebar from "../components/Sidebar";
import { readIssueListPreferences } from "../components/issue/issueListPreferences";
import { readPullRequestListPreferences } from "../components/pullRequest/pullRequestListPreferences";
import { SidebarFolderDrop } from "../components/sidebar/SidebarFolderDrop";
import { SidebarHostPressureWarning } from "../components/sidebar/SidebarHostPressureWarning";
import { SidebarProviderUpdatePill } from "../components/sidebar/SidebarProviderUpdatePill";
import { SidebarThreadUndoNotice } from "../components/sidebar/SidebarThreadUndoNotice";
import {
  SidebarUpdateArchitectureWarning,
  SidebarUpdatePill,
} from "../components/sidebar/SidebarUpdatePill";
import { isSidebarUtilityPage, useNavigateToMainApp } from "../components/sidebar/mainAppLocation";
import type { SidebarRouteReveal } from "../components/sidebar/routeReveal";
import { SidebarTrigger, useSidebarMobile } from "../components/ui/sidebar";
import { toastManager } from "../components/ui/toast";
import { useComposerDraftStore } from "../composerDraftStore";
import { isElectron } from "../env";
import { useProjectPin } from "../hooks/useProjectGroupUpdate";
import { useHandleNewThread } from "../hooks/useHandleNewThread";
import { useLocalStorage } from "../hooks/useLocalStorage";
import { useClientSettings, useUpdateEnvironmentSettings } from "../hooks/useSettings";
import { useShownThreadRouteTarget } from "../hooks/useShownThreadRouteTarget";
import { useSidebarProjectGroups } from "../hooks/useSidebarProjectGroups";
import { randomUUID } from "../lib/utils";
import { navigateHistory, useCanNavigateHistory } from "../navigationHistory";
import {
  getSidebarProjectSettingsKey,
  type SidebarProjectSnapshot,
} from "../sidebarProjectGrouping";
import {
  readEnvironmentThreadGroupsEnabled,
  useProjects,
  useQuietThreadShells,
} from "../state/entities";
import { useConnectedEnvironmentIds, useEnvironmentIdentities } from "../state/environments";
import { serverEnvironment } from "../state/server";
import { useEnvironmentsWithScope, useEnvironmentScope } from "../state/session";
import { resolveActiveThreadRouteRef } from "../threadRoutes";
import { useThreadSelectionStore } from "../threadSelectionStore";
import type { ProjectChannel } from "@t3tools/client-runtime/discode";
import { useAddProjectTargets } from "../hooks/useAddProjectTargets";
import { openAddProjectToMachine } from "../components/AddProjectToMachineDialog";
import { useAutomationHosts, useChatDefaults } from "./projectHosts";
import { MachinePreferences, ProjectSync, useSyncPolicies } from "./MachinePreferences";
import { ChannelList } from "./ChannelList";
import { ChannelSync, useProjectChannels } from "./channelSync";
import { chooseAction, type Channel } from "./channelActions";
import mark from "./mark.svg?url";
import { closeChannel, openChannel, useActiveChannel } from "./directory";
import { SidebarTools } from "./navigation/SidebarTools";
import { RoomList } from "./navigation/RoomList";
import { ProjectRail } from "./navigation/ProjectRail";
import { useReviewOverview } from "./reviewOverview";
import { folderPath } from "./navigation/folders";
import "./sidebar.css";
import "./navigation/chat.css";

type Props = {
  routeReveal: SidebarRouteReveal;
  openJobs: (host: EnvironmentId | undefined, filter?: string, projectId?: ProjectId) => void;
  openAgents: (id: EnvironmentId | undefined) => void;
};

export default function Sidebar(props: Props) {
  const gt = useGT();
  const [native, setNative] = useLocalStorage("discode:native-sidebar", false, Schema.Boolean);
  const switchLayout = () => {
    closeChannel();
    useThreadSelectionStore.getState().clearSelection();
    setNative(!native);
  };
  if (!native) return <DiscodeSidebar {...props} switchLayout={switchLayout} />;
  return (
    <>
      <NativeSidebar routeReveal={props.routeReveal} />
      <button className="dc-restore" type="button" onClick={switchLayout}>
        <HashIcon size={15} /> {gt`Use Discode sidebar`}
      </button>
    </>
  );
}

function HistoryControls() {
  const gt = useGT();
  const back = useCanNavigateHistory("back");
  const forward = useCanNavigateHistory("forward");
  return (
    <>
      <button
        type="button"
        className="dc-icon"
        disabled={!back}
        aria-label={gt`Back`}
        onClick={() => {
          closeChannel();
          navigateHistory("back");
        }}
      >
        <ArrowLeftIcon />
      </button>
      <button
        type="button"
        className="dc-icon"
        disabled={!forward}
        aria-label={gt`Forward`}
        onClick={() => {
          closeChannel();
          navigateHistory("forward");
        }}
      >
        <ArrowRightIcon />
      </button>
    </>
  );
}

function NewFolder(props: {
  target: ScopedProjectRef;
  host: string;
  threads: readonly Channel[];
  start: (group: ThreadGroup) => void;
  cancel: () => void;
}) {
  const { target, host, threads, start, cancel } = props;
  const gt = useGT();
  const [text, setText] = useState("");
  const name = folderPath(text);
  const enabled = useAtomValue(serverEnvironment.threadGroupsEnabledAtom(target.environmentId));
  const canEnable = useEnvironmentScope(target.environmentId, AuthSettingsWriteScope);
  const update = useUpdateEnvironmentSettings(target.environmentId);
  const [saving, setSaving] = useState(false);
  const existing =
    name &&
    threads.find(
      (thread) =>
        thread.environmentId === target.environmentId &&
        thread.projectId === target.projectId &&
        !thread.archivedAt &&
        thread.group?.name.toLowerCase() === name.toLowerCase(),
    )?.group;
  return (
    <form
      className="dc-create"
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        cancel();
      }}
      onSubmit={(event) => {
        event.preventDefault();
        if (!enabled) {
          if (!canEnable || saving) return;
          setSaving(true);
          update(
            { threadGroupsEnabled: true },
            {
              onFailed: () => setSaving(false),
              onSaved: () => setSaving(false),
            },
          );
        } else if (name) {
          start(existing || { id: randomUUID(), name });
          cancel();
        }
      }}
    >
      {enabled ? (
        <>
          <div>
            <input
              autoFocus
              aria-label={gt`Folder name`}
              placeholder={gt`Folder name`}
              maxLength={80}
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
            <button
              type="submit"
              className="dc-icon"
              aria-label={gt`Start chat in folder`}
              disabled={!name}
            >
              <CheckIcon />
            </button>
          </div>
          <p>
            {existing
              ? gt`Start a chat in this folder.`
              : gt`Send the first message to save this folder.`}
          </p>
        </>
      ) : (
        <>
          <p>
            {canEnable
              ? gt`Folders use the Thread groups setting on ${{ host }}.`
              : gt`Ask an administrator to enable Thread groups on ${{ host }}.`}
          </p>
          {canEnable && <button type="submit" disabled={saving}>{gt`Enable thread groups`}</button>}
        </>
      )}
      <button type="button" onClick={cancel}>{gt`Cancel`}</button>
    </form>
  );
}

const decodeProjectScope = Schema.decodeUnknownOption(ScopedProjectRef);

function DiscodeSidebar({
  routeReveal,
  switchLayout,
  openJobs,
  openAgents,
}: Props & { switchLayout: () => void }) {
  const gt = useGT();
  const navigate = useNavigate();
  const backToApp = useNavigateToMainApp();
  const path = useLocation({ select: (location) => location.pathname });
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const closeDrawer = () => {
    if (isMobile) setOpenMobile(false);
  };
  const leaveChannel = () => {
    closeChannel();
    closeDrawer();
  };
  const activeChannel = useActiveChannel();
  const routeSearch = useSearch({ strict: false });
  const prScope =
    !activeChannel && path === "/pull-requests" ? decodeProjectScope(routeSearch) : undefined;
  const prProject = prScope?._tag === "Some" ? prScope.value : null;
  const projects = useProjects();
  const groups = pickableProjectGroups(useSidebarProjectGroups());
  const grouping = useClientSettings(selectProjectGroupingSettings);
  const hosts = useEnvironmentIdentities();
  const online = useConnectedEnvironmentIds();
  const writable = useEnvironmentsWithScope(hosts, AuthOrchestrationOperateScope);
  const hostLabels = new Map(hosts.map((host) => [host.environmentId, host.label] as const));
  const groupByProject = new Map<string, SidebarProjectSnapshot>();
  const { canPinProjectGroup, setProjectGroupPinned } = useProjectPin();
  const labels = new Map<string, string>();
  for (const group of groups) {
    for (const member of group.memberProjectRefs) {
      const key = scopedProjectKey(member);
      groupByProject.set(key, group);
      labels.set(
        key,
        [group.displayName, hostLabels.get(member.environmentId)].filter(Boolean).join(" · "),
      );
    }
  }

  const threads = useQuietThreadShells();
  const { defaultProjectRef, handleNewThread } = useHandleNewThread();
  const { shownTarget } = useShownThreadRouteTarget();
  const draftId = shownTarget?.kind === "draft" ? shownTarget.draftId : null;
  const draft = useComposerDraftStore((s) => (draftId ? s.getDraftSession(draftId) : null));
  const redirect = useComposerDraftStore((s) =>
    draftId ? s.getPromotedDraftRedirect(draftId) : null,
  );
  const ref = resolveActiveThreadRouteRef(shownTarget, draft, redirect);
  const threadRef = ref ? resolveListedAncestorThreadRef(ref, threads) : null;
  const current =
    threadRef &&
    threads.find((t) => t.environmentId === threadRef.environmentId && t.id === threadRef.threadId);
  const focused = current ?? draft;
  const preferred =
    activeChannel?.ref ??
    prProject ??
    (focused ? scopeProjectRef(focused.environmentId, focused.projectId) : defaultProjectRef);
  const routeGroup = preferred ? groupByProject.get(scopedProjectKey(preferred)) : undefined;
  const routeKey = activeChannel
    ? "channel:" + scopedProjectKey(activeChannel.ref)
    : path === "/pull-requests"
      ? "pr:" + (prProject ? scopedProjectKey(prProject) : "all")
      : threadRef
        ? scopedThreadKey(threadRef)
        : draftId;

  // All projects and unavailable checkouts can be selected without a channel target.
  const [choice, setChoice] = useState<{
    routeKey: string | null;
    projectKey: string | null;
  } | null>(null);
  if (choice && choice.routeKey !== routeKey && routeKey && (activeChannel || choice.projectKey)) {
    setChoice(null);
  }
  const project = choice
    ? (groups.find((group) => group.projectKey === choice.projectKey) ?? null)
    : !activeChannel && path === "/pull-requests" && !prProject
      ? null
      : (routeGroup ?? null);
  const [creating, setCreating] = useState(false);
  const chatsSection = useRef<HTMLElement>(null);
  const available = (target: ScopedProjectRef) =>
    online.includes(target.environmentId) && writable.has(target.environmentId);
  const openPullRequests = (scope: ScopedProjectRef | null) => {
    const { involvement, state, sort } = readPullRequestListPreferences();
    setChoice(null);
    leaveChannel();
    void navigate({ to: "/pull-requests", search: { involvement, state, sort, ...scope } });
  };
  const defaults = useChatDefaults();
  const [preferences, setPreferences] = useState<SidebarProjectSnapshot | null>(null);
  const [policies] = useSyncPolicies();
  const select = (group: SidebarProjectSnapshot | null, explicit?: ScopedProjectRef) => {
    setCreating(false);
    let destination: ScopedProjectRef | null = null;
    if (group) {
      if (!explicit && group.projectKey === project?.projectKey && activeChannel?.roomId) return;
      const candidates = group.memberProjects
        .filter((member) => !member.archivedAt)
        .map((member) => scopeProjectRef(member.environmentId, member.id));
      destination =
        explicit ??
        defaults.choose(group.projectKey, candidates, available) ??
        candidates[0] ??
        null;
      if (
        destination &&
        (available(destination) || !online.includes(destination.environmentId)) &&
        groupByProject.has(scopedProjectKey(destination))
      ) {
        setChoice(null);
        openChannel(destination, undefined, "recent");
        return;
      }
    }
    if (!activeChannel && path === "/pull-requests" && (!group || destination))
      return openPullRequests(destination);
    if (activeChannel) closeChannel();
    setChoice({
      routeKey: activeChannel ? (threadRef ? scopedThreadKey(threadRef) : draftId) : routeKey,
      projectKey: group?.projectKey ?? null,
    });
  };
  const members = project?.memberProjects.filter((member) => !member.archivedAt) ?? [];
  const refs = members.map((member) => scopeProjectRef(member.environmentId, member.id));
  const target = project ? defaults.choose(project.projectKey, refs, available) : null;
  const checkout = target ?? refs[0] ?? null;
  const automation = useAutomationHosts(project?.projectKey ?? "", refs);
  const reviewHost = automation.github ?? checkout;
  const wrikeHost = automation.wrike ?? checkout;
  const pullHost =
    reviewHost && online.includes(reviewHost.environmentId)
      ? reviewHost
      : (refs.find((ref) => online.includes(ref.environmentId)) ?? null);
  const readyReviews = useReviewOverview(pullHost);
  const readyCount = new Set(
    project
      ? refs.flatMap((ref) => readyReviews.get(scopedProjectKey(ref)) ?? [])
      : [...readyReviews.values()].flat(),
  ).size;
  const merged = useProjectChannels(refs);
  const activeRoom = merged.find((room) =>
    room.sources.some(
      (source) =>
        activeChannel &&
        source.roomId === activeChannel.roomId &&
        scopedProjectKey(source.ref) === scopedProjectKey(activeChannel.ref),
    ),
  );
  const source = members.find((m) => m.repositoryIdentity?.locator.remoteUrl) ?? members[0] ?? null;
  const cloneTargets = useAddProjectTargets(source, refs).filter(
    (host) => policies[host.environmentId] !== "manual",
  );
  const addProject = () => {
    leaveChannel();
    openCommandPalette({ open: "add-project" });
  };
  const startIn = (destination: ScopedProjectRef, group?: ThreadGroup) => {
    leaveChannel();
    const options = { environmentSelection: "manual", ...(group ? { group } : {}) } as const;
    void handleNewThread(destination, options)
      .then((created) => {
        // Older desktops understand manual selection in the draft store but ignore it
        // in the new-thread options. Never change another project's existing draft.
        if (!created) return;
        const store = useComposerDraftStore.getState();
        const session = store.getDraftSession(created.draftId);
        if (
          session?.environmentId === destination.environmentId &&
          session.projectId === destination.projectId &&
          session.environmentSelection !== "manual"
        ) {
          store.setDraftThreadContext(created.draftId, { environmentSelection: "manual" });
        }
      })
      .catch(() =>
        toastManager.add({
          type: "error",
          title: gt`Could not open the draft. Check its environment.`,
        }),
      );
  };
  const startChat = (destination: ScopedProjectRef, room?: ProjectChannel) => {
    if (!room) return startIn(destination);
    const local = room.sources.find(
      (s) => scopedProjectKey(s.ref) === scopedProjectKey(destination),
    );
    closeDrawer();
    openChannel(destination, local?.roomId ?? room.id, "new", room.name);
  };
  const newChat = () => {
    if (target) return startChat(target, activeRoom);
    leaveChannel();
    openCommandPalette({ open: groups.length === 0 ? "add-project" : "new-thread-in" });
  };
  const chooseChat = async (event: MouseEvent | null, room?: ProjectChannel) => {
    if (target && refs.length === 1 && !cloneTargets.length) return startChat(target, room);
    const action = await chooseAction(event, [
      ...members.map((m, index) => ({
        id: String(index),
        label: gt`New chat on ${{ host: m.environmentLabel ?? m.environmentId }}`,
        detail: m.workspaceRoot,
        disabled: !available(refs[index]!),
      })),
      ...cloneTargets.map((host) => ({
        id: "clone:" + host.environmentId,
        label: gt`Add project to ${{ host: host.label }}`,
      })),
    ]);
    if (!action) return;
    const selected = refs[Number(action)];
    if (selected) return startChat(selected, room);
    const host = cloneTargets.find((h) => "clone:" + h.environmentId === action);
    if (host && source)
      openAddProjectToMachine({
        projectRef: scopeProjectRef(source.environmentId, source.id),
        targetEnvironmentId: host.environmentId,
        onReady: (ref) => startChat(ref, room),
      });
  };
  const startInFolder = async (
    event: MouseEvent | null,
    group: ThreadGroup,
    members: readonly Channel[],
  ) => {
    const destinations = threadGroupDestinations({
      members,
      projectLabel: (ref) =>
        available(ref) && readEnvironmentThreadGroupsEnabled(ref.environmentId)
          ? (groupByProject.get(scopedProjectKey(ref))?.displayName ?? null)
          : null,
      environmentLabel: (id) => hostLabels.get(id) ?? id,
    });
    if (destinations.length === 0) {
      toastManager.add({
        type: "warning",
        title: gt`Connect to a machine with Thread groups enabled.`,
      });
      return;
    }
    const result =
      destinations.length === 1
        ? "0"
        : await chooseAction(
            event,
            destinations.map((dest, i) => ({
              id: String(i),
              label: [dest.projectLabel, dest.environmentLabel].filter(Boolean).join(" · "),
            })),
          );
    if (result === null) return;
    const selected = destinations[Number(result)];
    if (selected) startIn(selected.projectRef, group);
  };
  const projectMenu = async (event: MouseEvent, group: SidebarProjectSnapshot) => {
    const members = group.memberProjects.filter((member) => !member.archivedAt);
    const action = await chooseAction(event, [
      ...members.map((member, index) => ({
        id: String(index),
        label: gt`New chat on ${{ host: member.environmentLabel ?? member.environmentId }}`,
        detail: member.workspaceRoot,
        disabled: !available(scopeProjectRef(member.environmentId, member.id)),
      })),
      ...(canPinProjectGroup(group)
        ? [
            {
              id: "pin",
              label: group.pinned ? gt`Unpin project` : gt`Pin project`,
              separatorBefore: true,
            },
          ]
        : []),
      { id: "machines", label: gt`Chat defaults and project sync`, separatorBefore: true },
      { id: "settings", label: gt`Project settings`, separatorBefore: !canPinProjectGroup(group) },
      { id: "add", label: gt`Add project` },
    ]);
    if (!action) return;
    if (action === "machines") return setPreferences(group);
    if (action === "add") return addProject();
    if (action === "pin") return setProjectGroupPinned(group, !group.pinned);
    if (action === "settings") {
      leaveChannel();
      void navigate({
        to: "/projects/$projectKey",
        params: {
          projectKey: getSidebarProjectSettingsKey(
            group,
            grouping,
            projects,
            group.projectKey === project?.projectKey ? (checkout ?? undefined) : undefined,
          ),
        },
      });
      return;
    }
    const member = members[Number(action)];
    if (member) startIn(scopeProjectRef(member.environmentId, member.id));
  };
  const selectedTitle = project?.displayName ?? gt`All projects`;
  const hostSummary =
    project &&
    (project.groupedProjectCount > 1
      ? gt`Checkouts · ${{ count: project.groupedProjectCount }}`
      : (hostLabels.get(project.environmentId) ?? project.environmentId));
  const targetHost = target ? (hostLabels.get(target.environmentId) ?? target.environmentId) : null;
  const search = () => {
    leaveChannel();
    openCommandPalette({ query: "" });
  };
  return (
    <SidebarFolderDrop>
      <ProjectSync groups={groups} policies={policies} />
      {preferences && <MachinePreferences group={preferences} close={() => setPreferences(null)} />}
      <ChannelSync groups={groups} projects={projects} available={available} />
      <div className="dc-sidebar">
        <div className={isElectron ? "dc-title drag-region" : "dc-title"}>
          {isMobile && <SidebarTrigger aria-label={gt`Close sidebar`} />}
          <button
            className="dc-brand"
            type="button"
            onClick={() => {
              leaveChannel();
              if (isSidebarUtilityPage(path)) void backToApp();
              else void navigate({ to: "/" });
            }}
          >
            <img src={mark} alt="" width={20} height={20} /> Discode
          </button>
          {isElectron && <HistoryControls />}
        </div>
        <div className="dc-body">
          <ProjectRail
            readyReviews={readyReviews}
            groups={groups}
            selected={project}
            select={select}
            menu={projectMenu}
            add={addProject}
            threads={threads}
            online={online}
          />
          <div className="dc-main">
            <div className="dc-heading">
              {project ? (
                <button
                  type="button"
                  title={selectedTitle}
                  onClick={(event) => void projectMenu(event, project)}
                >
                  <span dir="auto">
                    {selectedTitle}
                    <small>{hostSummary}</small>
                  </span>
                  <ChevronDownIcon size={14} />
                </button>
              ) : (
                <span>{selectedTitle}</span>
              )}
              <button
                type="button"
                className="dc-icon"
                title={gt`Search threads`}
                aria-label={gt`Search threads`}
                onClick={search}
              >
                <SearchIcon />
              </button>
            </div>
            <div className="dc-actions">
              <button
                type="button"
                className="dc-start"
                disabled={!!project && !target}
                onClick={newChat}
              >
                <SquarePenIcon size={15} />
                {project && !target ? gt`Unavailable` : gt`New chat`}
              </button>
              {!!project && (members.length > 1 || cloneTargets.length > 0) && (
                <button
                  type="button"
                  className="dc-icon dc-host-picker"
                  aria-label={gt`Choose chat host`}
                  title={
                    targetHost ? gt`New chat on ${{ host: targetHost }}` : gt`Choose chat host`
                  }
                  onClick={(event) => void chooseChat(event, activeRoom)}
                >
                  <ChevronDownIcon size={15} />
                </button>
              )}
              <button
                type="button"
                className="dc-icon"
                aria-label={gt`New folder`}
                title={
                  targetHost
                    ? gt`New folder on ${{ host: targetHost }}`
                    : gt`Choose an available project`
                }
                disabled={!target}
                aria-expanded={creating}
                onClick={() => setCreating(!creating)}
              >
                {creating ? <XIcon /> : <FolderPlusIcon />}
              </button>
            </div>
            <div className="dc-scroll" key={project?.projectKey ?? "all"}>
              {creating && target && (
                <NewFolder
                  key={scopedProjectKey(target)}
                  target={target}
                  host={targetHost ?? target.environmentId}
                  threads={threads}
                  cancel={() => setCreating(false)}
                  start={(group) => startIn(target, group)}
                />
              )}
              <SidebarTools
                readyCount={readyCount}
                general={[
                  {
                    id: "agents",
                    label: gt`Agents`,
                    icon: BotIcon,
                    onClick: () => openAgents(target?.environmentId),
                  },
                  {
                    id: "jobs",
                    label: gt`Jobs`,
                    icon: CalendarClockIcon,
                    disabled: !!project && !target,
                    onClick: () => openJobs(target?.environmentId, undefined, target?.projectId),
                  },
                  {
                    id: "chats",
                    label: gt`Chats`,
                    icon: MessagesSquareIcon,
                    onClick: () => {
                      chatsSection.current?.scrollIntoView({ block: "start" });
                      chatsSection.current?.focus({ preventScroll: true });
                    },
                  },
                  {
                    id: "history",
                    label: gt`History`,
                    icon: HistoryIcon,
                    onClick: () => window.dispatchEvent(new Event("discode:history")),
                  },
                  {
                    id: "integrations",
                    label: gt`Integrations & cleanup`,
                    icon: PlugIcon,
                    disabled: !!project && !target,
                    onClick: () =>
                      window.dispatchEvent(new CustomEvent("discode:settings", { detail: target })),
                  },
                ]}
                developer={[
                  {
                    id: "pullRequests",
                    label: gt`Pull requests`,
                    icon: GitPullRequestIcon,
                    checkout: pullHost,
                    current: !activeChannel && path === "/pull-requests",
                    disabled: !!project && !pullHost,
                    onClick: () => openPullRequests(pullHost),
                  },
                  {
                    id: "githubActions",
                    label: gt`GitHub Actions`,
                    icon: CirclePlayIcon,
                    disabled: !!project && !pullHost,
                    onClick: () =>
                      window.dispatchEvent(
                        new CustomEvent("discode:actions", { detail: pullHost }),
                      ),
                  },
                  {
                    id: "issues",
                    label: gt`Issues`,
                    icon: TicketIcon,
                    current: !activeChannel && path === "/issues",
                    onClick: () => {
                      leaveChannel();
                      void navigate({ to: "/issues", search: readIssueListPreferences() });
                    },
                  },
                  {
                    id: "reviews",
                    label: gt`Reviews`,
                    icon: CheckIcon,
                    disabled: !!project && !reviewHost,
                    onClick: () =>
                      window.dispatchEvent(
                        new CustomEvent("discode:reviews", { detail: reviewHost }),
                      ),
                  },
                  {
                    id: "wrike",
                    label: gt`Wrike`,
                    icon: TicketIcon,
                    disabled: !!project && !target,
                    onClick: () =>
                      openJobs(wrikeHost?.environmentId, "wrike", wrikeHost?.projectId),
                  },
                  {
                    id: "workflows",
                    label: gt`Workflows`,
                    icon: WorkflowIcon,
                    current: !activeChannel && path === "/workflows",
                    onClick: () => {
                      leaveChannel();
                      void navigate({ to: "/workflows", search: {} });
                    },
                  },
                  {
                    id: "archive",
                    label: gt`Archive`,
                    icon: ArchiveIcon,
                    onClick: () => {
                      leaveChannel();
                      void navigate({ to: "/settings/archived" });
                    },
                  },
                ]}
              />
              {checkout && project ? (
                <RoomList
                  project={checkout}
                  members={refs}
                  channels={merged}
                  available={available}
                  newChat={(event, room) => void chooseChat(event, room)}
                  activeChannel={activeChannel}
                  closeDrawer={closeDrawer}
                  serverKey={project.projectKey}
                />
              ) : (
                <p className="dc-hint">
                  {project
                    ? gt`Connect to this checkout with write access to open its channels.`
                    : gt`Choose a project on the left to open its channels.`}
                </p>
              )}
              <section ref={chatsSection} tabIndex={-1} aria-label={gt`Chats`}>
                <ChannelList
                  project={project}
                  startChat={target ? () => startIn(target) : null}
                  threads={threads}
                  threadRef={threadRef}
                  routeRef={ref}
                  checkout={null}
                  inRoom={!!activeChannel}
                  draftId={ref ? null : draftId}
                  routeReveal={routeReveal}
                  projectLabels={labels}
                  startInFolder={startInFolder}
                  closeDrawer={leaveChannel}
                  hideDrawer={closeDrawer}
                />
              </section>
            </div>
          </div>
        </div>
        <div className="dc-notices">
          <SidebarProviderUpdatePill />
          <SidebarUpdateArchitectureWarning />
          <ul>
            <SidebarThreadUndoNotice />
            <SidebarHostPressureWarning />
            <SidebarUpdatePill />
          </ul>
        </div>
        <div className="dc-bottom">
          <button type="button" className="dc-tool" onClick={switchLayout}>
            <PanelLeftIcon />
            {gt`Native sidebar`}
          </button>
          <button
            type="button"
            className="dc-tool"
            title={gt`Settings`}
            onClick={() => {
              leaveChannel();
              void navigate({ to: "/settings" });
            }}
          >
            <SettingsIcon />
            {gt`Settings`}
          </button>
        </div>
      </div>
    </SidebarFolderDrop>
  );
}
