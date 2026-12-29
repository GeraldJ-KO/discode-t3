import { threadRuntimeIsActive, type EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { AuthSettingsWriteScope } from "@t3tools/contracts/auth";
import { resolveProjectScripts } from "@t3tools/shared/projectScripts";
import { useState } from "react";
import { useProjectScriptSettings } from "../components/settings/useProjectScriptSettings";
import { useShownThreadRouteTarget } from "../hooks/useShownThreadRouteTarget";
import { useProjects, useQuietThreadShell, useQuietThreadShells } from "../state/entities";
import { useConnectedEnvironmentIds, useEnvironments } from "../state/environments";
import { useEnvironmentScope } from "../state/session";

import { useHostActions } from "./hostActions";
import cleanupScript from "../../../../discode/cleanup/settle.mjs?raw";

const actionName = "Discode cleanup";
const outputs = ["node_modules", ".next", ".nuxt", ".turbo", ".vite", ".parcel-cache", ".nextjs", ".svelte-kit", ".angular", ".gradle", ".pytest_cache", "__pycache__", "dist", "build", "target", "coverage"];
const keyOf = (project: EnvironmentProject) => JSON.stringify([project.environmentId, project.id]);

function ProjectCleanup({ project, close }: { project: EnvironmentProject; close: () => void }) {
  const { environmentId } = project;
  const launch = useHostActions(environmentId);
  const helperPath = launch.home.replaceAll("\\", "/") + "/discode-tools/settle.mjs";
  const { environments } = useEnvironments();
  const host = environments.find((entry) => entry.environmentId === environmentId);
  const connected = useConnectedEnvironmentIds().includes(environmentId);
  const scope = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const config = host?.serverConfig;
  const scripts = config ? resolveProjectScripts(config.settings, project) : [];
  const existing = scripts.find((script) => script.name === actionName);
  const conflict = scripts.find((script) => script.runOnSettle && script.id !== existing?.id);
  const { saving, persist, submit } = useProjectScriptSettings(config ? [{
    project, environmentId, settings: config.settings, keybindings: config.keybindings,
  }] : []);
  const canEdit = connected && config?.environment.capabilities.projectSettingsOverrides === true && scope;
  const [path, setPath] = useState(() => existing?.command.match(/^node "([^"]+\/settle\.mjs)"/)?.[1] ?? "");
  const [folders, setFolders] = useState(["node_modules", ".next"]);
  const [parent, setParent] = useState("");
  const [purge, setPurge] = useState(false);
  const [drop, setDrop] = useState(false);
  const [base, setBase] = useState("main");
  const [prefix, setPrefix] = useState("t3/");
  const [auto, setAuto] = useState(false);
  const [confirmation, setConfirmation] = useState("");
  const [message, setMessage] = useState("");
  const [removing, setRemoving] = useState(false);
  const threads = useQuietThreadShells();
  const linked = new Map<string, { count: number; active: boolean }>();
  for (const thread of threads) {
    if (thread.environmentId !== environmentId || thread.projectId !== project.id || !thread.worktreePath) continue;
    const state = linked.get(thread.worktreePath) ?? { count: 0, active: false };
    state.count++;
    state.active ||= threadRuntimeIsActive(thread.runtime) || Boolean(thread.pendingBackgroundTasks?.length) ||
      (!thread.archivedAt && thread.settledOverride !== "settled");
    linked.set(thread.worktreePath, state);
  }
  const selected = folders.map((name) => parent ? parent + "/" + name : name);
  // Project actions are interpreted by the host's login shell. Admit only
  // literal path components and ref names that survive the supported shells.
  const pathValid = /^(?:[a-zA-Z]:)?\/(?:[a-zA-Z0-9_ .-]+\/)*settle\.mjs$/.test(path) &&
    !path.split("/").includes("..");
  const parentValid = !parent || parent.split("/").every((part) =>
    /^[a-zA-Z0-9_@-][a-zA-Z0-9_.@-]*$/.test(part) && !part.endsWith(".") && !outputs.includes(part));
  const refsValid = !drop || (/^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(base) &&
    /^[A-Za-z0-9_][A-Za-z0-9_-]*\/$/.test(prefix) && !/^(main|master|production|develop|release|stable|trunk)\//i.test(prefix));
  const valid = pathValid && parentValid && refsValid && (purge || selected.length > 0);
  const command = [
    'node "' + path + '"', ...selected,
    ...(purge ? ["--purge-worktree"] : []),
    ...(purge && drop ? ["--delete-merged-branch", "--base=" + base, "--prefix=" + prefix] : []),
    ...(auto ? ["--apply"] : []),
  ].join(" ");
  const confirmationText = drop ? "DELETE MERGED BRANCHES" : purge ? "REMOVE WORKTREES" : "CLEAN OUTPUTS";
  const authorized = !auto || (!conflict && confirmation === confirmationText);
  const foreign = existing && (!/^node "[^"]+\/settle\.mjs"/.test(existing.command) || existing.runOnWorktreeCreate);
  const write = async (remove: boolean) => {
    if (!canEdit || saving || foreign || (!remove && (!valid || !authorized))) return;
    setMessage("");
    try {
      const result = remove && existing
        ? await persist((current) => current.filter((script) => script.id !== existing.id))
        : await submit(existing?.id ?? null, {
          name: actionName, command, icon: "build", runOnWorktreeCreate: false,
          runOnSettle: auto, waitForSetup: false, previewUrl: null, autoOpenPreview: false,
        });
      if (result._tag === "Failure") {
        setMessage("Could not save this project action. Review the host settings.");
        return;
      }
      setMessage(remove ? "Action removed." : auto ? "Cleanup enabled for future settlements." :
        "Saved. In a linked worktree, run Discode cleanup from project actions to see the host preview.");
      setConfirmation("");
      setRemoving(false);
    } catch { setMessage("Unable to save. Reconnect to the host and retry."); }
  };
  return (
    <>
      <small>{project.workspaceRoot} · {host?.label}</small>
      <details className="dc-box">
        <summary>Install the cleanup helper on this host</summary>
        <p>Create {helperPath} using Node in a new terminal. Existing files will never be overwritten.
          Check its output before saving the action. Apply mode requires the T3 CLI on this host.</p>
        <details><summary>Review script</summary><pre className="dc-code">{cleanupScript}</pre></details>
        <button className="dc-subtle" disabled={!!launch.disabled || launch.busy} onClick={async () => {
          if (await launch.installCleanup(cleanupScript)) setPath(helperPath);
        }}>Install on {host?.label}</button>
        <small role="status">{launch.disabled || launch.message}</small>
      </details>
      {existing && <div className="dc-box">
        <strong>{existing.runOnSettle ? "On settlement" : "Manual action"} · Current command</strong>
        <code>{existing.command}</code>
        {foreign ? <p role="alert">This action name is already in use. Rename it in project settings first.</p> :
          <div className="dc-line dc-wrap">
            <button className="dc-subtle" disabled={!canEdit || saving}
              onClick={() => removing ? void write(true) : setRemoving(true)}>
              {removing ? "Confirm removal" : "Remove action"}
            </button>
            {removing && <button className="dc-subtle" onClick={() => setRemoving(false)}>Cancel</button>}
          </div>}
      </div>}
      <fieldset className="dc-box" disabled={saving} onChange={() => { setConfirmation(""); setMessage(""); }}>
        <legend>New configuration</legend>
        <label>Absolute helper path on {host?.label}
          <input value={path} placeholder="C:/Tools/discode/settle.mjs" maxLength={500}
            onChange={(e) => setPath(e.target.value.replaceAll("\\", "/"))} />
        </label>
        {path && !pathValid && <small>Use a full path ending in settle.mjs with letters, digits, spaces, periods, underscores or hyphens.</small>}
        <div>Disposable ignored folders</div>
        <div className="dc-line dc-wrap">
          {outputs.map((name) => <button key={name} className="dc-subtle" aria-pressed={folders.includes(name)}
            onClick={() => {
              setConfirmation("");
              setMessage("");
              setFolders(folders.includes(name) ? folders.filter((path) => path !== name) : [...folders, name]);
            }}>{name}</button>)}
        </div>
        <label>Parent folder relative to the checkout
          <input placeholder="Leave empty for the root, or enter apps/web" value={parent}
            onChange={(e) => setParent(e.target.value.replaceAll("\\", "/"))} />
        </label>
        {!parentValid && <small>Enter a relative directory without spaces or parent traversal.</small>}
        <label>After cleaning outputs
          <select value={purge ? "purge" : "keep"} onChange={(e) => {
            setPurge(e.target.value === "purge");
            setDrop(false);
          }}>
            <option value="keep">Keep checkout and branch</option>
            <option value="purge">Remove clean linked checkout</option>
          </select>
        </label>
        {purge && <>
          <p>Any other local files, including ignored files, block checkout removal. A reopened chat may need its worktree recreated.</p>
          <label>Local branch
            <select value={drop ? "delete" : "keep"} onChange={(e) => setDrop(e.target.value === "delete")}>
              <option value="keep">Keep the branch</option>
              <option value="delete">Delete fully merged disposable branches</option>
            </select>
          </label>
          {drop && <>
            <div className="dc-line">
              <label>Base branch<input value={base} onChange={(e) => setBase(e.target.value)} /></label>
              <label>Disposable prefix<input value={prefix} onChange={(e) => setPrefix(e.target.value)} /></label>
            </div>
            <p>The project must have this base checked out. Only a local branch with this prefix and a tip reachable from the base can be deleted. No remote branches change.</p>
            {!refsValid && <small>Use a simple base name and a dedicated prefix ending with /, e.g. t3/.</small>}
          </>}
        </>}
        <label>Operation
          <select value={auto ? "auto" : "preview"} onChange={(e) => setAuto(e.target.value === "auto")}>
            <option value="preview">Manual preview only</option>
            <option value="auto">Apply on every settlement</option>
          </select>
        </label>
      </fieldset>
      <details className="dc-box">
        <summary>Checkout overview · {linked.size} visible paths</summary>
        <p>This snapshot only shows loaded threads. Run the manual preview in a checkout for Git and file checks.</p>
        <div className="dc-list">{[...linked].map(([folder, state]) => <small key={folder}>
          {state.active ? "Open or busy" : "Settled"} · {state.count} chats · {folder}
        </small>)}</div>
      </details>
      {valid && <code className="dc-box">{command}</code>}
      {auto && conflict && <p role="alert">“{conflict.name}” already runs on settlement. Resolve that action first.</p>}
      {auto && !conflict && <label>Run the manual preview first. Confirm all selected folders are disposable. This affects every matching worktree in this project, including future ones. Type {confirmationText} to enable permanent deletion.
        <input autoComplete="off" value={confirmation} onChange={(e) => setConfirmation(e.target.value)} />
      </label>}
      {!canEdit && <p>Connect to a host that supports project overrides with permission to edit settings.</p>}
      <div className="dc-line dc-wrap">
        <button className="dc-primary" disabled={!valid || !authorized || !canEdit || saving || Boolean(foreign)}
          onClick={() => void write(false)}>
          {existing ? "Replace with " : "Save "}{auto ? "automatic cleanup" : "manual preview"}
        </button>
        <button className="dc-subtle" onClick={close}>Close</button>
      </div>
      {message && <p role="status">{message}</p>}
    </>
  );
}

export default function CleanupPanel({ close }: { close: () => void }) {
  const projects = useProjects().filter((project) => !project.isScratch);
  const { environments } = useEnvironments();
  const { shownTarget } = useShownThreadRouteTarget();
  const thread = useQuietThreadShell(shownTarget?.kind === "server" ? shownTarget.threadRef : null);
  const current = thread && projects.find((p) => p.environmentId === thread.environmentId && p.id === thread.projectId);
  const [key, setKey] = useState(() => current ? keyOf(current) : "");
  const selected = projects.find((p) => keyOf(p) === key);
  return (
    <div className="dc-panel">
      <label>Project action on this host
        <select value={key} onChange={(e) => setKey(e.target.value)}>
          <option value="">Choose a project…</option>
          {projects.map((project) => <option key={keyOf(project)} value={keyOf(project)}>
            {project.title} · {environments.find((env) => env.environmentId === project.environmentId)?.label} · {project.workspaceRoot}
          </option>)}
        </select>
      </label>
      {selected && <ProjectCleanup key={key} project={selected} close={close} />}
    </div>
  );
}
