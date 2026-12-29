import { useEffect, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { threadRuntimeIsActive, type EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { WorkflowRun } from "@t3tools/contracts/workflow";
import { useWorkflowEnvironmentIds } from "../components/workflows/useWorkflowEnvironmentIds";
import { useThreadActions } from "../hooks/useThreadActions";
import { randomUUID } from "../lib/utils";
import { useQuietThreadShells } from "../state/entities";
import { useEnvironmentQuery } from "../state/query";
import { serverEnvironment } from "../state/server";
import { useAtomCommand } from "../state/use-atom-command";
import { buildThreadRouteParams } from "../threadRoutes";
import { useHostActions } from "./hostActions";
import type { PlanItem, RoomData } from "./roomState";
import { configFrom, projectSuffix, workflowFile } from "./workflowBundle";

interface BoardProps {
  id: EnvironmentId;
  projectId: ProjectId;
  root: string;
  room: RoomData;
  save: (next: RoomData) => Promise<boolean>;
  threads: readonly EnvironmentThreadShell[];
  close: () => void;
  pending: boolean;
}

const marker = (item: PlanItem) => "[dc-" + item.id + "-" + item.attempt + "]";
const key = (item: PlanItem) => "discode-" + item.id + "-" + item.attempt;
const ended = (run: WorkflowRun) => ["completed", "stopped", "skipped", "cancelled"].includes(run.status);

export default function Workplans(props: BoardProps) {
  const { id, room, root, threads, save, pending } = props;
  const enabled = useWorkflowEnvironmentIds().includes(id);
  const query = useEnvironmentQuery(enabled ? serverEnvironment.workflowsLive({ environmentId: id, input: {} }) : null);
  const definitions = useEnvironmentQuery(enabled ? serverEnvironment.workflowDefinition({ environmentId: id, input: {} }) : null);
  const suffix = projectSuffix(props.projectId);
  const source = definitions.data?.files.find(f => f.name === workflowFile(suffix))?.source;
  const config = source && configFrom(source);
  const ready = !!config && config.project === root && !definitions.data?.problem &&
    query.data?.workflows.some(job => job.name === "discode-workplan" + suffix && job.version >= 2);
  const runs = query.data?.runs;
  const linking = useRef("");
  // Record discovered run IDs while the board is open. After they scroll out
  // of the host's recent list the item can still open the exact workflow.
  useEffect(() => {
    if (pending || !runs) return;
    const items = room.items.map(item => {
      if (item.runId || item.stage !== "requested") return item;
      const found = runs.find(r => r.workflow === "discode-workplan" + suffix && r.title.startsWith(marker(item)));
      return found ? { ...item, runId: found.runId } : item;
    });
    const changes = items.filter((item, i) => item !== room.items[i]).map(item => item.runId).join("|");
    if (!changes || linking.current === changes) return;
    linking.current = changes;
    void save({ ...room, items });
  }, [pending, room, runs, save, suffix]);
  const [draft, edit] = useState<PlanItem>();
  const [filter, setFilter] = useState("open");
  const saveItem = (item: PlanItem) => save({ ...room, items: room.items.some(p => p.id === item.id)
    ? room.items.map(p => p.id === item.id ? item : p) : [item, ...room.items] });
  const agents = room.members.flatMap(m => {
    const source = threads.find(t => t.id === m.threadId);
    if (!source) return [];
    return [{ name: m.name, model: source.modelSelection.model, instanceId: source.modelSelection.instanceId }];
  });
  return <>
    <div className="dc-line dc-wrap">
      <button className="dc-primary" disabled={!!draft} onClick={() => edit({
        id: randomUUID(), title: "", brief: "", stage: "planned", attempt: 1, assignees: [],
      })}>New work item</button>
      {["open", "closed", "all"].map(f => <button key={f} className="dc-subtle" aria-pressed={filter === f}
        onClick={() => setFilter(f)}>{f}</button>)}
    </div>
    {!ready && <div className="dc-box">
      <p>Planning is available. To start work, install the current workflows for {root} on this machine.</p>
      <button className="dc-subtle" onClick={() => window.dispatchEvent(new Event("discode:settings"))}>Open integrations</button>
    </div>}
    {query.error && <p role="alert">{query.error}</p>}
    {draft && <form className="dc-box" onSubmit={async e => {
      e.preventDefault();
      if (await saveItem({ ...draft, title: draft.title.trim(), brief: draft.brief.trim() })) {
        edit(undefined); setFilter("open");
      }
    }}>
      <label>Work item<input required maxLength={120} value={draft.title} onChange={e => edit({ ...draft, title: e.target.value })}/></label>
      <label>Scope and acceptance criteria<textarea required maxLength={4000} rows={5} value={draft.brief}
        onChange={e => edit({ ...draft, brief: e.target.value })}/></label>
      <small>The first agent builds. The others review independently. Jobs use fresh threads with these models. Unassigned roles use the project default.</small>
      <div className="dc-line dc-wrap">
        {agents.map(agent => {
          const index = draft.assignees.findIndex(a => a.name === agent.name);
          return <button key={agent.name} type="button" aria-pressed={index >= 0} className="dc-subtle"
            onClick={() => edit({ ...draft, assignees: index >= 0 ? draft.assignees.filter(a => a.name !== agent.name)
              : [...draft.assignees, agent] })}>
            {index === 0 ? "Build · " : index > 0 ? "Review · " : ""}@{agent.name}</button>;
        })}
        <button type="button" className="dc-subtle" onClick={() => edit({ ...draft, assignees: [] })}>Clear roles</button>
      </div>
      {draft.assignees.map(a => <small key={a.name}>@{a.name} · {a.instanceId} / {a.model}</small>)}
      <div className="dc-line">
        <button className="dc-primary" disabled={pending || !draft.title.trim() || !draft.brief.trim() || draft.assignees.length > 6}>Save item</button>
        <button className="dc-subtle" type="button" onClick={() => edit(undefined)}>Discard edit</button>
      </div>
    </form>}
    {!room.items.length && <p>Plan separate changes for this channel. Each approved item gets its own Git worktree.</p>}
    {room.items.map(item => {
      const closed = item.stage === "done" || item.stage === "cancelled";
      if (filter !== "all" && closed !== (filter === "closed")) return null;
      const run = query.data?.runs.find(r => r.workflow === "discode-workplan" + suffix &&
        (!item.runId || r.runId === item.runId) && r.title.startsWith(marker(item)));
      return <Card suffix={suffix} key={item.id} item={item} id={id} ready={!!ready} close={props.close} pending={pending || !!draft}
        run={run} edit={() => edit(item)} save={saveItem}
        remove={() => save({ ...room, items: room.items.filter(p => p.id !== item.id) })}/>;
    })}
  </>;
}

function Card({ item, suffix, id, run, ready, close, save, edit, remove, pending }: {
  item: PlanItem; suffix: string; id: EnvironmentId; run: WorkflowRun | undefined; ready: boolean;
  close: () => void; save: (p: PlanItem) => Promise<boolean>; edit: () => void;
  remove: () => Promise<boolean>; pending: boolean;
}) {
  const [expanded, toggle] = useState(false);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [deleting, confirmDelete] = useState(false);
  const navigate = useNavigate();
  const host = useHostActions(id);
  const actions = useThreadActions();
  const cancel = useAtomCommand(serverEnvironment.cancelWorkflowRun);
  const resume = useAtomCommand(serverEnvironment.resumeWorkflowRun);
  const runId = item.runId ?? run?.runId;
  const detail = useEnvironmentQuery(expanded && runId
    ? serverEnvironment.workflowRun({ environmentId: id, input: { runId } }) : null);
  const target = run ?? detail.data?.run;
  const current = target?.workflow === "discode-workplan" + suffix && target.title.startsWith(marker(item)) ? target : undefined;
  const all = useQuietThreadShells();
  const linked = current ? all.filter(t => t.environmentId === id && t.workflowRun?.runId === current.runId && t.workflowRun.workflow === current.workflow) : [];
  const closed = item.stage === "done" || item.stage === "cancelled";
  const disabled = pending || busy || host.busy;
  const update = (stage: PlanItem["stage"]) => save({ ...item, stage, ...(runId ? { runId } : {}) });
  const start = async () => {
    if (disabled || !ready || current || host.disabled) return;
    if (item.stage === "planned" && !(await update("requested"))) return;
    await host.start("discode-workplan", { title: marker(item) + " " + item.title, brief: item.brief,
      ...(item.assignees.length ? { assignees: item.assignees } : {}) }, key(item), suffix);
  };
  const settle = async () => {
    if (!current || !ended(current) || !detail.data || !ended(detail.data.run) || detail.isPending) {
      setNotice("Refreshing the final step list. Check the run before settling.");
      detail.refresh();
      return;
    }
    const ids = new Set(detail.data.steps.flatMap(s => s.threadId && (!s.environmentId || s.environmentId === id)
      ? [s.threadId] : []));
    const known = linked.filter(t => ids.has(t.id));
    if (ids.size !== known.length || known.some(t => threadRuntimeIsActive(t.runtime) || t.hasPendingApprovals || t.hasPendingUserInput)) {
      setNotice("Some working chats are unavailable or still active. Resolve them before settling."); return;
    }
    setBusy(true);
    try {
      for (const t of known) {
        if (t.settledOverride === "settled" || t.archivedAt) continue;
        if ((await actions.settleThread(scopeThreadRef(id, t.id)))._tag !== "Success") {
          setNotice("One chat could not settle. Completed settlements are preserved."); return;
        }
      }
      await update("done");
    } finally { setBusy(false); }
  };
  return <article className="dc-box">
    <button className="dc-row" onClick={() => toggle(!expanded)} aria-expanded={expanded}>
      <span className="dc-fill"><strong>{item.title}</strong><small>
        {item.assignees.map(a => "@" + a.name).join(" · ") || "Project default"}
      </small></span>
      <span className="dc-status">{closed || item.stage === "review" ? item.stage : current?.status ?? item.stage}</span>
    </button>
    {expanded && <>
      <div className="dc-message">{item.brief}</div>
      {current?.progress && <small>{current.progress.done} steps complete · {current.progress.step?.name}</small>}
      {current?.detail && <p>{current.detail}</p>}
      {target && !current && <p role="alert">The linked run does not belong to this workplan. No actions are available.</p>}
      {detail.error && <p role="alert">{detail.error}</p>}
      {linked.map(t => <button key={t.id} className="dc-row" onClick={() => {
        close();
        void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(scopeThreadRef(id, t.id)) });
      }}>{t.workflowRun?.step} · {t.title}</button>)}
      {!closed && !runId && <small>{host.disabled || "Launch via t3 in a new terminal in “" + host.thread + "”. Retrying uses the same key."}</small>}
      <div className="dc-line dc-wrap">
        {!closed && !runId && <>
          {item.stage === "planned" && <button className="dc-subtle" disabled={disabled} onClick={edit}>Edit & assign</button>}
          <button className="dc-primary" disabled={disabled || !ready || !!host.disabled} onClick={() => void start()}>
            {item.stage === "planned" ? "Start work" : "Retry launch"}</button>
        </>}
        {runId && <button className="dc-primary" onClick={() => {
          close(); void navigate({ to: "/workflows", search: { env: id, run: runId } });
        }}>Run & approvals</button>}
        {runId && !item.runId && <button className="dc-subtle" disabled={disabled}
          onClick={() => void update(item.stage)}>Pin run to item</button>}
        {current && current.status === "paused" && <button className="dc-subtle" disabled={disabled}
          onClick={() => void resume({ environmentId: id, input: { runId: current.runId } })}>Resume</button>}
        {current && !ended(current) && <button className="dc-subtle" disabled={disabled} onClick={async () => {
          const result = await cancel({ environmentId: id, input: { runId: current.runId, reason: "Cancelled from the workplan" } });
          if (result._tag === "Success") await update("cancelled");
        }}>Cancel run</button>}
        {!closed && current && ended(current) && <>
          <button className="dc-subtle" disabled={disabled} onClick={() => void update("review")}>Mark for review</button>
          <button className="dc-subtle" disabled={disabled || !detail.data} onClick={() => void settle()}>Settle item & chats</button>
          <button className="dc-subtle" disabled={disabled} onClick={() => void update("done")}>Close item only</button>
        </>}
        {!runId && !closed && <button className="dc-subtle" disabled={disabled}
          onClick={() => void update("cancelled")}>{item.stage === "planned" ? "Cancel item" : "Hide item · leaves any run active"}</button>}
        {(closed || (current && ended(current))) && <button className="dc-subtle" disabled={disabled || !!current && !ended(current)}
          onClick={() => void save({ id: item.id, title: item.title, brief: item.brief,
            assignees: item.assignees, stage: "planned", attempt: item.attempt + 1 })}>Reopen as new attempt</button>}
        {closed && <button className="dc-subtle" disabled={disabled} onClick={() =>
          deleting ? void remove() : confirmDelete(true)}>{deleting ? "Confirm removal from board" : "Remove item"}</button>}
      </div>
      {(notice || host.message) && <p role="status">{notice || host.message}</p>}
    </>}
  </article>;
}
