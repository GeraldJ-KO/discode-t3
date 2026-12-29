import { useState } from "react";
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useWorkflowEnvironmentIds } from "../components/workflows/useWorkflowEnvironmentIds";
import { useUpdateEnvironmentSettings } from "../hooks/useSettings";
import { useShownThreadRouteTarget } from "../hooks/useShownThreadRouteTarget";
import { useProjects } from "../state/entities";
import { useEnvironments, useConnectedEnvironmentIds } from "../state/environments";
import { useEnvironmentQuery } from "../state/query";
import { serverEnvironment } from "../state/server";
import { useAtomCommand } from "../state/use-atom-command";
import { useHostActions, type Credential } from "./hostActions";
import { assemble, configFrom, defaults, projectSuffix, workflowFile, type IntegrationConfig } from "./workflowBundle";

function Credentials({ id }: { id: EnvironmentId }) {
  const host = useHostActions(id);
  const [name, select] = useState<Credential>("github-token");
  const [token, change] = useState("");
  const [remove, confirm] = useState(false);
  return <details className="dc-box">
    <summary>Host credentials</summary>
    <p>Saved outside the checkout in ~/.config/discode/ for this host user. Saving replaces that file. A dedicated terminal in {host.thread ?? "the current chat"} will run Node to install or remove it. For trusted hosts only.</p>
    <select aria-label="Credential" value={name} onChange={e => {
      select(e.target.value as Credential); change(""); confirm(false);
    }}>
      <option value="github-token">GitHub access token</option>
      <option value="github-hook-secret">GitHub webhook secret</option>
      <option value="wrike-token">Wrike access token</option>
    </select>
    <input aria-label="Credential value" value={token} type="password" autoComplete="new-password" maxLength={4096}
      placeholder="Enter a new value" onChange={e => { change(e.target.value); confirm(false); }} />
    <div className="dc-line">
      <button className="dc-primary" disabled={!!host.disabled || !token.trim() || host.busy}
        onClick={() => { void host.credential(name, token.trim()); change(""); }}>Save on {host.hostName}</button>
      <button className="dc-subtle" disabled={!!host.disabled || host.busy} onClick={() => {
        if (!remove) return confirm(true);
        void host.credential(name); confirm(false); change("");
      }}>{remove ? "Confirm permanent removal" : "Remove"}</button>
    </div>
    <p role="status">{host.disabled || host.message}</p>
  </details>;
}

function Editor({ id, source, refresh, suffix, root, others }: {
  id: EnvironmentId; source: string | undefined; refresh: () => void;
  suffix: string; root: string; others: readonly IntegrationConfig[];
}) {
  const projects = useProjects().filter(p => p.environmentId === id && !p.archivedAt && !p.isScratch);
  const [baseline, setBaseline] = useState(source);
  const [draft, set] = useState(() => (source && configFrom(source)) || { ...defaults, project: root });
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [overwrite, permitOverwrite] = useState(false);
  const [result, report] = useState("");
  const save = useAtomCommand(serverEnvironment.saveWorkflowDefinition);
  const remove = useAtomCommand(serverEnvironment.deleteWorkflowDefinition);
  const allowed = useAtomValue(serverEnvironment.saveWorkflowDefinition.permissionAtom(id));
  const github = draft.github;
  const wrike = draft.wrike;
  const generated = assemble(draft, suffix);
  const conflict = others.some(other => (github.repository && github.repository.toLowerCase() === other.github.repository.toLowerCase()) ||
    (wrike.enabled && other.wrike.enabled));
  const invalid = conflict || draft.project !== root || !projects.some(p => p.workspaceRoot === draft.project) ||
    !/^origin\/[a-zA-Z0-9_.\/-]+$/.test(draft.baseRef) || draft.baseRef.includes("..") ||
    (!!github.repository && !/^[\w.-]+\/[\w.-]+$/.test(github.repository)) ||
    !/^(?:www|app-eu|app-us|app-us2|app-ap|app-au|app-ca|app-eu2)\.wrike\.com$/.test(wrike.host) ||
    [github, wrike].some(s => !Number.isInteger(s.pollMinutes) || s.pollMinutes < 0 || s.pollMinutes > 10080);
  if (source !== undefined && !configFrom(source)) return <p role="alert">An unmanaged file uses the reserved name {workflowFile(suffix)}. Review it in Workflows before continuing.</p>;
  if (baseline !== source) return <p role="alert">The definition changed. Reopen Integrations to load the host version.</p>;
  const old = source && configFrom(source);
  const modified = !!old && source !== assemble(old, suffix);
  async function apply(deleting: boolean) {
    if (busy || !allowed || baseline !== source || (modified && !overwrite)) return;
    setBusy(true);
    try {
      const change = deleting ? await remove({ environmentId: id, input: { name: workflowFile(suffix) } })
        : await save({ environmentId: id, input: { name: workflowFile(suffix), source: generated } });
      if (change._tag !== "Success") { report("The host rejected the change."); return; }
      if (change.value.changed) setBaseline(deleting ? undefined : generated);
      report(change.value.problems.map(p => p.message).join("\n") ||
        (deleting ? "Workflows removed. Stored credentials remain until removed separately." : "Workflows saved. Check Jobs for the active definitions."));
      setConfirm(false);
      refresh();
    } finally { setBusy(false); }
  }
  return <>
    {conflict && <p role="alert">Another project on this host already owns this GitHub repository or Wrike inbox. Disable the duplicate source.</p>}
    {draft.project !== root && <p role="alert">This project moved. Remove its old installation and install it again.</p>}
    <label>Base branch <input value={draft.baseRef} onChange={e => set({ ...draft, baseRef: e.target.value })}/></label>
    <div className="dc-columns">
      {(["github", "wrike"] as const).map(service => <div className="dc-box" key={service}>
        <strong>{service === "github" ? "GitHub reviews" : "Wrike tickets"}</strong>
        {service === "github" ? <>
          <label>Repository <input value={github.repository} placeholder="owner/repo · blank disables" onChange={e =>
            set({ ...draft, github: { ...github, repository: e.target.value.trim() } })}/></label>
          <label>Requested reviewer <input value={github.reviewer} placeholder="Optional login" onChange={e =>
            set({ ...draft, github: { ...github, reviewer: e.target.value.trim() } })}/></label>
        </> : <>
          <label className="dc-line"><input type="checkbox" checked={wrike.enabled} onChange={e =>
            set({ ...draft, wrike: { ...wrike, enabled: e.target.checked } })}/> Read assignments</label>
          <label>Wrike API host <input value={wrike.host} onChange={e =>
            set({ ...draft, wrike: { ...wrike, host: e.target.value.trim() } })}/></label>
        </>}
        <label>Check every N minutes · 0 disables polling
          <input type="number" min="0" max="10080" value={draft[service].pollMinutes} onChange={e =>
            set({ ...draft, [service]: { ...draft[service], pollMinutes: Number(e.target.value) } })}/>
        </label>
        {(["webhook", "publish"] as const).map(key => <label className="dc-line" key={key}>
          <input type="checkbox" checked={draft[service][key]} onChange={e =>
            set({ ...draft, [service]: { ...draft[service], [key]: e.target.checked } })}/>
          {key === "webhook" ? "Register webhook" : "Allow writes after approval"}
        </label>)}
      </div>)}
    </div>
    <p>Run each inbox on one machine only. First sync records existing items. Use Jobs for individual requests. Webhooks also require registering the host URL with the source service.</p>
    <details className="dc-box"><summary>Review code to install on this host</summary>
      <pre className="dc-code">{generated}</pre>
    </details>
    {modified && <label className="dc-line"><input type="checkbox" checked={overwrite} onChange={e => permitOverwrite(e.target.checked)}/>
      The installed source differs from this version. I reviewed it in Workflows and accept replacing or removing local edits.</label>}
    <div className="dc-line dc-wrap">
      <button className="dc-primary" disabled={(modified && !overwrite) || !allowed || busy || invalid || generated === source} onClick={() => void apply(false)}>
        {source ? "Replace managed workflows" : "Install workflows"}
      </button>
      {source && <button className="dc-subtle" disabled={(modified && !overwrite) || !allowed || busy} onClick={() =>
        confirm ? void apply(true) : setConfirm(true)}>{confirm ? "Confirm removal" : "Uninstall"}</button>}
      <small>{!allowed ? "Terminal access required." : invalid ? "Check project, origin branch, repository and Wrike host." : "Review pending approvals before changing projects."}</small>
    </div>
    <p role="status">{result}</p>
  </>;
}

function Definitions({ id }: { id: EnvironmentId }) {
  const query = useEnvironmentQuery(serverEnvironment.workflowDefinition({ environmentId: id, input: {} }));
  const files = query.data;
  const projects = useProjects().filter(p => p.environmentId === id && !p.archivedAt && !p.isScratch);
  const [choice, choose] = useState("");
  const project = projects.find(p => p.id === choice) ?? (!choice ? projects[0] : undefined);
  const suffix = project ? projectSuffix(project.id) : "";
  const other = files?.files.find(f => !f.name.startsWith("discode-managed--") &&
    (f.name.startsWith("discode-") || f.workflows.some(w => w.startsWith("discode-"))));
  const source = files?.files.find(f => f.name === workflowFile(suffix))?.source;
  const others = files?.files.flatMap(f => {
    const config = f.name !== workflowFile(suffix) && configFrom(f.source);
    return config ? [config] : [];
  }) ?? [];
  return <>
    <Credentials id={id} />
    <label>Automation project
      <select value={project?.id ?? ""} onChange={e => choose(e.target.value)}>
        {!project && <option value="">Choose a registered repository</option>}
        {projects.map(p => <option key={p.id} value={p.id}>
          {p.title} · {p.workspaceRoot}{files?.files.some(f => f.name === workflowFile(projectSuffix(p.id))) ? " · installed" : ""}
        </option>)}
      </select>
    </label>
    {query.error && <p role="alert">{query.error}</p>}
    {!files ? <button className="dc-subtle" onClick={query.refresh}>Read definitions again</button>
      : files.single ? <p>This host is configured for a single workflow file. Switch to a workflows directory first.</p>
      : other ? <p>Found {other.name}. Move the manually installed Discode workflows aside before installing the managed version.</p>
      : project && <Editor key={project.id} root={project.workspaceRoot} others={others} suffix={suffix} id={id} source={source} refresh={query.refresh}/>}
  </>;
}

function Host({ id }: { id: EnvironmentId }) {
  const enabled = useWorkflowEnvironmentIds();
  const update = useUpdateEnvironmentSettings(id);
  if (enabled.includes(id)) return <Definitions id={id}/>;
  return <button className="dc-primary" onClick={() => update({ workflowsEnabled: true })}>Enable T3 Workflows on this machine</button>;
}

export default function Integrations(_props: { close: () => void }) {
  const { shownTarget } = useShownThreadRouteTarget();
  const connected = useConnectedEnvironmentIds();
  const { environments } = useEnvironments();
  const [id, select] = useState(shownTarget?.kind === "server" ? shownTarget.threadRef.environmentId : connected[0]);
  return <>
    <label>Automation host
      <select value={id ?? ""} onChange={e => select(connected.find(key => key === e.target.value))}>
        <option value="">Choose a machine</option>
        {environments.map(h => <option key={h.environmentId} value={h.environmentId} disabled={!connected.includes(h.environmentId)}>{h.label}</option>)}
      </select>
    </label>
    {id && connected.includes(id) && <Host key={id} id={id}/>}
  </>;
}
