import { lazy, Suspense, useEffect, useState, type ComponentProps } from "react";
import { Dialog, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "../components/ui/dialog";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { AddressRequest } from "./agentAddress";
import Sidebar from "./Sidebar";
import "./panels.css";

const Agents = lazy(() => import("./AgentPanel"));
const Jobs = lazy(() => import("./AutomationPanel"));
const Team = lazy(() => import("./TeamPanel"));
const Settings = lazy(() => import("./Integrations"));
const Cleanup = lazy(() => import("./CleanupPanel"));
const History = lazy(() => import("./HistoryPanel"));

const titles = {
  agents: "Named agents", jobs: "Automation", team: "Channel room", plans: "Workplans",
  settings: "Integrations & cleanup", history: "Conversation history",
};
type Panel = keyof typeof titles;

export default function DiscodeShell(props: Pick<ComponentProps<typeof Sidebar>, "routeReveal">) {
  const [panel, setPanel] = useState<Panel | null>(null);
  const [address, setAddress] = useState<AddressRequest>();
  const [cleanup, setCleanup] = useState(false);
  const [jobs, setJobs] = useState<{ host: EnvironmentId | undefined; filter: string }>({ host: undefined, filter: "" });
  const openJobs = (host: EnvironmentId | undefined, filter = "") => {
    setJobs({ host, filter });
    setPanel("jobs");
  };
  useEffect(() => {
    const show = (event: Event) => {
      const next = event.type.slice("discode:".length) as Panel;
      setAddress(event instanceof CustomEvent && (next === "agents" || next === "team")
        ? event.detail : undefined);
      setCleanup(false);
      setPanel(next);
    };
    const keys = Object.keys(titles).map(key => "discode:" + key);
    for (const key of keys) window.addEventListener(key, show);
    return () => { for (const key of keys) window.removeEventListener(key, show); };
  }, []);
  const close = () => { setAddress(undefined); setPanel(null); setCleanup(false); };
  return (
    <>
      <Sidebar {...props} openJobs={openJobs} openAgents={() => setPanel("agents")} />
      {panel && (
        <Dialog open onOpenChange={(open) => { if (!open) close(); }}>
          <DialogPopup className={panel === "agents" ? "max-w-xl" : "max-w-4xl"}>
            <DialogHeader><DialogTitle>{titles[panel]}</DialogTitle></DialogHeader>
            <DialogPanel>
              <Suspense fallback={<span>Loading…</span>}>
                {panel === "agents" && <Agents close={close} request={address} />}
                {panel === "jobs" && <Jobs close={close} {...jobs} />}
                {(panel === "plans" || panel === "team") && <Team close={close} plans={panel === "plans"} request={address} />}
                {panel === "history" && <History close={close} />}
                {panel === "settings" && <div className="dc-panel">
                  <div className="dc-line">
                    <button className="dc-subtle" aria-pressed={!cleanup} onClick={() => setCleanup(false)}>Integrations</button>
                    <button className="dc-subtle" aria-pressed={cleanup} onClick={() => setCleanup(true)}>Worktree cleanup</button>
                  </div>
                  {cleanup ? <Cleanup close={close} /> : <Settings close={close} />}
                </div>}
              </Suspense>
            </DialogPanel>
          </DialogPopup>
        </Dialog>
      )}
    </>
  );
}
