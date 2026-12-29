import { threadRuntimeIsActive, type EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { AuthSettingsWriteScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ProjectScript } from "@t3tools/contracts/project";
import { resolveProjectScripts } from "@t3tools/shared/projectScripts";
import { useState } from "react";
import { useProjectScriptSettings } from "../components/settings/useProjectScriptSettings";
import { useShownThreadRouteTarget } from "../hooks/useShownThreadRouteTarget";
import { useProjects, useQuietThreadShell, useQuietThreadShells } from "../state/entities";
import { useConnectedEnvironmentIds, useEnvironments } from "../state/environments";
import { useEnvironmentScope } from "../state/session";
import { useHostActions } from "./hostActions";
import { TerminalTarget } from "./TerminalTarget";
import cleanupScript from "../../../../discode/cleanup/settle.mjs?raw";

const actionName = "Discode cleanup";
const outputs = ["node_modules", ".next", ".nuxt", ".turbo", ".vite", ".parcel-cache", ".nextjs",
  ".svelte-kit", ".angular", ".gradle", ".pytest_cache", "__pycache__", "dist", "build", "target", "coverage"];
const keyOf = (project: EnvironmentProject) => JSON.stringify([project.environmentId, project.id]);
const original = {
  path: "", folders: ["node_modules", ".next"], mode: "recursive", parent: "",
  purge: false, drop: false, base: "main", prefix: "t3/", auto: false,
};

// Accept only commands emitted by this editor, including earlier single-folder actions.
// Never import an arbitrary shell command as editable executable fragments.
function readChoice(script?: ProjectScript) {
  if (!script) return original;
  const match = script.command.match(/^node "([^"]*\/settle\.mjs)"((?: (?:"--managed-root=[^"]+"|[a-zA-Z0-9._@/=-]+))*)$/);
  if (!match || script.runOnWorktreeCreate || script.stopOnSettle || script.previewUrl) return null;
  const args = (match[2] ?? "").replace(/ "--managed-root=[^"]+"/g, "").split(" ").filter(Boolean);
  const options = args.filter((a) => a.startsWith("--"));
  if (options.some((arg) => !["--apply", "--purge-worktree", "--recursive", "--repo-ignored",
    "--delete-merged-branch"].includes(arg) && !/^--(?:base|prefix)=/.test(arg))) return null;
  const paths = args.filter((arg) => !arg.startsWith("--"));
  const parents = new Set(paths.map((name) => name.slice(0, Math.max(0, name.lastIndexOf("/")))));
  const folders = paths.map((name) => name.slice(name.lastIndexOf("/") + 1));
  const mode = options.includes("--repo-ignored") ? "ignored" : options.includes("--recursive") ? "recursive" : "exact";
  const auto = options.includes("--apply");
  if (auto !== Boolean(script.runOnSettle) || parents.size > 1 || folders.some((name) => !outputs.includes(name)) ||
    (mode === "recursive" && paths.some((p) => p.includes("/"))) || (mode === "ignored" && paths.length)) return null;
  return {
    path: match[1]!, folders, mode, parent: [...parents][0] ?? "", auto,
    purge: options.includes("--purge-worktree"), drop: options.includes("--delete-merged-branch"),
    base: options.find((s) => s.startsWith("--base="))?.slice(7) ?? original.base,
    prefix: options.find((s) => s.startsWith("--prefix="))?.slice(9) ?? original.prefix,
  };
}

function ProjectCleanup({ project, close }: { project: EnvironmentProject; close: () => void }) {
  const { environmentId } = project;
  const launch = useHostActions(environmentId, project.id);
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
  const saved = readChoice(existing);
  const revision = JSON.stringify(existing ?? null);
  const [loaded, setLoaded] = useState(revision);
  const [draft, setDraft] = useState(saved ?? original);
  const { path, folders, mode, parent, purge, drop, base, prefix, auto } = draft;
  const [confirmation, setConfirmation] = useState("");
  const [message, setMessage] = useState("");
  const [removing, setRemoving] = useState(false);
  const update = (changes: Partial<typeof original>) => {
    setDraft((d) => ({ ...d, ...changes }));
    setConfirmation("");
    setMessage("");
    setRemoving(false);
  };
  const linked = new Map<string, { count: number; active: boolean }>();
  const threads = useQuietThreadShells();
  for (const thread of threads) {
    if (thread.environmentId !== environmentId || thread.projectId !== project.id || !thread.worktreePath) continue;
    const state = linked.get(thread.worktreePath) ?? { count: 0, active: false };
    state.count++;
    state.active ||= threadRuntimeIsActive(thread.runtime) || Boolean(thread.pendingBackgroundTasks?.length) ||
      thread.hasPendingApprovals || thread.hasPendingUserInput || thread.settledOverride !== "settled";
    linked.set(thread.worktreePath, state);
  }
  // Project actions run under the host's shell. Reject metacharacters and quote
  // only plain absolute paths. Direct terminal preview sends data as argv instead.
  const roots = [...new Set([config?.settings.worktreesDirectory ?? "",
    ...(config?.settings.previousWorktreesDirectories ?? [])].filter(Boolean).map((p) => p.replaceAll("\\", "/")))];
  const safePath = (name: string) => /^(?:[a-zA-Z]:|~)?\/[a-zA-Z0-9_ ./-]+$/.test(name) &&
    !name.split("/").includes("..");
  const pathValid = !path.startsWith("~") && safePath(path) && path.endsWith("/settle.mjs");
  const rootsValid = roots.every(safePath);
  const parentValid = mode !== "exact" || !parent || parent.split("/").every((part) =>
    /^[a-zA-Z0-9_@-][a-zA-Z0-9_.@-]*$/.test(part) && !part.endsWith(".") && !outputs.includes(part));
  const refsValid = !drop || (purge && /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(base) &&
    /^[A-Za-z0-9_][A-Za-z0-9_-]*\/$/.test(prefix) && !/^(main|master|production|develop|release|stable|trunk)\//i.test(prefix));
  const broad = mode === "ignored";
  const valid = parentValid && refsValid && rootsValid && (purge || broad || folders.length > 0);
  const args = [
    ...(mode === "recursive" ? ["--recursive"] : []),
    ...(broad ? ["--repo-ignored"] : folders.map((name) => mode === "exact" && parent ? parent + "/" + name : name)),
    ...roots.map((root) => "--managed-root=" + root),
    ...(purge ? ["--purge-worktree"] : []),
    ...(purge && drop ? ["--delete-merged-branch", "--base=" + base, "--prefix=" + prefix] : []),
  ];
  const command = ['node "' + path + '"',
    ...args.map((arg) => arg.startsWith("--managed-root=") ? '"' + arg + '"' : arg),
    ...(auto ? ["--apply"] : []),
  ].join(" ");
  const confirmationText = (broad ? "IGNORED FILES + " : "") +
    (drop ? "DELETE MERGED BRANCHES" : purge ? "REMOVE WORKTREES" : "CLEAN OUTPUTS");
  const authorized = !auto || (!conflict && confirmation === confirmationText);
  const stale = loaded !== revision;
  const disabled = !canEdit || saving || launch.busy || !saved || stale;
  const write = async (remove: boolean) => {
    if (disabled || (!remove && (!valid || !pathValid || !authorized))) return;
    setMessage("");
    try {
      const result = remove && existing
        ? await persist((current) => current.filter((script) => script.id !== existing.id))
        : await submit(existing?.id ?? null, {
          name: actionName, command, icon: "build", runOnWorktreeCreate: false,
          runOnSettle: auto, waitForSetup: false, previewUrl: null, autoOpenPreview: false,
        });
      if (result._tag === "Failure") {
        setMessage("Could not save this project action. Check the host and reload the saved action.");
        return;
      }
      setMessage(remove ? "Action removed." : auto ? "Cleanup enabled for future settlements." :
        "Saved. Run Discode cleanup from a linked checkout’s project actions to see a manual preview.");
      setConfirmation("");
      setRemoving(false);
    } catch { setMessage("Unable to save. Reconnect to the host and retry."); }
  };
  return (
    <>
      <small>{project.workspaceRoot} · {host?.label}</small>
      <TerminalTarget id={environmentId} projectId={project.id} />
      <details className="dc-box">
        <summary>Install the cleanup helper on this host</summary>
        <p>Create {helperPath} in a new terminal. Requires Git, Node.js 22.13+ and the T3 CLI. To upgrade, first move your previous helper to a backup outside the checkout.</p>
        <details><summary>Review script</summary><pre className="dc-code">{cleanupScript}</pre></details>
        <button className="dc-subtle" disabled={!!launch.disabled || launch.busy || !connected} onClick={async () => {
          if (await launch.installCleanup(cleanupScript)) update({ path: helperPath });
        }}>Install on {host?.label}</button>
      </details>
      {existing && <div className="dc-box">
        <strong>{existing.runOnSettle ? "On settlement" : "Manual action"} · Current command</strong>
        <code>{existing.command}</code>
        {!saved ? <p role="alert">This name belongs to another action. Edit or rename it in project settings.</p> :
          <div className="dc-line dc-wrap">
            <button className="dc-subtle" disabled={disabled}
              onClick={() => removing ? void write(true) : setRemoving(true)}>
              {removing ? "Confirm removal" : "Remove action"}
            </button>
            {removing && <button className="dc-subtle" onClick={() => setRemoving(false)}>Cancel</button>}
          </div>}
      </div>}
      {stale && <p role="status">The saved action changed. Reload it before editing again.</p>}
      <button className="dc-subtle" disabled={saving || !saved} onClick={() => {
        setLoaded(revision);
        update(saved ?? original);
      }}>Reload saved action</button>
      <fieldset className="dc-box" disabled={saving || stale || launch.busy}>
        <legend>Cleanup policy</legend>
        <label>Absolute helper path on {host?.label}
          <input value={path} placeholder="C:/Tools/discode/settle.mjs" maxLength={500}
            onChange={(e) => update({ path: e.target.value.replaceAll("\\", "/") })} />
        </label>
        {path && !pathValid && <small>Use an absolute path ending in settle.mjs with letters, digits, spaces, periods, underscores or hyphens.</small>}
        {!rootsValid && <p role="alert">Unsupported worktree path in host settings. Review the host’s current and previous worktree locations.</p>}
        <label>Discover ignored outputs
          <select value={mode} onChange={(e) => update({ mode: e.target.value })}>
            <option value="recursive">Selected folder names across the repository</option>
            <option value="exact">Selected folders under one parent</option>
            <option value="ignored">All eligible paths ignored by repository .gitignore files</option>
          </select>
        </label>
        {broad ? <p role="alert">Repository rules can also ignore personal files. Review every target. This mode includes files outside build directories and follows future changes to committed ignore rules.</p> : <>
          <div className="dc-line dc-wrap">
            <button className="dc-subtle" onClick={() => update({ folders: ["node_modules"] })}>Dependencies only</button>
            <button className="dc-subtle" onClick={() => update({ folders: outputs })}>Dependencies and builds</button>
            <button className="dc-subtle" onClick={() => update({ folders: [] })}>Clear selection</button>
          </div>
          <div className="dc-line dc-wrap">
            {outputs.map((name) => <button key={name} className="dc-subtle" aria-pressed={folders.includes(name)}
              onClick={() => update({ folders: folders.includes(name) ? folders.filter((p) => p !== name) : [...folders, name] })}>
              {name}
            </button>)}
          </div>
          {mode === "exact" && <label>Parent folder relative to the checkout
            <input placeholder="Leave empty for the root, or enter apps/web" value={parent}
              onChange={(e) => update({ parent: e.target.value.replaceAll("\\", "/") })} />
          </label>}
          {!parentValid && <small>Enter a relative directory without spaces or parent traversal.</small>}
        </>}
        <label>After cleaning outputs
          <select value={purge ? "purge" : "keep"} onChange={(e) => update({ purge: e.target.value === "purge", drop: false })}>
            <option value="keep">Keep checkout and branch</option>
            <option value="purge">Remove clean linked checkout</option>
          </select>
        </label>
        {purge && <>
          <p>Other local files, including retained ignored files, block checkout removal. A reopened chat may need a new worktree.</p>
          <label>Local branch
            <select value={drop ? "delete" : "keep"} onChange={(e) => update({ drop: e.target.value === "delete" })}>
              <option value="keep">Keep the branch</option>
              <option value="delete">Delete fully merged disposable branches</option>
            </select>
          </label>
          {drop && <>
            <div className="dc-line">
              <label>Default base branch<input value={base} onChange={(e) => update({ base: e.target.value })} /></label>
              <label>Disposable prefix<input value={prefix} onChange={(e) => update({ prefix: e.target.value })} /></label>
            </div>
            <p>The project must have this default base checked out. Only a local branch under the prefix and merged into the base can be deleted. Remote branches stay intact.</p>
            {!refsValid && <small>Use a simple base name and a dedicated prefix ending with /, e.g. t3/.</small>}
          </>}
        </>}
        <label>Operation
          <select value={auto ? "auto" : "preview"} onChange={(e) => update({ auto: e.target.value === "auto" })}>
            <option value="preview">Manual preview only</option>
            <option value="auto">Apply on every settlement</option>
          </select>
        </label>
      </fieldset>
      <div className="dc-box">
        <strong>Preview · {linked.size} visible paths</strong>
        <small>Scan the project’s registered worktrees with the installed helper. The new terminal shows paths, retained entries and estimated sizes. The host checks exclusive ownership and idle state again before applying.</small>
        <div className="dc-list">{[...linked].map(([folder, state]) => <small key={folder}>
          {state.count > 1 ? "Shared" : state.active ? "Open or busy" : "Settled"} · {state.count} chats · {folder}
        </small>)}</div>
        <button className="dc-subtle" disabled={!valid || !connected || Boolean(launch.disabled) || launch.busy || saving}
          onClick={async () => {
            if (await launch.previewCleanup(project.workspaceRoot, args)) setMessage("Preview finished. Review the terminal before enabling cleanup.");
          }}>Preview all worktrees on {host?.label}</button>
        <small role="status">{launch.disabled || launch.message}</small>
      </div>
      {valid && pathValid && <code className="dc-box">{command}</code>}
      {auto && conflict && <p role="alert">“{conflict.name}” already runs on settlement. Resolve that action first.</p>}
      {auto && !conflict && <label>Preview first. Confirm all selected outputs are disposable. This affects each eligible worktree in this project, including future ones. Type {confirmationText} to enable permanent deletion.
        <input autoComplete="off" value={confirmation} onChange={(e) => setConfirmation(e.target.value)} />
      </label>}
      {!canEdit && <p>Connect to a host that supports project overrides with permission to edit settings.</p>}
      <div className="dc-line dc-wrap">
        <button className="dc-primary" disabled={!valid || !pathValid || !authorized || disabled}
          onClick={() => void write(false)}>
          {existing ? "Replace with " : "Save "}{auto ? "automatic cleanup" : "manual preview"}
        </button>
        <button className="dc-subtle" onClick={close}>Close</button>
      </div>
      {message && <p role="status">{message}</p>}
    </>
  );
}

export default function CleanupPanel({ close, environmentId, projectId }: {
  close: () => void;
  environmentId?: EnvironmentId | undefined;
  projectId?: ProjectId | undefined;
}) {
  const projects = useProjects().filter((project) => !project.isScratch);
  const { environments } = useEnvironments();
  const { shownTarget } = useShownThreadRouteTarget();
  const thread = useQuietThreadShell(shownTarget?.kind === "server" ? shownTarget.threadRef : null);
  const requestedHost = environmentId ?? thread?.environmentId;
  const requestedProject = projectId ?? (thread?.environmentId === requestedHost ? thread?.projectId : undefined);
  const current = projects.find((p) => p.environmentId === requestedHost && p.id === requestedProject);
  const [manual, setManual] = useState<string>();
  const key = manual ?? (current ? keyOf(current) : "");
  const selected = projects.find((p) => keyOf(p) === key);
  return (
    <div className="dc-panel">
      <label>Project action on this host
        <select value={key} onChange={(e) => setManual(e.target.value)}>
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
