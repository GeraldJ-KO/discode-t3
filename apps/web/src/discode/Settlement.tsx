import { roomChats } from "@t3tools/client-runtime/discode";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentProject, EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { executeAtomQuery } from "@t3tools/client-runtime/state/runtime";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { WorkflowRun } from "@t3tools/contracts/workflow";
import { resolveProjectScripts } from "@t3tools/shared/projectScripts";
import { useRef, useState } from "react";
import { useThreadActions } from "../hooks/useThreadActions";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { readThreadShell } from "../state/entities";
import { useEnvironments } from "../state/environments";
import { serverEnvironment } from "../state/server";
import { workingChatIdle as idle, readSettlementPolicy } from "./threadSafety";
import type { RoomData } from "./roomState";

const finished = (run: WorkflowRun) => ["completed", "stopped", "skipped", "cancelled"].includes(run.status);

export default function Settlement({ project, roomId, room, save, threads, runs, pending, configure, open }: {
  project: EnvironmentProject; roomId: string; room: RoomData; save: (value: RoomData) => Promise<boolean>;
  threads: readonly EnvironmentThreadShell[]; runs: readonly WorkflowRun[]; pending: boolean;
  configure: () => void; open: (id: ThreadId) => Promise<void>;
}) {
  const id = project.environmentId;
  const actions = useThreadActions();
  const { environments } = useEnvironments();
  const config = environments.find(e => e.environmentId === id)?.serverConfig;
  const scripts = config ? resolveProjectScripts(config.settings, project).filter(s => s.runOnSettle) : [];
  const [selected, select] = useState<readonly ThreadId[]>([]);
  const [links, link] = useState<readonly ThreadId[]>([]);
  const [confirmation, confirm] = useState("");
  const [report, tell] = useState("");
  const [nested, includeNested] = useState(false);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const associated = new Set([...runs.map(r => r.runId),
    ...room.items.flatMap(p => [...(p.previousRuns ?? []), ...(p.runId ? [p.runId] : [])])]);
  const folder = threads.find(t => t.group && "group-" + t.group.id === roomId)?.group;
  const descendant = (t: EnvironmentThreadShell) => !!folder && !!t.group && t.group.name.startsWith(folder.name + " / ");
  const participants = new Set(roomChats(room).flatMap(c => [...c.members, ...(c.past ?? [])].map(m => m.threadId)));
  const implicit = (t: EnvironmentThreadShell) => (nested && descendant(t)) || (t.group && "group-" + t.group.id === roomId) ||
    "chat-" + t.id === roomId || participants.has(t.id) ||
    (t.workflowRun && associated.has(t.workflowRun.runId));
  const isLinked = (t: EnvironmentThreadShell) => implicit(t) || room.linked?.includes(t.id);
  const chats = threads.filter(t => !t.archivedAt && isLinked(t));
  const others = threads.filter(t => !t.archivedAt && !t.handoff && !t.workflowRun && !isLinked(t));
  const blocked = (t: EnvironmentThreadShell) => !idle(t) || !!t.workflowRun &&
    runs.some(run => run.runId === t.workflowRun?.runId && !finished(run));
  const eligible = chats.filter(t => !blocked(t) && t.settledOverride !== "settled");
  const selection = eligible.filter(t => selected.includes(t.id));
  const worktrees = new Set(selection.flatMap(t => t.worktreePath ? [t.worktreePath] : []));
  const branches = new Set(selection.flatMap(t => t.branch ? [t.branch] : []));
  const policy = JSON.stringify({ root: project.workspaceRoot, scripts });
  const signature = JSON.stringify([selection.map(t => [t.id, t.branch, t.worktreePath]), policy]);
  const disabled = pending || busy || !config;
  const toggle = (values: readonly ThreadId[], threadId: ThreadId) =>
    values.includes(threadId) ? values.filter(v => v !== threadId) : [...values, threadId];

  const settle = async () => {
    if (disabled || lock.current || !selection.length) return;
    if (confirmation !== signature) { confirm(signature); return; }
    lock.current = true;
    setBusy(true);
    const failed: string[] = [];
    try {
      for (const [index, t] of selection.entries()) {
        const ref = scopeThreadRef(id, t.id);
        try {
          if (t.workflowRun) {
            const runId = t.workflowRun.runId;
            const response = await executeAtomQuery(appAtomRegistry,
              serverEnvironment.workflowRun({ environmentId: id, input: { runId } }),
              { label: "Confirm workflow has ended", refresh: true, reportFailure: false });
            if (response._tag !== "Success" || !finished(response.value.run) ||
                response.value.run.workflow !== t.workflowRun.workflow ||
                !response.value.steps.some(s => s.threadId === t.id && (!s.environmentId || s.environmentId === id))) {
              failed.push(t.title); continue;
            }
          }
          if (JSON.stringify(readSettlementPolicy(id, project.id)) !== policy) {
            const remaining = selection.slice(index).map(chat => chat.title);
            tell((index - failed.length) + " settlements confirmed. The project, connection or settlement action changed. Review before continuing. Skipped or unavailable · " +
              [...failed, ...remaining].join(", "));
            select([]);
            confirm("");
            return;
          }
          const latest = readThreadShell(ref);
          if (!latest || latest.projectId !== project.id || !isLinked(latest) || !idle(latest) ||
              latest.workflowRun?.runId !== t.workflowRun?.runId || latest.branch !== t.branch ||
              latest.worktreePath !== t.worktreePath || latest.settledOverride === "settled" ||
              (await actions.settleThread(ref))._tag !== "Success") failed.push(t.title);
        } catch { failed.push(t.title); }
      }
      tell((selection.length - failed.length) + " settlements confirmed." +
        (failed.length ? " Skipped or unavailable · " + failed.join(", ") : "") +
        " Check host action output for any files removed.");
      select([]);
      confirm("");
    } finally { lock.current = false; setBusy(false); }
  };
  return <>
    <h2>Settle channel work</h2>
    <p>Choose working chats from this channel, its native folder and its jobs. Only loaded chats on this checkout are shown. Busy work and unfinished jobs are protected.</p>
    {threads.some(descendant) && <label className="dc-line">
      <input type="checkbox" checked={nested} disabled={disabled} onChange={e => {
        includeNested(e.target.checked); select([]); confirm("");
      }}/>Include chats in native subfolders of {folder?.name}
    </label>}
    <details className="dc-box">
      <summary>Link more chats from {project.title} · {links.length} selected</summary>
      <p>Link any number of chats for settlement. This does not send them channel messages.</p>
      <div className="dc-list">
        {others.map(t => <label className="dc-line" key={t.id}>
          <input type="checkbox" disabled={disabled} checked={links.includes(t.id)} onChange={() => link(toggle(links, t.id))}/>
          {t.title} · {t.branch || t.id.slice(-6)}
        </label>)}
      </div>
      <button className="dc-primary" disabled={!links.length || disabled} onClick={async () => {
        const additions = others.filter(t => links.includes(t.id)).map(t => t.id);
        if (await save({ ...room, linked: [...new Set([...(room.linked ?? []), ...additions])] })) link([]);
      }}>Link selected chats</button>
    </details>
    <div className="dc-box">
      <strong>{!config ? "Waiting for project settings" : scripts.length ? "Automatic settlement actions" : "No automatic settlement action"}</strong>
      {scripts.map(s => <code key={s.id}>{s.name} · {s.command}</code>)}
      <p>Actions can delete files or branches. Reopening a chat cannot restore deleted files. Preview sizes and choose what to keep before settling.</p>
      <button className="dc-subtle" onClick={configure}>Preview & configure cleanup</button>
    </div>
    <div className="dc-line dc-wrap">
      <button className="dc-subtle" disabled={disabled} onClick={() => { select(eligible.map(t => t.id)); confirm(""); }}>Select all idle · {eligible.length}</button>
      <button className="dc-subtle" disabled={disabled} onClick={() => { select([]); confirm(""); }}>Clear</button>
      <strong>{selection.length} chats · {worktrees.size} worktrees · {branches.size} branches</strong>
    </div>
    {chats.map(t => {
      const settled = t.settledOverride === "settled";
      return <div className="dc-line dc-wrap" key={t.id}>
        <input type="checkbox" aria-label={"Select " + t.title} disabled={disabled || settled || blocked(t)}
          checked={selection.includes(t)} onChange={() => { select(toggle(selected, t.id)); confirm(""); }}/>
        <button className="dc-row" onClick={() => void open(t.id)}><span className="dc-fill">
          <strong>{t.title}</strong><small>{t.branch ?? "No branch"} · {t.worktreePath || "Project checkout"}</small>
        </span></button>
        {settled ? <button className="dc-subtle" disabled={disabled} onClick={async () => {
          const result = await actions.unsettleThread(scopeThreadRef(id, t.id));
          tell(result._tag === "Success" ? "Reopened " + t.title : "Could not reopen " + t.title);
        }}>Reopen</button> : blocked(t) && <small>Active or awaiting input</small>}
        {!implicit(t) && <button className="dc-subtle" disabled={disabled}
          onClick={() => void save({ ...room, linked: (room.linked ?? []).filter(v => v !== t.id) })}>Unlink</button>}
      </div>;
    })}
    <button className="dc-primary" disabled={disabled || !selection.length} onClick={() => void settle()}>
      {busy ? "Settling…" : confirmation === signature ? "Confirm settlement of " + selection.length + " chats" : "Settle selected chats"}
    </button>
    {report && <p role="status">{report}</p>}
  </>;
}

