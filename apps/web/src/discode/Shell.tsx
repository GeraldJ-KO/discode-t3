import { NamedModels, ThreadPanelSlot } from "../components/chat/ThreadExtras";
import { resolveActiveThreadRouteRef } from "../threadRoutes";
import { selectThreadRightPanelState, useRightPanelStore } from "../rightPanelStore";
import { agentConfigLabel } from "@t3tools/client-runtime/discode";
import { useAgents } from "./agentAddress";
import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { useLocalStorage } from "../hooks/useLocalStorage";
import { Button } from "../components/ui/button";
import {
  PullRequestListStatus,
  PullRequestRowAction,
} from "../components/pullRequest/PullRequestRowAction";
import { useReviewTargets } from "./projectHosts";
import { useConnectedEnvironmentIds } from "../state/environments";
import { ReviewBadge, ReviewSchedules } from "./ReviewStatus";
import { ReviewChannelSync } from "./ReviewChannelSync";
import type { EnvironmentPullRequestEntry } from "@t3tools/client-runtime/pull-request-list-merge";
import { useLocation } from "@tanstack/react-router";
import {
  Dialog,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";

import { useShownThreadRouteTarget } from "../hooks/useShownThreadRouteTarget";
import { useComposerDraftStore } from "../composerDraftStore";
import { useHandleNewThread } from "../hooks/useHandleNewThread";
import { useQuietThreadShell } from "../state/entities";
import { closeChannel, openChannel, useActiveChannel } from "./directory";
import Sidebar from "./Sidebar";
import "./panels.css";
import "./workspace.css";

const ReviewChat = lazy(() => import("./ReviewChat"));
const Agents = lazy(() => import("./AgentPanel"));
const Jobs = lazy(() => import("./AutomationPanel"));
const Actions = lazy(() => import("./GitHubActions"));
const Team = lazy(() => import("./TeamPanel"));
const Settings = lazy(() => import("./Integrations"));
const Cleanup = lazy(() => import("./CleanupPanel"));
const History = lazy(() => import("./HistoryPanel"));
const titles = {
  actions: "GitHub Actions",
  reviews: "GitHub reviews",
  agents: "Agents",
  jobs: "Automation",
  settings: "Integrations & cleanup",
  history: "Conversation history",
};
type Panel = keyof typeof titles;
const renderReviewSchedules = (scope: ComponentProps<typeof ReviewSchedules>) => (
  <ReviewSchedules {...scope} />
);
type Scope = {
  environmentId?: EnvironmentId;
  projectId?: ProjectId;
  roomId?: string;
  filter?: string;
  cleanup?: boolean;
};

export default function DiscodeShell(props: Pick<ComponentProps<typeof Sidebar>, "routeReveal">) {
  return (
    <Sidebar
      {...props}
      openJobs={(environmentId, filter, projectId) =>
        window.dispatchEvent(
          new CustomEvent("discode:jobs", { detail: { environmentId, filter, projectId } }),
        )
      }
      openAgents={(environmentId) =>
        window.dispatchEvent(new CustomEvent("discode:agents", { detail: { environmentId } }))
      }
    />
  );
}

// This stays mounted even while the drawer is closed. Let T3 remount its own
// route content when leaving a room, including through a shortcut or deep link.
export function DiscodeWorkspace({ children }: { children: ReactNode }) {
  const gt = useGT();
  const [review, setReview] = useState<EnvironmentPullRequestEntry | null>(null);
  const reviewTarget = useReviewTargets();
  const online = useConnectedEnvironmentIds();
  const reviewAction = (entry: EnvironmentPullRequestEntry) => {
    const owner = reviewTarget(entry);
    const connected = online.includes(owner.environmentId);
    return entry.host.toLowerCase() === "github.com" && entry.state === "open" ? (
      <div className="flex shrink-0 flex-col items-end gap-0.5 px-1">
        {connected ? (
          <ReviewBadge
            entry={{ ...entry, environmentId: owner.environmentId, projectId: owner.projectId }}
          />
        ) : (
          <span className="text-xs text-muted-foreground">
            {gt`PR review host`} · {gt`Offline`}
          </span>
        )}
        <Button
          size="xs"
          variant="outline"
          disabled={!!review || !connected}
          onClick={() => setReview(entry)}
        >
          {review === entry ? gt`Starting…` : gt`Review`}
        </Button>
      </div>
    ) : null;
  };
  const channel = useActiveChannel();
  const [agents] = useAgents();
  const [native] = useLocalStorage("discode:native-sidebar", false, Schema.Boolean);
  const pathname = useLocation({ select: (location) => location.pathname });
  const { shownTarget } = useShownThreadRouteTarget();
  const draftId = shownTarget?.kind === "draft" ? shownTarget.draftId : null;
  const draft = useComposerDraftStore((state) => (draftId ? state.getDraftSession(draftId) : null));
  const standaloneRef =
    !channel && !native ? (resolveActiveThreadRouteRef(shownTarget, draft) ?? draft) : null;
  const surface = useRightPanelStore((state) => {
    const panel = selectThreadRightPanelState(state.byThreadKey, standaloneRef);
    return panel.isOpen ? panel.activeSurfaceId : false;
  });
  const [details, setDetails] = useState<{ path: string; surface: typeof surface } | null>(null);
  if (details && (!standaloneRef || details.surface !== surface || details.path !== pathname))
    setDetails(null);
  const toggleDetails = () => setDetails(details ? null : { path: pathname, surface });
  const { defaultProjectRef } = useHandleNewThread();
  const thread = useQuietThreadShell(shownTarget?.kind === "server" ? shownTarget.threadRef : null);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [cleanup, setCleanup] = useState(false);
  const [scope, setScope] = useState<Scope>({});
  const close = () => {
    setPanel(null);
    setCleanup(false);
  };
  const route = useRef(pathname);
  useEffect(() => {
    if (route.current !== pathname && !channel?.roomId) closeChannel();
    route.current = pathname;
  }, [pathname, channel?.roomId]);
  useEffect(() => {
    const show = (event: Event) => {
      const next = event.type.slice("discode:".length);
      const detail = event instanceof CustomEvent ? event.detail : undefined;
      if (next === "team" || next === "chats") {
        close();
        const view = next === "chats" ? "chats" : "conversation";
        if (channel) openChannel(channel.ref, channel.roomId, view, channel.name);
        else if (thread)
          openChannel(
            { environmentId: thread.environmentId, projectId: thread.projectId },
            thread.group ? "group-" + thread.group.id : "chat-" + thread.id,
            view,
            thread.group?.name ?? thread.title,
            thread.id,
          );
        else if (draft)
          openChannel(
            { environmentId: draft.environmentId, projectId: draft.projectId },
            undefined,
            view,
          );
        else if (defaultProjectRef) openChannel(defaultProjectRef, undefined, view);
        else {
          setPanel("agents");
        }
        return;
      }
      setScope(
        next === "agents" ||
          next === "jobs" ||
          next === "settings" ||
          next === "reviews" ||
          next === "actions"
          ? (detail ?? {})
          : {},
      );
      setCleanup(next === "settings" && !!detail?.cleanup);
      setPanel(next as Panel);
    };
    const keys = [...Object.keys(titles), "team", "chats"].map((key) => "discode:" + key);
    for (const key of keys) window.addEventListener(key, show);
    return () => {
      for (const key of keys) window.removeEventListener(key, show);
    };
  }, [channel, thread, draft, defaultProjectRef]);
  const identity = JSON.stringify([scope.environmentId, scope.projectId, scope.roomId]);
  return (
    <>
      {!native && <ReviewChannelSync manual={review && reviewTarget(review)} />}
      <NamedModels
        value={agents.map((agent) => ({ ...agent, description: agentConfigLabel(agent) }))}
      >
        {channel ? (
          <Suspense fallback={<div>Opening channel…</div>}>
            <Team
              key={JSON.stringify([
                channel.ref.environmentId,
                channel.ref.projectId,
                channel.roomId,
                channel.roomId ? "" : channel.view,
                channel.roomId ? "" : channel.name,
              ])}
              target={channel}
            >
              {children}
            </Team>
          </Suspense>
        ) : (
          <ThreadPanelSlot
            value={standaloneRef ? { content: null, detailsOpen: !!details, toggleDetails } : null}
          >
            <PullRequestListStatus value={native ? null : renderReviewSchedules}>
              <PullRequestRowAction value={native ? null : reviewAction}>
                {children}
              </PullRequestRowAction>
            </PullRequestListStatus>
          </ThreadPanelSlot>
        )}
      </NamedModels>
      {review && (
        <Suspense fallback={null}>
          <ReviewChat entry={review} done={() => setReview(null)} />
        </Suspense>
      )}
      {panel && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) close();
          }}
        >
          <DialogPopup className={panel === "agents" ? "max-w-xl" : "max-w-4xl"}>
            <DialogHeader>
              <DialogTitle>{panel === "actions" ? gt`GitHub Actions` : titles[panel]}</DialogTitle>
            </DialogHeader>
            <DialogPanel>
              <Suspense fallback={<span>Loading…</span>}>
                {panel === "actions" && (
                  <Actions
                    key={identity}
                    environmentId={scope.environmentId}
                    projectId={scope.projectId}
                  />
                )}
                {panel === "agents" && (
                  <Agents
                    host={
                      scope.environmentId ??
                      channel?.ref.environmentId ??
                      thread?.environmentId ??
                      defaultProjectRef?.environmentId
                    }
                  />
                )}
                {panel === "jobs" && (
                  <Jobs
                    key={identity}
                    close={close}
                    {...scope}
                    host={scope.environmentId}
                    filter={scope.filter ?? ""}
                  />
                )}
                {panel === "history" && <History close={close} />}
                {panel === "reviews" && (
                  <div className="dc-panel">
                    <Settings key={identity} close={close} {...scope} reviews />
                  </div>
                )}
                {panel === "settings" && (
                  <div className="dc-panel">
                    <div className="dc-line">
                      <button
                        className="dc-subtle"
                        aria-pressed={!cleanup}
                        onClick={() => setCleanup(false)}
                      >
                        Integrations
                      </button>
                      <button
                        className="dc-subtle"
                        aria-pressed={cleanup}
                        onClick={() => setCleanup(true)}
                      >
                        Worktree cleanup
                      </button>
                    </div>
                    {cleanup ? (
                      <Cleanup key={identity} close={close} {...scope} />
                    ) : (
                      <Settings key={identity} close={close} {...scope} />
                    )}
                  </div>
                )}
              </Suspense>
            </DialogPanel>
          </DialogPopup>
        </Dialog>
      )}
    </>
  );
}
