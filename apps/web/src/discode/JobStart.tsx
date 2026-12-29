import * as Schema from "effect/Schema";
import type { WorkflowRun } from "@t3tools/contracts/workflow";
import { useEnvironmentQuery } from "../state/query";
import { serverEnvironment } from "../state/server";
import { useState } from "react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { randomUUID } from "../lib/utils";
import { writeTextToClipboard } from "../hooks/useCopyToClipboard";
import { useHostActions, type JobName } from "./hostActions";

export const starters = [
  { name: "discode-github-sync", label: "GitHub review" },
  { name: "discode-wrike-sync", label: "Wrike ticket" },
  { name: "discode-workplan", label: "Workplan" },
  { name: "discode-wrike-create", label: "Create task" },
  { name: "discode-wrike-update", label: "Edit task" },
  { name: "discode-wrike-link", label: "Link PR" },
] as const;

const Inbox = Schema.Struct({ total: Schema.Int, items: Schema.Array(Schema.Struct({
  id: Schema.String, title: Schema.String, runId: Schema.NullOr(Schema.String),
})) });

export default function JobStart({ workflow, id, suffix, runs, inspect }: {
  suffix: string; workflow: JobName; id: EnvironmentId; runs: readonly WorkflowRun[]; inspect: (run: string) => void;
}) {
  const [item, setItem] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [status, setStatus] = useState("");
  const [url, setUrl] = useState("");
  const [force, setForce] = useState(false);
  const [key, setKey] = useState(() => "discode-" + randomUUID());
  const [copied, setCopied] = useState("");
  const [sent, setSent] = useState(false);
  const host = useHostActions(id);
  const isPlan = workflow === "discode-workplan";
  const isCreate = workflow === "discode-wrike-create";
  const isUpdate = workflow === "discode-wrike-update";
  const isLink = workflow === "discode-wrike-link";
  const github = workflow === "discode-github-sync";
  const sync = workflow.endsWith("-sync");
  const list = github ? "discode-github-list" : "discode-wrike-list";
  const latest = runs.find(r => r.workflow === list + suffix && r.status === "completed");
  const preview = useEnvironmentQuery(!isPlan && !isCreate && latest ?
    serverEnvironment.workflowRun({ environmentId: id, input: { runId: latest.runId } }) : null);
  const rows = preview.data?.run.result;
  const [search, find] = useState("");
  const fields = {
    ...(title.trim() ? { title: title.trim() } : {}),
    ...(description.trim() ? { description: description.trim() } : {}),
  };
  const input = isPlan ? { title: title.trim(), brief: description.trim() }
    : isCreate ? { folderId: item, ...fields }
    : isUpdate ? { taskId: item, ...fields, ...(status ? { status } : {}) }
    : isLink ? { taskId: item, prUrl: url }
    : item ? { ...(github ? { number: Number(item) } : { taskId: item }), force } : {};
  const valid = isPlan ? title.trim() && description.trim()
    : ((!item && sync) || (github ? /^[1-9]\d{0,9}$/.test(item) : /^[a-zA-Z0-9_-]+$/.test(item))) &&
      (!isCreate || title.trim()) && (!isUpdate || Object.keys(fields).length || status) &&
      (!isLink || /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/[1-9]\d*$/.test(url));
  const json = JSON.stringify(input).replace(/['\u2018\u2019\u201a\u201b]/g,
    quote => "\\u" + quote.charCodeAt(0).toString(16).padStart(4, "0"));
  const command = "t3 workflow start " + workflow + suffix + " --key " + key + " --input '" + json + "'";
  const renew = () => { setKey("discode-" + randomUUID()); setCopied(""); setSent(false); };
  return <form className="dc-box" onChange={event => { if ((event.target as HTMLElement).getAttribute("aria-label") !== "Filter inbox") renew(); }} onSubmit={e => {
    e.preventDefault();
    if (valid && !host.busy && !host.disabled) void host.start(workflow, input, key, suffix).then(setSent);
  }}>
    {!isPlan && !isCreate && <div>
      <button className="dc-subtle" type="button" disabled={!!host.disabled || host.busy} onClick={() =>
        void host.start(list, {}, "discode-" + randomUUID(), suffix)}>
        {github ? "Fetch ready pull requests" : "Fetch active Wrike assignments"}
      </button>
      {latest && Schema.is(Inbox)(rows) && <>
        <p>{new Date(latest.updatedAt).toLocaleString()} · showing {rows.items.length} of {rows.total}</p>
        <input aria-label="Filter inbox" placeholder="Filter by title or ID" value={search}
          onKeyDown={event => { if (event.key === "Enter") event.preventDefault(); }}
          onChange={e => find(e.target.value)}/>
        <div className="dc-list">
          {rows.items.filter(row => (row.id + " " + row.title).toLowerCase().includes(search.toLowerCase())).map(row =>
            <div key={row.id} className="dc-line">
              <button type="button" className="dc-row" aria-pressed={item === row.id} onClick={() => {
                setItem(row.id); setForce(false); renew();
              }}><span className="dc-fill"><strong>{row.title}</strong><small>{row.id}</small></span></button>
              {row.runId && <button className="dc-subtle" type="button" onClick={() => row.runId && inspect(row.runId)}>Run</button>}
            </div>)}
        </div>
      </>}
    </div>}
    {!isPlan && <label>{github ? "PR number" : isCreate ? "Wrike folder ID" : "Wrike task ID"}
      <input maxLength={128} value={item} placeholder={sync ? "Blank checks for new items" : ""}
        onChange={e => { setItem(e.target.value.trim()); setForce(false); }}/>
    </label>}
    {sync && item && <label className="dc-line"><input type="checkbox" checked={force}
      onChange={e => setForce(e.target.checked)}/>Cancel any active job for this item and start it again</label>}
    {(isPlan || isCreate || isUpdate) && <>
      <label>Title<input value={title} placeholder={isUpdate ? "Leave unchanged" : ""} maxLength={128} onChange={e => setTitle(e.target.value)}/></label>
      <label>{isPlan ? "Workplan brief" : "Task description"}
        <textarea rows={4} maxLength={4000} placeholder={isUpdate ? "Leave unchanged" : ""} value={description}
          onChange={e => setDescription(e.target.value)}/>
      </label>
    </>}
    {isUpdate && <label>Status<select value={status} onChange={e => setStatus(e.target.value)}>
      <option value="">Leave unchanged</option>
      {["Active", "Completed", "Deferred", "Cancelled"].map(s => <option key={s}>{s}</option>)}
    </select></label>}
    {isLink && <label>GitHub PR URL<input value={url} onChange={e => setUrl(e.target.value.trim())}/></label>}
    <small>Uses the automation project on {host.hostName}. Starts t3 in a new terminal in {host.thread ?? "a saved chat"}. Keep secrets out of job inputs. External writes require approval.</small>
    <div className="dc-line dc-wrap">
      <button className="dc-primary" disabled={!valid || !!host.disabled || host.busy}>
        {sent ? "Retry with same key" : "Start on " + host.hostName}</button>
      {sent && <button type="button" className="dc-subtle" onClick={renew}>Prepare another run</button>}
    </div>
    {(host.disabled || host.message) && <p role="status">{host.disabled || host.message}</p>}
    {valid && <details><summary>Manual fallback for Bash or PowerShell 7.3+</summary>
      <textarea rows={3} readOnly value={command} aria-label="Workflow command"/>
      <button type="button" className="dc-subtle" onClick={async () => {
        try { setCopied(await writeTextToClipboard(command) ? "Copied" : "Select and copy manually."); }
        catch { setCopied("Select and copy manually."); }
      }}>Copy command</button> {copied}
    </details>}
  </form>;
}
