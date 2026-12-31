import { useGT } from "gt-react";
import { useNavigate } from "@tanstack/react-router";
import { scopedProjectKey } from "@t3tools/client-runtime/environment";
import { useProjectGroup, useAutomationHosts, recordHost } from "./projectHosts";
import { projectRepositoryOn } from "@t3tools/client-runtime/source-control-clients";
import JobStart from "./JobStart";
import { closeChannel, useActiveChannel } from "./directory";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Effect from "effect/Effect";
import { appAtomRegistry } from "../rpc/atomRegistry";

import { TerminalTarget } from "./TerminalTarget";
import { ChannelRoutes } from "./ChannelRoutes";
import { ReviewAuthors, validAuthors } from "./ReviewAuthors";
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
import {
  assemble,
  configFrom,
  defaults,
  projectSuffix,
  workflowFile,
  type IntegrationConfig,
} from "./workflowBundle";

function Credentials({
  id,
  projectId,
  reviews,
}: {
  reviews?: boolean | undefined;
  id: EnvironmentId;
  projectId: ProjectId | undefined;
}) {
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
  return (
    <details className="dc-box">
      <summary>Host credentials</summary>
      <p>
        Saved outside the checkout in ~/.config/discode/ for this host user. Saving replaces that
        file. A dedicated terminal in {host.thread ?? "the current chat"} will run Node to install
        or remove it. For trusted hosts only.
      </p>
      <fieldset className="dc-box" disabled={host.busy}>
        <TerminalTarget id={id} projectId={projectId} />
        {reviews ? (
          <strong>GitHub access token</strong>
        ) : (
          <select
            aria-label="Credential"
            value={name}
            onChange={(e) => {
              select(e.target.value as Credential);
              change("");
              confirm(false);
              setAction("");
              setUncertain(false);
            }}
          >
            <option value="github-token">GitHub access token</option>
            <option value="github-hook-secret">GitHub webhook secret</option>
            <option value="wrike-token">Wrike access token</option>
          </select>
        )}
        <input
          aria-label="Credential value"
          value={token}
          type="password"
          autoComplete="new-password"
          maxLength={4096}
          placeholder="Enter a new value"
          onChange={(e) => {
            change(e.target.value);
            confirm(false);
          }}
        />
        <div className="dc-line">
          <button
            className="dc-primary"
            disabled={!!host.disabled || !token.trim() || host.busy}
            onClick={() => void submit(token.trim())}
          >
            Save on {host.hostName}
          </button>
          <button
            className="dc-subtle"
            disabled={!!host.disabled || host.busy}
            onClick={() => {
              if (!remove) return confirm(true);
              void submit();
            }}
          >
            {remove ? "Confirm permanent removal" : "Remove"}
          </button>
        </div>
      </fieldset>
      {host.disabled && <p role="alert">{host.disabled}</p>}
      {action && (
        <p role="status">
          {action} · {host.message}
        </p>
      )}
      {uncertain && (
        <small>
          Check the terminal before trying again.{" "}
          {action.startsWith("Save")
            ? "Saving replaces the credential. Re-enter the value to retry."
            : "The credential may already be gone."}
        </small>
      )}
    </details>
  );
}

interface Target {
  reviews?: boolean | undefined;
  environmentId?: EnvironmentId | undefined;
  projectId?: ProjectId | undefined;
  roomId?: string | undefined;
}

function validRoutes(config: IntegrationConfig) {
  const wrike = config.wrike.routes ?? [];
  return (
    (["github", "wrike"] as const).every((service) => {
      const routes = config[service].routes ?? [];
      return (
        new Set(routes.map((r) => r.match)).size === routes.length &&
        routes.every((r) => !/\s/.test(r.match))
      );
    }) && wrike.every((r) => (!r.match && wrike.length === 1) || /^[\w-]+$/.test(r.match))
  );
}

function overlaps(config: IntegrationConfig, other: IntegrationConfig) {
  if (
    config.github.repository &&
    config.github.repository.toLowerCase() === other.github.repository.toLowerCase()
  )
    return true;
  if (!config.wrike.enabled || !other.wrike.enabled) return false;
  const ours = config.wrike.routes?.map((r) => r.match).filter(Boolean) ?? [];
  const theirs = other.wrike.routes?.map((r) => r.match).filter(Boolean) ?? [];
  return !ours.length || !theirs.length || ours.some((folder) => theirs.includes(folder));
}

function Editor({
  id,
  source,
  refresh,
  suffix,
  root,
  others,
  projectId,
  initialRoom,
  revision,
  reviews,
  repository,
}: {
  reviews?: boolean | undefined;
  repository: string;
  projectId: ProjectId;
  initialRoom: string;
  revision: number;
  id: EnvironmentId;
  source: string | undefined;
  refresh: () => void;
  suffix: string;
  root: string;
  others: readonly IntegrationConfig[];
}) {
  const gt = useGT();
  const projects = useProjects();
  const scratch = projects.find((p) => p.environmentId === id && p.isScratch && !p.archivedAt);
  const [baseline, setBaseline] = useState(source);
  const initialDraft = () => {
    const config = (source && configFrom(source)) || { ...defaults, project: root };
    return reviews && !config.github.repository
      ? { ...config, github: { ...config.github, repository } }
      : config;
  };
  const [draft, set] = useState<IntegrationConfig>(initialDraft);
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
  const here = { environmentId: id, projectId };
  const group = useProjectGroup(here);
  const hosts = useAutomationHosts(group?.projectKey ?? "", group?.memberProjectRefs ?? []);
  const { environments } = useEnvironments();
  const elsewhere = (service: "github" | "wrike") =>
    [...hosts.installed[service], hosts[service]].find(
      (ref) => ref && scopedProjectKey(ref) !== scopedProjectKey(here),
    );
  const owner = (github.repository && elsewhere("github")) || (wrike.enabled && elsewhere("wrike"));
  const ownerLabel =
    owner &&
    (environments.find((h) => h.environmentId === owner.environmentId)?.label ??
      owner.environmentId);
  const conflict = others.some((other) => overlaps(draft, other));
  const canDisableReviews = source && configFrom(source)?.github.repository;
  const invalid =
    hosts.pending ||
    !!owner ||
    !validAuthors(github.readyAuthors) ||
    !validAuthors(github.draftAuthors) ||
    (((reviews && !canDisableReviews) ||
      github.requireComment ||
      github.pollMinutes > 0 ||
      github.webhook) &&
      !github.repository) ||
    conflict ||
    !validRoutes(draft) ||
    draft.project !== root ||
    !/^origin\/[a-zA-Z0-9_.\/-]+$/.test(draft.baseRef) ||
    draft.baseRef.includes("..") ||
    (!!github.repository && !/^[\w.-]+\/[\w.-]+$/.test(github.repository)) ||
    !/^(?:www|app-eu|app-us|app-us2|app-ap|app-au|app-ca|app-eu2)\.wrike\.com$/.test(wrike.host) ||
    [github, wrike].some(
      (s) => !Number.isInteger(s.pollMinutes) || s.pollMinutes < 0 || s.pollMinutes > 10080,
    );
  if (source !== undefined && !configFrom(source))
    return (
      <p role="alert">
        An unmanaged file uses the reserved name {workflowFile(suffix)}. Review it in Workflows
        before continuing.
      </p>
    );
  if (baseline !== source)
    return (
      <div role="alert">
        The definition changed. Copy any local edits before loading the host version.
        <details>
          <summary>Local configuration</summary>
          <textarea
            rows={8}
            readOnly
            value={JSON.stringify(draft, null, 2)}
            aria-label="Unsaved configuration"
          />
        </details>
        <button
          className="dc-subtle"
          onClick={() => {
            setBaseline(source);
            set(initialDraft());
            permitOverwrite(false);
            setConfirm(false);
            refresh();
          }}
        >
          Discard local edits and reload
        </button>
      </div>
    );
  const old = source && configFrom(source);
  const modified = !!old && source !== assemble(old, suffix);
  async function apply(deleting: boolean) {
    if (
      busy ||
      !allowed ||
      baseline !== source ||
      (modified && !overwrite) ||
      (!deleting && invalid)
    )
      return;
    setBusy(true);
    try {
      // An editor on another client can change this project or claim the
      // same source. Refetch before using the stock last-writer-wins RPC.
      const query = serverEnvironment.workflowDefinition({ environmentId: id, input: {} });
      appAtomRegistry.refresh(query);
      const latest = await Effect.runPromise(
        AtomRegistry.getResult(appAtomRegistry, query, { suspendOnWaiting: true }).pipe(
          Effect.timeout("10 seconds"),
          Effect.orElseSucceed(() => null),
        ),
      );
      if (
        !latest ||
        latest.single ||
        latest.revision !== revision ||
        latest.files.find((f) => f.name === workflowFile(suffix))?.source !== baseline ||
        (!deleting &&
          latest.files.some((f) => {
            const other = f.name !== workflowFile(suffix) && configFrom(f.source);
            return !!other && overlaps(draft, other);
          }))
      ) {
        report(
          "Definitions changed or could not be verified. Review the host version before retrying.",
        );
        setConfirm(false);
        permitOverwrite(false);
        return;
      }
      const change = deleting
        ? await remove({ environmentId: id, input: { name: workflowFile(suffix) } })
        : await save({
            environmentId: id,
            input: { name: workflowFile(suffix), source: generated },
          });
      if (change._tag !== "Success") {
        report(
          "No confirmation from the host. Reload definitions and review the installed source before retrying.",
        );
        refresh();
        return;
      }
      if (!change.value.problems.length && change.value.changed && group) {
        recordHost(group.projectKey, "github", here, !deleting && !!github.repository);
        recordHost(group.projectKey, "wrike", here, !deleting && wrike.enabled);
      }
      if (change.value.changed) setBaseline(deleting ? undefined : generated);
      report(
        change.value.problems.map((p) => p.message).join("\n") ||
          (!change.value.changed
            ? "The host made no changes."
            : deleting
              ? "Workflows removed. Stored credentials remain until removed separately."
              : reviews
                ? gt`Review settings saved.`
                : "Workflows saved. Check Jobs for the active definitions."),
      );
      setConfirm(false);
      permitOverwrite(false);
      refresh();
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      {ownerLabel && (
        <p role="alert">{gt`This automation is already configured on ${{ host: ownerLabel }}. Disable it there before enabling it here.`}</p>
      )}
      {conflict && (
        <p role="alert">
          Another project on this host owns that GitHub repository or Wrike inbox. Use distinct
          direct folder IDs in every Wrike project.
        </p>
      )}
      {!validRoutes(draft) && (
        <p role="alert">
          Use distinct target branches or folder IDs, without spaces. A blank Wrike folder must be
          the only rule.
        </p>
      )}
      {draft.project !== root && (
        <p role="alert">This project moved. Remove its old installation and install it again.</p>
      )}
      {!reviews && (
        <label>
          Base branch{" "}
          <input
            value={draft.baseRef}
            onChange={(e) => set({ ...draft, baseRef: e.target.value })}
          />
        </label>
      )}
      <div className={reviews ? "dc-panel" : "dc-columns"}>
        {(reviews ? (["github"] as const) : (["github", "wrike"] as const)).map((service) => (
          <div className="dc-box" key={service}>
            <strong>{service === "github" ? "GitHub reviews" : "Wrike tickets"}</strong>
            {service === "github" ? (
              <>
                <label>
                  Repository{" "}
                  <input
                    value={github.repository}
                    placeholder={
                      canDisableReviews && !github.repository ? gt`Disabled` : "owner/repo"
                    }
                    onChange={(e) =>
                      set({ ...draft, github: { ...github, repository: e.target.value.trim() } })
                    }
                  />
                </label>
                {canDisableReviews && github.repository && (
                  <button
                    type="button"
                    className="dc-subtle"
                    onClick={() =>
                      set({
                        ...draft,
                        github: {
                          ...github,
                          repository: "",
                          pollMinutes: 0,
                          webhook: false,
                          requireComment: false,
                        },
                      })
                    }
                  >
                    {gt`Disable`} · {gt`Reviews`}
                  </button>
                )}
                <label className="dc-line">
                  <input
                    type="checkbox"
                    checked={!!github.useGitHubCli}
                    onChange={(e) =>
                      set({ ...draft, github: { ...github, useGitHubCli: e.target.checked } })
                    }
                  />
                  {gt`Use the host’s active GitHub CLI login for this repository`}
                </label>
                <label className="dc-line">
                  <input
                    type="checkbox"
                    checked={github.pollMinutes > 0}
                    onChange={(e) =>
                      set({
                        ...draft,
                        github: { ...github, pollMinutes: e.target.checked ? 1 : 0 },
                      })
                    }
                  />
                  {gt`Automatic reviews`}
                </label>
                <small>{gt`Scheduled and webhook reviews run with Full access. The agent can run commands on this host without asking for approval.`}</small>
                {github.pollMinutes > 0 && (
                  <>
                    <label>
                      {gt`Poll interval (minutes)`}
                      <input
                        type="number"
                        min="1"
                        max="10080"
                        value={github.pollMinutes}
                        onChange={(e) =>
                          set({
                            ...draft,
                            github: { ...github, pollMinutes: Math.max(1, Number(e.target.value)) },
                          })
                        }
                      />
                    </label>
                    <small>{gt`The next poll starts reviews for matching PRs that have never been reviewed, including drafts. New commits, target branch changes and draft status changes trigger another review.`}</small>
                  </>
                )}
                <label className="dc-line">
                  <input
                    type="checkbox"
                    checked={!!github.requireComment}
                    onChange={(e) =>
                      set({ ...draft, github: { ...github, requireComment: e.target.checked } })
                    }
                  />
                  {gt`Always post a review comment`}
                </label>
                <small>{gt`Posts to GitHub without approval, even when no bugs are found. Resolves inline comments from this workflow when fixes are verified. Requires pull request write access.`}</small>
                <ReviewAuthors github={github} update={(github) => set({ ...draft, github })} />
                <label>
                  {gt`Only review PRs requesting this GitHub login`}{" "}
                  <input
                    value={github.reviewer}
                    placeholder="Optional login"
                    onChange={(e) =>
                      set({ ...draft, github: { ...github, reviewer: e.target.value.trim() } })
                    }
                  />
                </label>
              </>
            ) : (
              <>
                <label className="dc-line">
                  <input
                    type="checkbox"
                    checked={wrike.enabled}
                    onChange={(e) =>
                      set({ ...draft, wrike: { ...wrike, enabled: e.target.checked } })
                    }
                  />{" "}
                  Read assignments
                </label>
                <label>
                  Wrike API host{" "}
                  <input
                    value={wrike.host}
                    onChange={(e) =>
                      set({ ...draft, wrike: { ...wrike, host: e.target.value.trim() } })
                    }
                  />
                </label>
              </>
            )}
            {service === "wrike" && (
              <label>
                Check every N minutes · 0 disables polling
                <input
                  type="number"
                  min="0"
                  max="10080"
                  value={draft[service].pollMinutes}
                  onChange={(e) =>
                    set({
                      ...draft,
                      [service]: { ...draft[service], pollMinutes: Number(e.target.value) },
                    })
                  }
                />
              </label>
            )}
            {(["webhook", "publish"] as const).map((key) => (
              <label className="dc-line" key={key}>
                <input
                  type="checkbox"
                  checked={draft[service][key]}
                  onChange={(e) =>
                    set({ ...draft, [service]: { ...draft[service], [key]: e.target.checked } })
                  }
                />
                {key === "webhook" ? "Register webhook" : "Allow writes after approval"}
              </label>
            ))}
            <ChannelRoutes
              id={id}
              projectId={projectId}
              initialRoom={initialRoom}
              cwd={scratch?.workspaceRoot}
              service={service}
              routes={draft[service].routes ?? []}
              update={(routes) => set({ ...draft, [service]: { ...draft[service], routes } })}
            />
          </div>
        ))}
      </div>
      {!reviews && (
        <p>
          Run each inbox on one machine only. First sync records existing items. Use Jobs for
          individual requests. Webhooks also require registering the host URL with the source
          service.
        </p>
      )}
      <details className="dc-box">
        <summary>Review code to install on this host</summary>
        <pre className="dc-code">{generated}</pre>
      </details>
      {modified && (
        <label className="dc-line">
          <input
            type="checkbox"
            checked={overwrite}
            onChange={(e) => permitOverwrite(e.target.checked)}
          />
          The installed source differs from this version. I reviewed it in Workflows and accept
          replacing or removing local edits.
        </label>
      )}
      <div className="dc-line dc-wrap">
        <button
          className="dc-primary"
          disabled={(modified && !overwrite) || !allowed || busy || invalid || generated === source}
          onClick={() => void apply(false)}
        >
          {reviews
            ? gt`Save review settings`
            : source
              ? "Replace managed workflows"
              : "Install workflows"}
        </button>
        {!reviews && source && (
          <button
            className="dc-subtle"
            disabled={(modified && !overwrite) || !allowed || busy}
            onClick={() => (confirm ? void apply(true) : setConfirm(true))}
          >
            {confirm ? "Confirm removal" : "Uninstall"}
          </button>
        )}
        <small>
          {!allowed
            ? "Terminal access required."
            : reviews
              ? invalid
                ? "Check the repository and review rules."
                : ""
              : invalid
                ? "Check project, origin branch, repository and Wrike host."
                : "Review pending approvals before changing projects."}
        </small>
      </div>
      <p role="status">{result}</p>
    </>
  );
}

type HostProps = Target & { id: EnvironmentId; close: () => void };

function Definitions({ id, projectId, roomId, reviews, close }: HostProps) {
  const gt = useGT();
  const navigate = useNavigate();
  const [manual, showManual] = useState(false);
  const live = useEnvironmentQuery(
    reviews ? serverEnvironment.workflowsLive({ environmentId: id, input: {} }) : null,
  );
  const query = useEnvironmentQuery(
    serverEnvironment.workflowDefinition({ environmentId: id, input: {} }),
  );
  const files = query.data;
  const projects = useProjects().filter(
    (p) => p.environmentId === id && !p.archivedAt && !p.isScratch,
  );
  const [choice, choose] = useState(projectId);
  const project = projects.find((p) => p.id === choice);
  const initialRoom = project && project.id === projectId ? (roomId ?? "") : "";
  const suffix = project ? projectSuffix(project.id) : "";
  const other = files?.files.find(
    (f) =>
      !f.name.startsWith("discode-managed--") &&
      (f.name.startsWith("discode-") || f.workflows.some((w) => w.startsWith("discode-"))),
  );
  const source = files?.files.find((f) => f.name === workflowFile(suffix))?.source;
  const identity = project?.repositoryIdentity;
  const origin =
    identity?.provider === "github" ? projectRepositoryOn(identity.provider, identity) : null;
  const repository = origin?.host === "github.com" ? origin.repository : "";
  const config = source ? configFrom(source) : null;
  const saved = config?.github.repository;
  const ready =
    !!saved &&
    config?.project === project?.workspaceRoot &&
    !query.isPending &&
    !query.error &&
    !files?.problem &&
    !live.error &&
    !live.data?.definition?.problem &&
    live.data?.workflows.some((w) => w.name === "discode-github-sync" + suffix);
  const reviewing = !!reviews && manual && !!ready;
  const others =
    files?.files.flatMap((f) => {
      const config = f.name !== workflowFile(suffix) && configFrom(f.source);
      return config ? [config] : [];
    }) ?? [];
  return (
    <>
      <label>
        Automation project
        <select
          value={project?.id ?? ""}
          onChange={(e) => {
            choose(projects.find((p) => p.id === e.target.value)?.id);
            showManual(false);
          }}
        >
          {!project && <option value="">Choose a registered repository</option>}
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.title} · {p.workspaceRoot}
              {files?.files.some((f) => f.name === workflowFile(projectSuffix(p.id)))
                ? " · installed"
                : ""}
            </option>
          ))}
        </select>
      </label>
      {reviews && project && (
        <>
          <div className="dc-line dc-wrap">
            <button
              className="dc-subtle"
              aria-pressed={!reviewing}
              onClick={() => showManual(false)}
            >{gt`Reviewer setup`}</button>
            <button
              className="dc-subtle"
              aria-pressed={reviewing}
              disabled={!ready}
              onClick={() => showManual(true)}
            >{gt`Review now`}</button>
            <button
              className="dc-subtle"
              onClick={() =>
                window.dispatchEvent(
                  new CustomEvent("discode:jobs", {
                    detail: {
                      environmentId: id,
                      projectId: project.id,
                      roomId: "",
                      filter: "github",
                    },
                  }),
                )
              }
            >{gt`Review history`}</button>
          </div>
          {!saved && !query.isPending && (
            <p>{gt`Save these settings to use Review now or set up automatic reviews.`}</p>
          )}
          {live.error && <p role="alert">{live.error}</p>}
          {saved && !ready && !live.isPending && !query.isPending && (
            <p role="alert">Reviewer unavailable. Check the installed definition in Workflows.</p>
          )}
          {!reviewing && (
            <small>{gt`Use one host per repository. Choose GitHub CLI below or save a token in Host credentials. Both require read access to contents and pull requests.`}</small>
          )}
        </>
      )}
      {(!reviews || project) && (
        <Credentials reviews={reviews} key={project?.id} id={id} projectId={project?.id} />
      )}
      {!reviews && project && (
        <button
          className="dc-subtle"
          onClick={() =>
            window.dispatchEvent(
              new CustomEvent("discode:jobs", {
                detail: {
                  environmentId: id,
                  projectId: project.id,
                  roomId: initialRoom || undefined,
                },
              }),
            )
          }
        >
          Open Jobs for {project.title}
        </button>
      )}
      {query.error && <p role="alert">{query.error}</p>}
      {!files ? (
        <button className="dc-subtle" onClick={query.refresh}>
          Read definitions again
        </button>
      ) : files.single ? (
        <p>
          This host is configured for a single workflow file. Switch to a workflows directory first.
        </p>
      ) : other ? (
        <p>
          Found {other.name}. Move the manually installed Discode workflows aside before installing
          the managed version.
        </p>
      ) : (
        project && (
          <>
            {reviews && ready && (
              <div hidden={!reviewing}>
                <div className="dc-panel">
                  <strong>{saved}</strong>
                  <small>{gt`This workflow uses the saved filters. To review any open PR in a chat, click Review in Pull requests.`}</small>
                  <JobStart
                    key={suffix}
                    projectId={project.id}
                    suffix={suffix}
                    workflow="discode-github-sync"
                    id={id}
                    runs={live.data?.runs ?? []}
                    review
                    inspect={(run) => {
                      closeChannel();
                      close();
                      void navigate({ to: "/workflows", search: { env: id, run } });
                    }}
                  />
                </div>
              </div>
            )}
            <div hidden={reviewing}>
              <div className="dc-panel">
                <Editor
                  reviews={reviews}
                  repository={repository}
                  key={project.id}
                  projectId={project.id}
                  revision={files.revision}
                  initialRoom={initialRoom}
                  root={project.workspaceRoot}
                  others={others}
                  suffix={suffix}
                  id={id}
                  source={source}
                  refresh={query.refresh}
                />
              </div>
            </div>
          </>
        )
      )}
    </>
  );
}

function Host({ id, ...target }: HostProps) {
  const enabled = useWorkflowEnvironmentIds();
  const update = useUpdateEnvironmentSettings(id);
  if (enabled.includes(id)) return <Definitions id={id} {...target} />;
  return (
    <button className="dc-primary" onClick={() => update({ workflowsEnabled: true })}>
      Enable T3 Workflows on this machine
    </button>
  );
}

export default function Integrations(props: Target & { close: () => void }) {
  const { shownTarget } = useShownThreadRouteTarget();
  const connected = useConnectedEnvironmentIds();
  const { environments } = useEnvironments();
  const active = useQuietThreadShell(shownTarget?.kind === "server" ? shownTarget.threadRef : null);
  const channel = useActiveChannel();
  const initial = props.environmentId ?? channel?.ref.environmentId ?? active?.environmentId;
  const activeProject =
    channel?.ref.environmentId === initial
      ? channel?.ref.projectId
      : active?.environmentId === initial
        ? active?.projectId
        : undefined;
  const [id, select] = useState(initial ?? connected[0]);
  const requested = props.projectId ?? activeProject;
  const group = useProjectGroup(
    initial && requested ? { environmentId: initial, projectId: requested } : null,
  );
  const hosts = useAutomationHosts(group?.projectKey ?? "", group?.memberProjectRefs ?? []);
  const projectId =
    id === initial
      ? requested
      : group?.memberProjects.find((m) => !m.archivedAt && m.environmentId === id)?.id;
  const label = (host: EnvironmentId) =>
    environments.find((h) => h.environmentId === host)?.label ?? host;
  const gt = useGT();
  const room =
    props.roomId ??
    (channel?.ref.environmentId === id && channel?.ref.projectId === projectId
      ? channel?.roomId
      : undefined);
  return (
    <>
      {group && <strong>{group.displayName}</strong>}
      {group && hosts.github && (
        <small>{gt`PR reviews run on ${{ host: label(hosts.github.environmentId) }}`}</small>
      )}
      {group && !props.reviews && hosts.wrike && (
        <small>{gt`Wrike runs on ${{ host: label(hosts.wrike.environmentId) }}`}</small>
      )}
      <label>
        {props.reviews ? gt`PR review host` : gt`Automation host`}
        <select
          value={id ?? ""}
          onChange={(e) => select(connected.find((key) => key === e.target.value))}
        >
          <option value="">Choose a machine</option>
          {environments.map((h) => (
            <option
              key={h.environmentId}
              value={h.environmentId}
              disabled={
                !connected.includes(h.environmentId) ||
                (!!group &&
                  !group.memberProjects.some(
                    (p) => !p.archivedAt && p.environmentId === h.environmentId,
                  ))
              }
            >
              {h.label}
              {!connected.includes(h.environmentId) && " · " + gt`Offline`}
            </option>
          ))}
        </select>
      </label>
      {id && !connected.includes(id) && <p role="alert">Connect to this host to manage reviews.</p>}
      {id && connected.includes(id) && (
        <Host
          key={id}
          close={props.close}
          reviews={props.reviews}
          id={id}
          projectId={projectId}
          roomId={id === initial ? room : undefined}
        />
      )}
    </>
  );
}
