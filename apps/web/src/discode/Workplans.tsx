import { useEffect, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { WorkflowRun } from "@t3tools/contracts/workflow";
import { useWorkflowEnvironmentIds } from "../components/workflows/useWorkflowEnvironmentIds";
import { useThreadActions } from "../hooks/useThreadActions";
import { randomUUID } from "../lib/utils";
import { readThreadShell, useQuietThreadShells } from "../state/entities";
import { useEnvironmentQuery } from "../state/query";
import { projectEnvironment } from "../state/projects";
import { serverEnvironment } from "../state/server";
import { useAtomCommand } from "../state/use-atom-command";
import { buildThreadRouteParams } from "../threadRoutes";
import { readSettlementPolicy, workingChatIdle } from "./threadSafety";
import { useHostActions } from "./hostActions";
import type { PlanItem, RoomData } from "./roomState";
import { configFrom, projectSuffix, workflowFile } from "./workflowBundle";

interface BoardProps {
  id: EnvironmentId;
  projectId: ProjectId;
  root: string;
  cwd: string;
  roomId: string;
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
  const [confirmed, remember] = useState<Record<string, string>>({});
  const receipts = useRef(new Map<string, string>());
  const record = (name: string, runId: string) => {
    if (receipts.current.get(name) === runId) return;
    receipts.current.set(name, runId);
    remember(previous => ({ ...previous, [name]: runId }));
  };
  const linking = useRef("");
  // Record discovered run IDs while the board is open. After they scroll out
  // of the host's recent list the item can still open the exact workflow.
  useEffect(() => {
    if (pending) return;
    const items = room.items.map(item => {
      if (item.runId || item.stage !== "requested") return item;
      const found = runs?.find(r => r.workflow === "discode-workplan" + suffix && r.title.startsWith(marker(item)));
      const runId = confirmed[key(item)] ?? found?.runId;
      return runId ? { ...item, runId } : item;
    });
    const changes = items.filter((item, i) => item !== room.items[i]).map(item => item.runId).join("|");
    if (!changes || linking.current === changes) return;
    linking.current = changes;
    void save({ ...room, items });
  }, [pending, room, runs, save, suffix, confirmed]);
  const [draft, edit] = useState<PlanItem>();
  const [baseline, setBaseline] = useState<string>();
  const currentDraft = draft && room.items.find(item => item.id === draft.id);
  const stale = !!draft && JSON.stringify(currentDraft) !== baseline;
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
      <button className="dc-primary" disabled={pending || !!draft} onClick={() => { setBaseline(undefined); edit({
        id: randomUUID(), title: "", brief: "", stage: "planned", attempt: 1, assignees: [],
      }); }}>New work item</button>
      {["open", "closed", "all"].map(f => <button key={f} className="dc-subtle" aria-pressed={filter === f}
        onClick={() => setFilter(f)}>{f}</button>)}
    </div>
    {!ready && <div className="dc-box">
      <p>Planning is available. To start work, install the current workflows for {root} on this machine.</p>
      <button className="dc-subtle" onClick={() => window.dispatchEvent(new CustomEvent("discode:settings", {
        detail: { environmentId: id, projectId: props.projectId, roomId: props.roomId },
      }))}>Open integrations</button>
    </div>}
    {query.error && <p role="alert">{query.error}</p>}
    {draft && <form className="dc-box" onSubmit={async e => {
      e.preventDefault();
      if (stale || pending) return;
      if (await saveItem({ ...draft, title: draft.title.trim(), brief: draft.brief.trim() })) {
        edit(undefined); setFilter("open");
      }
    }}>
      {stale && <p role="alert">Another client changed this item. Copy your changes before discarding this edit and reopening the current version.</p>}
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
        <button className="dc-primary" disabled={pending || stale || !draft.title.trim() || !draft.brief.trim() || draft.assignees.length > 6}>Save item</button>
        <button className="dc-subtle" type="button" onClick={() => edit(undefined)}>Discard edit</button>
      </div>
    </form>}
    {!room.items.length && <p>Plan separate changes for this channel. Each approved item gets its own Git worktree.</p>}
    {room.items.map(item => {
      const closed = item.stage === "done" || item.stage === "cancelled";
      if (filter !== "all" && closed !== (filter === "closed")) return null;
      const knownId = item.runId ?? confirmed[key(item)];
      const run = query.data?.runs.find(r => r.workflow === "discode-workplan" + suffix &&
        (!knownId || r.runId === knownId) && r.title.startsWith(marker(item)));
      return <Card projectId={props.projectId} suffix={suffix} key={key(item)} roomId={props.roomId} cwd={props.cwd}
        confirmed={knownId} record={runId => record(key(item), runId)} item={item} id={id} ready={!!ready} close={props.close} pending={pending || !!draft}
        run={run} edit={() => { setBaseline(JSON.stringify(item)); edit(item); }} save={saveItem}
        remove={() => save({ ...room, items: room.items.filter(p => p.id !== item.id) })}/>;
    })}
  </>;
}

function Card({ item, projectId, suffix, id, run, ready, close, save, edit, remove, pending, roomId, cwd, confirmed, record }: {
  projectId: ProjectId; roomId: string; cwd: string; confirmed: string | undefined; record: (runId: string) => void;
  item: PlanItem; suffix: string; id: EnvironmentId; run: WorkflowRun | undefined; ready: boolean;
  close: () => void; save: (p: PlanItem) => Promise<boolean>; edit: () => void;
  remove: () => Promise<boolean>; pending: boolean;
}) {
  const [expanded, toggle] = useState(false);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [settling, confirmSettle] = useState<{ signature: string; commands: readonly string[] }>();
  const [deleting, confirmDelete] = useState(false);
  const navigate = useNavigate();
  const host = useHostActions(id, projectId);
  const actions = useThreadActions();
  const cancel = useAtomCommand(serverEnvironment.cancelWorkflowRun);
  const resume = useAtomCommand(serverEnvironment.resumeWorkflowRun);
  const receipt = useEnvironmentQuery(!confirmed && item.stage === "requested" ?
    projectEnvironment.readFile({ environmentId: id, input: {
      cwd, relativePath: ".discode-receipts/" + key(item) + ".json", allowMissing: true,
    } }) : null);
  let recovered: string | undefined;
  if (receipt.data && receipt.data.exists !== false && !receipt.data.truncated) {
    try {
      const value: unknown = JSON.parse(receipt.data.contents);
      if (value && typeof value === "object" && "workflow" in value &&
          value.workflow === "discode-workplan" + suffix && "runId" in value && typeof value.runId === "string") {
        recovered = value.runId;
      }
    } catch { /* Retry with the original idempotency key to recover a missing response. */ }
  }
  const runId = confirmed ?? run?.runId ?? recovered;
  // A run can age out of the recent list while this device is offline.
  // Resolve open work by its pinned ID even when the card is collapsed.
  const closed = item.stage === "done" || item.stage === "cancelled";
  const detail = useEnvironmentQuery((expanded || (!closed && !run)) && runId
    ? serverEnvironment.workflowRun({ environmentId: id, input: { runId } }) : null);
  const target = run ?? detail.data?.run;
  const current = target?.workflow === "discode-workplan" + suffix && target.runId === runId &&
    target.title.startsWith(marker(item)) ? target : undefined;
  useEffect(() => {
    if (current && !confirmed) record(current.runId);
  }, [current, confirmed, record]);
  const all = useQuietThreadShells();
  const linked = current ? all.filter(t => t.environmentId === id && t.workflowRun?.runId === current.runId && t.workflowRun.workflow === current.workflow) : [];
  const disabled = pending || busy || host.busy || receipt.isPending;
  const update = (stage: PlanItem["stage"]) => save({ ...item, stage, ...(runId ? { runId } : {}) });
  const start = async () => {
    if (disabled || !ready || runId || host.disabled) return;
    if (item.stage === "planned" && !(await update("requested"))) return;
    await host.start("discode-workplan", { roomId, title: marker(item) + " " + item.title, brief: item.brief,
      ...(item.assignees.length ? { assignees: item.assignees } : {}) }, key(item), suffix, record, cwd);
  };
  const settle = async () => {
    if (!current || !ended(current) || !detail.data || detail.data.run.runId !== current.runId || !ended(detail.data.run) || detail.isPending) {
      setNotice("Refreshing the final step list. Check the run before settling.");
      detail.refresh();
      return;
    }
    if (detail.data.steps.some(step => step.threadId && step.environmentId && step.environmentId !== id)) {
      setNotice("This workplan also has chats on another host. Settle those chats on their own host or close the item only.");
      return;
    }
    const ids = new Set(detail.data.steps.flatMap(s => s.threadId && (!s.environmentId || s.environmentId === id)
      ? [s.threadId] : []));
    const known = linked.filter(t => ids.has(t.id));
    if (ids.size !== known.length || known.some(t => t.projectId !== projectId || (!t.archivedAt && !workingChatIdle(t)))) {
      setNotice("Some working chats are unavailable or still active. Resolve them before settling."); return;
    }
    const policy = readSettlementPolicy(id, projectId);
    if (!policy) {
      setNotice("Reconnect and reload the project settings before settling.");
      confirmSettle(undefined);
      return;
    }
    const signature = JSON.stringify([current.runId, policy,
      known.map(t => [t.id, t.branch, t.worktreePath, t.settledOverride, t.archivedAt])]);
    if (settling?.signature !== signature) {
      setNotice(settling ? "The working chats or project action changed. Review the new selection." : "");
      confirmSettle({ signature, commands: policy.scripts.map(script => script.command) });
      return;
    }
    confirmSettle(undefined);
    setBusy(true);
    try {
      for (const t of known) {
        if (t.settledOverride === "settled" || t.archivedAt) continue;
        const ref = scopeThreadRef(id, t.id);
        const latest = readThreadShell(ref);
        if (JSON.stringify(readSettlementPolicy(id, projectId)) !== JSON.stringify(policy)) {
          setNotice("The project, connection or settlement action changed. Remaining chats were skipped."); return;
        }
        if (!latest || latest.settledOverride === "settled" || latest.projectId !== projectId || latest.workflowRun?.runId !== current.runId ||
            latest.worktreePath !== t.worktreePath || latest.branch !== t.branch || !workingChatIdle(latest) ||
            (await actions.settleThread(ref))._tag !== "Success") {
          setNotice("One chat could not settle. Completed settlements are preserved."); return;
        }
      }
      if (!await update("done")) setNotice("Chats settled. Refresh and close the item to finish.");
    } finally { setBusy(false); }
  };
  return <article className="dc-box">
    <button className="dc-row" onClick={() => { toggle(!expanded); confirmSettle(undefined); }} aria-expanded={expanded}>
      <span className="dc-fill"><strong>{item.title}</strong><small>
        {item.assignees.map(a => "@" + a.name).join(" · ") || "Project default"}
      </small></span>
      <span className="dc-status">{closed || item.stage === "review" ? item.stage : current?.status ?? item.stage}</span>
    </button>
    {expanded && <>
      <div className="dc-message">{item.brief}</div>
      {settling && <div className="dc-box">
        <p role="alert">Settling the linked working chats runs the project’s automatic action, which may delete files or branches. Closing the item alone leaves the chats open.</p>
        {settling.commands.length ? settling.commands.map(command => <code key={command}>{command}</code>) :
          <small>No automatic settlement action configured.</small>}
        <button className="dc-subtle" onClick={() => confirmSettle(undefined)}>Keep chats open</button>
      </div>}
      {item.previousRuns?.map(previous => <button className="dc-subtle" key={previous} onClick={() => {
        close(); void navigate({ to: "/workflows", search: { env: id, run: previous } });
      }}>Previous attempt · {previous}</button>)}
      {current?.progress && <small>{current.progress.done} steps complete · {current.progress.step?.name}</small>}
      {current?.detail && <p>{current.detail}</p>}
      {target && !current && <p role="alert">The linked run does not belong to this workplan. No actions are available.</p>}
      {item.stage === "requested" && !runId && <small>Retry launch to retrieve the same request after a lost connection. The existing key prevents a second run.</small>}
      {item.stage === "requested" && !confirmed && !run && <button className="dc-subtle"
        disabled={disabled} onClick={receipt.refresh}>Check host receipt</button>}
      {receipt.error && <p role="alert">{receipt.error}</p>}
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
        {current && !item.runId && <button className="dc-subtle" disabled={disabled}
          onClick={() => void update(item.stage)}>Pin run to item</button>}
        {current && current.status === "paused" && <button className="dc-subtle" disabled={disabled}
          onClick={() => void resume({ environmentId: id, input: { runId: current.runId } })}>Resume</button>}
        {current && !ended(current) && <button className="dc-subtle" disabled={disabled} onClick={async () => {
          const result = await cancel({ environmentId: id, input: { runId: current.runId, reason: "Cancelled from the workplan" } });
          if (result._tag === "Success") await update("cancelled");
        }}>Cancel run</button>}
        {!closed && current && ended(current) && <>
          <button className="dc-subtle" disabled={disabled} onClick={() => void update("review")}>Mark for review</button>
          <button className="dc-subtle" disabled={disabled || !detail.data} onClick={() => void settle()}>{settling ? "Confirm settlement" : "Settle item & chats"}</button>
          <button className="dc-subtle" disabled={disabled} onClick={() => void update("done")}>Close item only</button>
        </>}
        {!runId && !closed && item.stage === "planned" && <button className="dc-subtle" disabled={disabled}
          onClick={() => void update("cancelled")}>Cancel item</button>}
        {(closed || (current && ended(current))) && <button className="dc-subtle" disabled={disabled || (!!runId && (!current || !ended(current)))}
          onClick={() => void save({ id: item.id, title: item.title, brief: item.brief,
            previousRuns: [...(item.previousRuns ?? []), ...(runId ? [runId] : [])],
            assignees: item.assignees, stage: "planned", attempt: item.attempt + 1 })}>Reopen as new attempt</button>}
        {closed && <button className="dc-subtle" disabled={disabled || (!!runId && (!current || !ended(current)))} onClick={() =>
          deleting ? void remove() : confirmDelete(true)}>{deleting ? "Confirm removal from board" : "Remove item"}</button>}
      </div>
      {(notice || host.message) && <p role="status">{notice || host.message}</p>}
    </>}
  </article>;
}
