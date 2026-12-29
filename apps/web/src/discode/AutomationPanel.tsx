import RestoreFolders from "./RestoreFolders";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useWorkflowEnvironmentIds } from "../components/workflows/useWorkflowEnvironmentIds";
import { useSidebarMobile } from "../components/ui/sidebar";
import { useShownThreadRouteTarget } from "../hooks/useShownThreadRouteTarget";
import JobStart, { starters } from "./JobStart";
import { useConnectedEnvironmentIds, useEnvironments } from "../state/environments";
import { useProjects, useQuietThreadShell } from "../state/entities";
import { projectSuffix } from "./workflowBundle";
import { useEnvironmentQuery } from "../state/query";
import { serverEnvironment } from "../state/server";

function HostJobs({ id, label, close, initialFilter }: { id: EnvironmentId; label: string; close: () => void; initialFilter: string }) {
  const navigate = useNavigate();
  const live = useEnvironmentQuery(serverEnvironment.workflowsLive({ environmentId: id, input: {} }));
  const [selected, select] = useState<(typeof starters)[number]["name"] | "">("");
  const [filter, setFilter] = useState(initialFilter);
  const workflows = live.data?.workflows ?? [];
  const { shownTarget } = useShownThreadRouteTarget();
  const active = useQuietThreadShell(shownTarget?.kind === "server" ? shownTarget.threadRef : null);
  const installs = useProjects().filter(p => p.environmentId === id &&
    workflows.some(w => w.name === "discode-workplan" + projectSuffix(p.id)));
  const [choice, choose] = useState("");
  const project = installs.find(p => p.id === (choice || active?.projectId)) ?? installs[0];
  const suffix = project ? projectSuffix(project.id) : "";
  const belongs = (name: string) => name.startsWith("discode-") && (suffix ? name.endsWith(suffix) : !name.includes("--"));
  const jobs = workflows.filter(job => belongs(job.name));
  const available = starters.filter((item) => jobs.some((job) => job.name === item.name + suffix));
  const runs = (live.data?.runs ?? []).filter((run) => belongs(run.workflow) &&
    run.status !== "skipped" && (!filter || run.workflow.startsWith("discode-" + filter)));
  const needsInput = new Set(live.data?.questions.map((item) => item.runId));
  const open = (page: { run?: string; view?: "queue"; definitions?: true }) => {
    close();
    void navigate({ to: "/workflows", search: { env: id, ...page } });
  };
  return (
    <>
      <div className="dc-line dc-wrap">
        <button className="dc-subtle" onClick={() => open({})}>All runs</button>
        <button className="dc-subtle" onClick={() => open({ view: "queue" })}>Needs you · {needsInput.size}</button>
        <button className="dc-subtle" onClick={() => open({ definitions: true })}>Definitions</button>
      </div>
      {project && <label>Automation project
        <select value={project.id} onChange={e => { choose(e.target.value); select(""); }}>
          {installs.map(p => <option key={p.id} value={p.id}>{p.title} · {p.workspaceRoot}</option>)}
        </select>
      </label>}
      {live.error && <p role="alert">{live.error} <button onClick={live.refresh}>Retry</button></p>}
      {live.data?.definition?.problem && <p role="alert">{live.data.definition.problem}</p>}
      {!live.data && !live.error && <p>Reading workflows…</p>}
      {live.data && jobs.length === 0 && <div className="dc-box">
        <strong>Install on {label}</strong>
        <p>Open Integrations and choose a repository on this machine. Each inbox should run on one host.</p>
      </div>}
      {jobs.length > 0 && (
        <>
          <div className="dc-line dc-wrap">
            <strong>Start manually</strong>
            {available.map((starter) => (
              <button key={starter.name} className="dc-subtle" aria-pressed={starter.name === selected}
                onClick={() => select(selected === starter.name ? "" : starter.name)}>{starter.label}</button>
            ))}
          </div>
          {selected && available.some((s) => s.name === selected) && <JobStart key={selected + suffix} suffix={suffix} workflow={selected} id={id} runs={live.data?.runs ?? []} inspect={run => open({ run })} />}
          {jobs.filter((job) => job.triggers.length > 0).map((job) => (
            <small key={job.name}>{job.name.split("--")[0]} · {job.triggers.join(", ")}</small>
          ))}
          <div className="dc-line dc-wrap">
            {["", "github", "wrike", "workplan"].map((kind, index) => (
              <button className="dc-subtle" key={kind} aria-pressed={filter === kind}
                onClick={() => setFilter(kind)}>{["Recent", "Reviews", "Tickets", "Workplans"][index]}</button>
            ))}
          </div>
          {!runs.length && <p>No matching recent runs.</p>}
          <div className="dc-list">
            {runs.slice(0, 40).map((run) => (
              <button key={run.runId} className="dc-row" onClick={() => open({ run: run.runId })}>
                <span className="dc-fill"><strong>{run.title || run.workflow}</strong>
                  <small>{run.workflow.split("--")[0]} · {new Date(run.updatedAt).toLocaleString()}</small></span>
                <span className="dc-status">{needsInput.has(run.runId) ? "Needs you" : run.status}</span>
              </button>
            ))}
          </div>
        </>
      )}
    </>
  );
}

export default function AutomationPanel({ close, host: initialHost, filter }: { close: () => void; host: EnvironmentId | undefined; filter: string }) {
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const { environments } = useEnvironments();
  const connected = useConnectedEnvironmentIds();
  const enabled = useWorkflowEnvironmentIds();
  const { shownTarget } = useShownThreadRouteTarget();
  const [selection, choose] = useState<EnvironmentId | undefined>(
    initialHost ?? (shownTarget?.kind === "server" ? shownTarget.threadRef.environmentId : undefined),
  );
  const id = selection ?? enabled[0] ?? connected[0];
  const host = environments.find((e) => e.environmentId === id);
  const leave = () => {
    if (isMobile) setOpenMobile(false);
    close();
  };
  return (
    <div className="dc-panel">
      <label>Execution environment
        <select value={id ?? ""} onChange={(event) => {
          const next = environments.find((item) => item.environmentId === event.target.value);
          if (next) choose(next.environmentId);
        }}>
          {!host && <option value={id ?? ""}>Select an environment</option>}
          {environments.map((env) =>
            <option key={env.environmentId} value={env.environmentId}>{env.label}{connected.includes(env.environmentId) ? "" : " (offline)"}</option>
          )}
        </select>
      </label>
      <div className="dc-line dc-wrap">
        <button className="dc-subtle" onClick={() => window.dispatchEvent(new Event("discode:settings"))}>Integrations</button>
        <button className="dc-subtle" onClick={() => { leave(); void navigate({ to: "/settings/scheduled-tasks",
          search: { machine: id, environmentId: id } }); }}>Schedules &amp; webhooks</button>
        <button className="dc-subtle" onClick={() => { leave(); void navigate({ to: "/settings/worktrees",
          search: { machine: id } }); }}>Worktree cleanup</button>
      </div>
      {!id || !host || !connected.includes(id) ? <p>Choose a connected host to inspect its jobs.</p>
        : !enabled.includes(id) ? (
          <div className="dc-box">
            <p>Enable Workflows in Labs on {host.label} to use reviews, tickets and workplans. Scheduled tasks work independently.</p>
            <button className="dc-primary" onClick={() => { leave(); void navigate({ to: "/settings/labs",
              search: { machine: id } }); }}>Open Labs</button>
          </div>
        ) : <HostJobs key={id} initialFilter={filter} id={id} label={host.label} close={leave} />}
      {id && host && connected.includes(id) && <RestoreFolders key={"restore-" + id} id={id} label={host.label} />}
    </div>
  );
}
