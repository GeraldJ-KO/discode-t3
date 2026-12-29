import { lazy, Suspense, useEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { useLocation } from "@tanstack/react-router";
import { Dialog, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "../components/ui/dialog";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { AddressRequest } from "./agentAddress";
import { useShownThreadRouteTarget } from "../hooks/useShownThreadRouteTarget";
import { useComposerDraftStore } from "../composerDraftStore";
import { useHandleNewThread } from "../hooks/useHandleNewThread";
import { useQuietThreadShell } from "../state/entities";
import { closeChannel, openChannel, useActiveChannel } from "./directory";
import Sidebar from "./Sidebar";
import "./panels.css";
import "./workspace.css";

const Agents = lazy(() => import("./AgentPanel"));
const Jobs = lazy(() => import("./AutomationPanel"));
const Team = lazy(() => import("./TeamPanel"));
const Settings = lazy(() => import("./Integrations"));
const Cleanup = lazy(() => import("./CleanupPanel"));
const History = lazy(() => import("./HistoryPanel"));
const titles = {
  agents: "Named agents", jobs: "Automation",
  settings: "Integrations & cleanup", history: "Conversation history",
};
type Panel = keyof typeof titles;
type Scope = { environmentId?: EnvironmentId; projectId?: ProjectId; roomId?: string; filter?: string; cleanup?: boolean };

export default function DiscodeShell(props: Pick<ComponentProps<typeof Sidebar>, "routeReveal">) {
  return <Sidebar {...props} openJobs={(environmentId, filter, projectId) =>
    window.dispatchEvent(new CustomEvent("discode:jobs", { detail: { environmentId, filter, projectId } }))}
    openAgents={() => window.dispatchEvent(new Event("discode:agents"))} />;
}

// This stays mounted even while the drawer is closed. Let T3 remount its own
// route content when leaving a room, including through a shortcut or deep link.
export function DiscodeWorkspace({ children }: { children: ReactNode }) {
  const channel = useActiveChannel();
  const pathname = useLocation({ select: location => location.pathname });
  const { shownTarget } = useShownThreadRouteTarget();
  const draftId = shownTarget?.kind === "draft" ? shownTarget.draftId : null;
  const draft = useComposerDraftStore(state => draftId ? state.getDraftSession(draftId) : null);
  const { defaultProjectRef } = useHandleNewThread();
  const thread = useQuietThreadShell(shownTarget?.kind === "server" ? shownTarget.threadRef : null);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [address, setAddress] = useState<AddressRequest>();
  const [cleanup, setCleanup] = useState(false);
  const [scope, setScope] = useState<Scope>({});
  const close = () => { setAddress(undefined); setPanel(null); setCleanup(false); };
  const route = useRef(pathname);
  useEffect(() => {
    if (route.current !== pathname) closeChannel();
    route.current = pathname;
  }, [pathname]);
  useEffect(() => {
    const show = (event: Event) => {
      const next = event.type.slice("discode:".length);
      const detail = event instanceof CustomEvent ? event.detail : undefined;
      if (next === "team" || next === "plans") {
        close();
        const view = next === "plans" ? "plans" : "conversation";
        if (channel) openChannel(channel.ref, channel.roomId, view, channel.name, detail);
        else if (thread) openChannel({ environmentId: thread.environmentId, projectId: thread.projectId },
          thread.group ? "group-" + thread.group.id : "chat-" + thread.id, view,
          thread.group?.name ?? thread.title, detail);
        else if (draft) openChannel({ environmentId: draft.environmentId, projectId: draft.projectId },
          undefined, view, undefined, detail);
        else if (defaultProjectRef) openChannel(defaultProjectRef, undefined, view, undefined, detail);
        else { setAddress(detail); setPanel("agents"); }
        return;
      }
      setAddress(next === "agents" ? detail : undefined);
      setScope(next === "jobs" || next === "settings" ? detail ?? {} : {});
      setCleanup(next === "settings" && !!detail?.cleanup);
      setPanel(next as Panel);
    };
    const keys = [...Object.keys(titles), "team", "plans"].map(key => "discode:" + key);
    for (const key of keys) window.addEventListener(key, show);
    return () => { for (const key of keys) window.removeEventListener(key, show); };
  }, [channel, thread, draft, defaultProjectRef]);
  const identity = JSON.stringify([scope.environmentId, scope.projectId, scope.roomId]);
  return <>
    {channel ? <Suspense fallback={<div>Opening channel…</div>}>
      <Team key={JSON.stringify([channel.ref.environmentId, channel.ref.projectId, channel.roomId, channel.roomId ? "" : channel.view, channel.roomId ? "" : channel.name])} target={channel} />
    </Suspense> : children}
    {panel && <Dialog open onOpenChange={open => { if (!open) close(); }}>
      <DialogPopup className={panel === "agents" ? "max-w-xl" : "max-w-4xl"}>
        <DialogHeader><DialogTitle>{titles[panel]}</DialogTitle></DialogHeader>
        <DialogPanel>
          <Suspense fallback={<span>Loading…</span>}>
            {panel === "agents" && <Agents close={close} request={address} />}
            {panel === "jobs" && <Jobs key={identity} close={close} {...scope} host={scope.environmentId} filter={scope.filter ?? ""}/>}
            {panel === "history" && <History close={close} />}
            {panel === "settings" && <div className="dc-panel">
              <div className="dc-line">
                <button className="dc-subtle" aria-pressed={!cleanup} onClick={() => setCleanup(false)}>Integrations</button>
                <button className="dc-subtle" aria-pressed={cleanup} onClick={() => setCleanup(true)}>Worktree cleanup</button>
              </div>
              {cleanup ? <Cleanup key={identity} close={close} {...scope}/> : <Settings key={identity} close={close} {...scope}/>}
            </div>}
          </Suspense>
        </DialogPanel>
      </DialogPopup>
    </Dialog>}
  </>;
}
