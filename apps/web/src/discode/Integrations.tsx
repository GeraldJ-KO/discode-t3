import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Effect from "effect/Effect";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useActiveChannel } from "./directory";
import { TerminalTarget } from "./TerminalTarget";
import { ChannelRoutes } from "./ChannelRoutes";
import { useMemo, useState } from "react";
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { useWorkflowEnvironmentIds } from "../components/workflows/useWorkflowEnvironmentIds";
import { useUpdateEnvironmentSettings } from "../hooks/useSettings";
import { useShownThreadRouteTarget } from "../hooks/useShownThreadRouteTarget";
import { useProjects, useQuietThreadShell } from "../state/entities";
import { useEnvironments, useConnectedEnvironmentIds } from "../state/environments";
import { useEnvironmentQuery } from "../state/query";
import { serverEnvironment } from "../state/server";
import { useAtomCommand } from "../state/use-atom-command";
import { useHostActions, type Credential } from "./hostActions";
import { assemble, configFrom, defaults, projectSuffix, workflowFile, type IntegrationConfig } from "./workflowBundle";

function Credentials({ id, projectId }: { id: EnvironmentId; projectId: ProjectId | undefined }) {
  const host = useHostActions(id, projectId);
  const [name, select] = useState<Credential>("github-token");
  const [token, change] = useState("");
  const [remove, confirm] = useState(false);
  const [action, setAction] = useState("");
  const [uncertain, setUncertain] = useState(false);
  const submit = async (value?: string) => {
    if (host.busy || host.disabled) return;
    setAction((value ? "Save " : "Remove ") + name);
    setUncertain(false);
    confirm(false);
    change("");
    const confirmed = await host.credential(name, value);
    setUncertain(!confirmed);
  };
  return <details className="dc-box">
    <summary>Host credentials</summary>
    <p>Saved outside the checkout in ~/.config/discode/ for this host user. Saving replaces that file. A dedicated terminal in {host.thread ?? "the current chat"} will run Node to install or remove it. For trusted hosts only.</p>
    <fieldset className="dc-box" disabled={host.busy}>
      <TerminalTarget id={id} projectId={projectId}/>
      <select aria-label="Credential" value={name} onChange={e => {
        select(e.target.value as Credential); change(""); confirm(false); setAction(""); setUncertain(false);
      }}>
        <option value="github-token">GitHub access token</option>
        <option value="github-hook-secret">GitHub webhook secret</option>
        <option value="wrike-token">Wrike access token</option>
      </select>
      <input aria-label="Credential value" value={token} type="password" autoComplete="new-password" maxLength={4096}
        placeholder="Enter a new value" onChange={e => { change(e.target.value); confirm(false); }} />
      <div className="dc-line">
        <button className="dc-primary" disabled={!!host.disabled || !token.trim() || host.busy}
          onClick={() => void submit(token.trim())}>Save on {host.hostName}</button>
        <button className="dc-subtle" disabled={!!host.disabled || host.busy} onClick={() => {
          if (!remove) return confirm(true);
          void submit();
        }}>{remove ? "Confirm permanent removal" : "Remove"}</button>
      </div>
    </fieldset>
    {host.disabled && <p role="alert">{host.disabled}</p>}
    {action && <p role="status">{action} · {host.message}</p>}
    {uncertain && <small>Check the terminal before trying again. {action.startsWith("Save")
      ? "Saving replaces the credential. Re-enter the value to retry."
      : "The credential may already be gone."}</small>}
  </details>;
}

interface Target {
  environmentId?: EnvironmentId | undefined;
  projectId?: ProjectId | undefined;
  roomId?: string | undefined;
}

function validRoutes(config: IntegrationConfig) {
  const wrike = config.wrike.routes ?? [];
  return (["github", "wrike"] as const).every(service => {
    const routes = config[service].routes ?? [];
    return new Set(routes.map(r => r.match)).size === routes.length &&
      routes.every(r => !/\s/.test(r.match));
  }) && wrike.every(r => (!r.match && wrike.length === 1) || /^[\w-]+$/.test(r.match));
}

function overlaps(config: IntegrationConfig, other: IntegrationConfig) {
  if (config.github.repository && config.github.repository.toLowerCase() === other.github.repository.toLowerCase())
    return true;
  if (!config.wrike.enabled || !other.wrike.enabled) return false;
  const ours = config.wrike.routes?.map(r => r.match).filter(Boolean) ?? [];
  const theirs = other.wrike.routes?.map(r => r.match).filter(Boolean) ?? [];
  return !ours.length || !theirs.length || ours.some(folder => theirs.includes(folder));
}

function Editor({ id, source, refresh, suffix, root, others, projectId, initialRoom, revision }: {
  projectId: ProjectId; initialRoom: string; revision: number;
  id: EnvironmentId; source: string | undefined; refresh: () => void;
  suffix: string; root: string; others: readonly IntegrationConfig[];
}) {
  const projects = useProjects();
  const scratch = projects.find(p => p.environmentId === id && p.isScratch && !p.archivedAt);
  const [baseline, setBaseline] = useState(source);
  const [draft, set] = useState<IntegrationConfig>(() => (source && configFrom(source)) || { ...defaults, project: root });
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [overwrite, permitOverwrite] = useState(false);
  const [result, report] = useState("");
  const save = useAtomCommand(serverEnvironment.saveWorkflowDefinition);
  const remove = useAtomCommand(serverEnvironment.deleteWorkflowDefinition);
  const allowed = useAtomValue(serverEnvironment.saveWorkflowDefinition.permissionAtom(id));
  const github = draft.github;
  const wrike = draft.wrike;
  const generated = useMemo(() => assemble(draft, suffix), [draft, suffix]);
  const conflict = others.some(other => overlaps(draft, other));
  const invalid = conflict || !validRoutes(draft) || draft.project !== root ||
    !/^origin\/[a-zA-Z0-9_.\/-]+$/.test(draft.baseRef) || draft.baseRef.includes("..") ||
    (!!github.repository && !/^[\w.-]+\/[\w.-]+$/.test(github.repository)) ||
    !/^(?:www|app-eu|app-us|app-us2|app-ap|app-au|app-ca|app-eu2)\.wrike\.com$/.test(wrike.host) ||
    [github, wrike].some(s => !Number.isInteger(s.pollMinutes) || s.pollMinutes < 0 || s.pollMinutes > 10080);
  if (source !== undefined && !configFrom(source)) return <p role="alert">An unmanaged file uses the reserved name {workflowFile(suffix)}. Review it in Workflows before continuing.</p>;
  if (baseline !== source) return <div role="alert">
    The definition changed. Copy any local edits before loading the host version.
    <details><summary>Local configuration</summary>
      <textarea rows={8} readOnly value={JSON.stringify(draft, null, 2)} aria-label="Unsaved configuration"/>
    </details>
    <button className="dc-subtle" onClick={() => {
      setBaseline(source);
      set((source && configFrom(source)) || { ...defaults, project: root });
      permitOverwrite(false);
      setConfirm(false);
      refresh();
    }}>Discard local edits and reload</button>
  </div>;
  const old = source && configFrom(source);
  const modified = !!old && source !== assemble(old, suffix);
  async function apply(deleting: boolean) {
    if (busy || !allowed || baseline !== source || (modified && !overwrite) || (!deleting && invalid)) return;
    setBusy(true);
    try {
      // An editor on another client can change this project or claim the
      // same source. Refetch before using the stock last-writer-wins RPC.
      const query = serverEnvironment.workflowDefinition({ environmentId: id, input: {} });
      appAtomRegistry.refresh(query);
      const latest = await Effect.runPromise(AtomRegistry.getResult(appAtomRegistry, query,
        { suspendOnWaiting: true }).pipe(Effect.timeout("10 seconds"), Effect.orElseSucceed(() => null)));
      if (!latest || latest.single || latest.revision !== revision ||
          latest.files.find(f => f.name === workflowFile(suffix))?.source !== baseline ||
          (!deleting && latest.files.some(f => {
            const other = f.name !== workflowFile(suffix) && configFrom(f.source);
            return !!other && overlaps(draft, other);
          }))) {
        report("Definitions changed or could not be verified. Review the host version before retrying.");
        setConfirm(false);
        permitOverwrite(false);
        return;
      }
      const change = deleting ? await remove({ environmentId: id, input: { name: workflowFile(suffix) } })
        : await save({ environmentId: id, input: { name: workflowFile(suffix), source: generated } });
      if (change._tag !== "Success") { report("No confirmation from the host. Reload definitions and review the installed source before retrying."); refresh(); return; }
      if (change.value.changed) setBaseline(deleting ? undefined : generated);
      report(change.value.problems.map(p => p.message).join("\n") ||
        (!change.value.changed ? "The host made no changes." : deleting ? "Workflows removed. Stored credentials remain until removed separately." : "Workflows saved. Check Jobs for the active definitions."));
      setConfirm(false);
      permitOverwrite(false);
      refresh();
    } finally { setBusy(false); }
  }
  return <>
    {conflict && <p role="alert">Another project on this host owns that GitHub repository or Wrike inbox. Use distinct direct folder IDs in every Wrike project.</p>}
    {!validRoutes(draft) && <p role="alert">Use distinct target branches or folder IDs, without spaces. A blank Wrike folder must be the only rule.</p>}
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
        <ChannelRoutes id={id} projectId={projectId} initialRoom={initialRoom} cwd={scratch?.workspaceRoot}
          service={service} routes={draft[service].routes ?? []}
          update={routes => set({ ...draft, [service]: { ...draft[service], routes } })}/>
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

function Definitions({ id, projectId, roomId }: Target & { id: EnvironmentId }) {
  const query = useEnvironmentQuery(serverEnvironment.workflowDefinition({ environmentId: id, input: {} }));
  const files = query.data;
  const projects = useProjects().filter(p => p.environmentId === id && !p.archivedAt && !p.isScratch);
  const [choice, choose] = useState(projectId);
  const project = projects.find(p => p.id === choice);
  const initialRoom = project && project.id === projectId ? roomId ?? "" : "";
  const suffix = project ? projectSuffix(project.id) : "";
  const other = files?.files.find(f => !f.name.startsWith("discode-managed--") &&
    (f.name.startsWith("discode-") || f.workflows.some(w => w.startsWith("discode-"))));
  const source = files?.files.find(f => f.name === workflowFile(suffix))?.source;
  const others = files?.files.flatMap(f => {
    const config = f.name !== workflowFile(suffix) && configFrom(f.source);
    return config ? [config] : [];
  }) ?? [];
  return <>
    <label>Automation project
      <select value={project?.id ?? ""} onChange={e => choose(projects.find(p => p.id === e.target.value)?.id)}>
        {!project && <option value="">Choose a registered repository</option>}
        {projects.map(p => <option key={p.id} value={p.id}>
          {p.title} · {p.workspaceRoot}{files?.files.some(f => f.name === workflowFile(projectSuffix(p.id))) ? " · installed" : ""}
        </option>)}
      </select>
    </label>
    <Credentials id={id} projectId={project?.id} />
    {project && <button className="dc-subtle" onClick={() => window.dispatchEvent(new CustomEvent("discode:jobs", {
      detail: { environmentId: id, projectId: project.id, roomId: initialRoom || undefined },
    }))}>Open Jobs for {project.title}</button>}
    {query.error && <p role="alert">{query.error}</p>}
    {!files ? <button className="dc-subtle" onClick={query.refresh}>Read definitions again</button>
      : files.single ? <p>This host is configured for a single workflow file. Switch to a workflows directory first.</p>
      : other ? <p>Found {other.name}. Move the manually installed Discode workflows aside before installing the managed version.</p>
      : project && <Editor key={project.id} projectId={project.id} revision={files.revision} initialRoom={initialRoom} root={project.workspaceRoot} others={others} suffix={suffix} id={id} source={source} refresh={query.refresh}/>}
  </>;
}

function Host({ id, ...target }: Target & { id: EnvironmentId }) {
  const enabled = useWorkflowEnvironmentIds();
  const update = useUpdateEnvironmentSettings(id);
  if (enabled.includes(id)) return <Definitions id={id} {...target}/>;
  return <button className="dc-primary" onClick={() => update({ workflowsEnabled: true })}>Enable T3 Workflows on this machine</button>;
}

export default function Integrations(props: Target & { close: () => void }) {
  const { shownTarget } = useShownThreadRouteTarget();
  const connected = useConnectedEnvironmentIds();
  const { environments } = useEnvironments();
  const active = useQuietThreadShell(shownTarget?.kind === "server" ? shownTarget.threadRef : null);
  const channel = useActiveChannel();
  const initial = props.environmentId ?? channel?.ref.environmentId ?? active?.environmentId;
  const activeProject = channel?.ref.environmentId === initial ? channel?.ref.projectId
    : active?.environmentId === initial ? active?.projectId : undefined;
  const [id, select] = useState(initial ?? connected[0]);
  const projectId = id === initial ? props.projectId ?? activeProject : undefined;
  const room = props.roomId ?? (channel?.ref.environmentId === id && channel?.ref.projectId === projectId
    ? channel?.roomId : undefined);
  return <>
    <label>Automation host
      <select value={id ?? ""} onChange={e => select(connected.find(key => key === e.target.value))}>
        <option value="">Choose a machine</option>
        {environments.map(h => <option key={h.environmentId} value={h.environmentId} disabled={!connected.includes(h.environmentId)}>{h.label}</option>)}
      </select>
    </label>
    {id && connected.includes(id) && <Host key={id} id={id} projectId={projectId} roomId={id === initial ? room : undefined}/>}
  </>;
}
