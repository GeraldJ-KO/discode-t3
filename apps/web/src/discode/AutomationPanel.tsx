import { randomUUID } from "../lib/utils";
import RestoreFolders from "./RestoreFolders";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useWorkflowEnvironmentIds } from "../components/workflows/useWorkflowEnvironmentIds";
import { useSidebarMobile } from "../components/ui/sidebar";
import { useShownThreadRouteTarget } from "../hooks/useShownThreadRouteTarget";
import { writeTextToClipboard } from "../hooks/useCopyToClipboard";
import { useConnectedEnvironmentIds, useEnvironments } from "../state/environments";
import { useEnvironmentQuery } from "../state/query";
import { serverEnvironment } from "../state/server";

const starters = [
  { name: "discode-github-sync", label: "GitHub review" },
  { name: "discode-wrike-sync", label: "Wrike ticket" },
  { name: "discode-workplan", label: "Workplan" },
];

// Stock T3 exposes run inspection, approval and resume over the web session.
// Start is a host CLI operation. Keep it explicit and never put text into a running shell.
function ManualStart({ workflow, host }: { workflow: string; host: string }) {
  const [title, setTitle] = useState("");
  const [brief, setBrief] = useState("");
  const [command, setCommand] = useState("");
  const [copied, setCopied] = useState("");
  const plan = workflow === "discode-workplan";
  const github = workflow === "discode-github-sync";
  const valid = plan ? Boolean(title.trim() && brief.trim())
    : !title || (github ? /^[1-9]\d{0,9}$/.test(title) : /^[A-Za-z0-9_-]+$/.test(title));
  return (
    <form className="dc-box" onChange={() => { setCommand(""); setCopied(""); }}
      onSubmit={(e) => {
        e.preventDefault();
        if (!valid) return;
        const input = plan ? { title: title.trim(), brief: brief.trim() }
          : !title ? {} : github ? { number: Number(title) } : { taskId: title };
        // Keep the JSON a single argument even with apostrophes, newlines and smart quotes.
        const json = JSON.stringify(input).replace(/['\u2018\u2019\u201a\u201b]/g,
          (quote) => "\\u" + quote.charCodeAt(0).toString(16).padStart(4, "0"));
        setCopied("");
        setCommand("t3 workflow start " + workflow + " --key discode-" + randomUUID() + " --input '" + json + "'");
      }}>
      <label>{plan ? "Plan title" : github ? "Pull request number" : "Wrike API task ID"}
        <input value={title} maxLength={128} onChange={(e) => setTitle(e.target.value)}
          placeholder={plan ? "What should change?" : "Leave empty to check all new items"} />
      </label>
      {plan && <textarea aria-label="Workplan brief" rows={3} value={brief} maxLength={4000}
        onChange={(e) => setBrief(e.target.value)} placeholder="Scope, constraints and completion criteria" />}
      <small>Uses the project configured on {host}. Run the command in Bash or PowerShell 7.3+ on that host. Leave secrets out of the command.</small>
      {!command ? <button className="dc-primary" disabled={!valid}>Prepare command</button> : (
        <>
          <textarea aria-label="Start command" readOnly rows={3} value={command} onFocus={(e) => e.target.select()} />
          <div className="dc-line">
            <button type="button" className="dc-primary" onClick={async () => {
              try {
                setCopied(await writeTextToClipboard(command) ? "Copied" : "Select and copy the command.");
              } catch { setCopied("Select and copy the command."); }
            }}>Copy command</button>
            <small role="status">{copied || "Reuse this key when retrying."}</small>
          </div>
        </>
      )}
    </form>
  );
}

function HostJobs({ id, label, close, initialFilter }: { id: EnvironmentId; label: string; close: () => void; initialFilter: string }) {
  const navigate = useNavigate();
  const live = useEnvironmentQuery(serverEnvironment.workflowsLive({ environmentId: id, input: {} }));
  const [selected, select] = useState("");
  const [filter, setFilter] = useState(initialFilter);
  const workflows = live.data?.workflows ?? [];
  const jobs = workflows.filter((job) => job.name.startsWith("discode-"));
  const available = starters.filter((item) => jobs.some((job) => job.name === item.name));
  const runs = (live.data?.runs ?? []).filter((run) => run.workflow.startsWith("discode-") &&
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
      {live.error && <p role="alert">{live.error} <button onClick={live.refresh}>Retry</button></p>}
      {live.data?.definition?.problem && <p role="alert">{live.data.definition.problem}</p>}
      {!live.data && !live.error && <p>Reading workflows…</p>}
      {live.data && jobs.length === 0 && <div className="dc-box">
        <strong>Install on {label}</strong>
        <p>Copy the files from <code>discode/workflows</code> into the workflow folder on this machine. Set the project in <code>discode/config.ts</code> and enable the sources you use. Each inbox should run on one host.</p>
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
          {available.some((s) => s.name === selected) && <ManualStart key={selected} workflow={selected} host={label} />}
          {jobs.filter((job) => job.triggers.length > 0).map((job) => (
            <small key={job.name}>{job.name} · {job.triggers.join(", ")}</small>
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
                  <small>{run.workflow} · {new Date(run.updatedAt).toLocaleString()}</small></span>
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
