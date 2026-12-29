import { lazy, Suspense, useEffect, useState, type ComponentProps } from "react";
import { Dialog, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "../components/ui/dialog";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { AddressRequest } from "./agentAddress";
import Sidebar from "./Sidebar";
import "./panels.css";

const Agents = lazy(() => import("./AgentPanel"));
const Jobs = lazy(() => import("./AutomationPanel"));

export default function DiscodeShell(props: Pick<ComponentProps<typeof Sidebar>, "routeReveal">) {
  const [panel, setPanel] = useState<"agents" | "jobs" | null>(null);
  const [address, setAddress] = useState<AddressRequest>();
  const [jobs, setJobs] = useState<{ host: EnvironmentId | undefined; filter: string }>({ host: undefined, filter: "" });
  const openJobs = (host: EnvironmentId | undefined, filter = "") => {
    setJobs({ host, filter });
    setPanel("jobs");
  };
  useEffect(() => {
    const agents = (event: Event) => {
      setAddress(event instanceof CustomEvent ? event.detail : undefined);
      setPanel("agents");
    };
    window.addEventListener("discode:agents", agents);
    return () => {
      window.removeEventListener("discode:agents", agents);
    };
  }, []);
  const close = () => { setAddress(undefined); setPanel(null); };
  return (
    <>
      <Sidebar {...props} openJobs={openJobs} openAgents={() => setPanel("agents")} />
      {panel && (
        <Dialog open onOpenChange={(open) => { if (!open) close(); }}>
          <DialogPopup className="max-w-xl">
            <DialogHeader>
              <DialogTitle>{panel === "agents" ? "Named agents" : "Automation"}</DialogTitle>
            </DialogHeader>
            <DialogPanel>
              <Suspense fallback={<span>Loading…</span>}>
                {panel === "agents" ? <Agents close={close} request={address} /> : <Jobs close={close} {...jobs} />}
              </Suspense>
            </DialogPanel>
          </DialogPopup>
        </Dialog>
      )}
    </>
  );
}
