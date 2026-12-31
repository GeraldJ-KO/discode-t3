import RestoreFolders from "./RestoreFolders";
import { closeChannel, openChannel, useActiveChannel } from "./directory";
import { useAtomCommand } from "../state/use-atom-command";
import type { WorkflowRun } from "@t3tools/contracts/workflow";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { useNavigate } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useAtomValue } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import { useProjectGroup } from "./projectHosts";
import { useWorkflowEnvironmentIds } from "../components/workflows/useWorkflowEnvironmentIds";
import { useSidebarMobile } from "../components/ui/sidebar";
import { useShownThreadRouteTarget } from "../hooks/useShownThreadRouteTarget";
import JobStart, { starters } from "./JobStart";
import { useConnectedEnvironmentIds, useEnvironments } from "../state/environments";
import { useProjects, useQuietThreadShell } from "../state/entities";
import { configFrom, projectSuffix, workflowFile } from "./workflowBundle";
import { useEnvironmentQuery } from "../state/query";
import { serverEnvironment } from "../state/server";
import { JobStatus } from "./WorkingIndicator";

interface Target {
  environmentId?: EnvironmentId | undefined;
  projectId?: ProjectId | undefined;
  roomId?: string | undefined;
}

function integrations(detail: Target) {
  window.dispatchEvent(new CustomEvent("discode:settings", { detail }));
}

function Recovery({ id, run }: { id: EnvironmentId; run: WorkflowRun }) {
  const resume = useAtomCommand(serverEnvironment.resumeWorkflowRun);
  const cancel = useAtomCommand(serverEnvironment.cancelWorkflowRun);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [error, report] = useState("");
  const act = async (stop: boolean) => {
    if (busy) return;
    setBusy(true);
    try {
      const input = { runId: run.runId };
      const result = stop
        ? await cancel({ environmentId: id, input: { ...input, reason: "Cancelled from Jobs" } })
        : await resume({ environmentId: id, input });
      if (result._tag !== "Success") report("Could not confirm. Open the run before retrying.");
      setConfirm(false);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="dc-line dc-wrap">
      {run.retired && <small>Restore this workflow version to resume.</small>}
      {run.status === "paused" && !run.retired && (
        <button className="dc-subtle" disabled={busy} onClick={() => void act(false)}>
          Resume
        </button>
      )}
      <button
        className="dc-subtle"
        disabled={busy}
        onClick={() => (confirm ? void act(true) : setConfirm(true))}
      >
        {confirm ? "Confirm cancellation" : "Cancel run"}
      </button>
      {confirm && (
        <button className="dc-subtle" onClick={() => setConfirm(false)}>
          Keep running
        </button>
      )}
      {error && <small role="alert">{error}</small>}
    </div>
  );
}

function HostJobs({
  id,
  label,
  close,
  initialFilter,
  projectId,
  roomId,
}: Target & {
  id: EnvironmentId;
  label: string;
  close: () => void;
  initialFilter: string;
}) {
  const navigate = useNavigate();
  const live = useEnvironmentQuery(
    serverEnvironment.workflowsLive({ environmentId: id, input: {} }),
  );
  const [selected, select] = useState<(typeof starters)[number]["name"] | "">("");
  const [filter, setFilter] = useState(initialFilter);
  const workflows = live.data?.workflows ?? [];
  const { shownTarget } = useShownThreadRouteTarget();
  const active = useQuietThreadShell(shownTarget?.kind === "server" ? shownTarget.threadRef : null);
  const definitions = useEnvironmentQuery(
    serverEnvironment.workflowDefinition({ environmentId: id, input: {} }),
  );
  const projects = useProjects().filter(
    (p) => p.environmentId === id && !p.archivedAt && !p.isScratch,
  );
  const [choice, choose] = useState(
    projectId ?? (active?.environmentId === id ? active.projectId : undefined),
  );
  const project = projects.find((p) => p.id === choice);
  const suffix = project ? projectSuffix(project.id) : "";
  const room = project && project.id === projectId ? roomId : undefined;
  const [roomOnly, setRoomOnly] = useState(!!room);
  const manual = workflows.some((w) => w.name === "discode-workplan");
  const source = definitions.data?.files.find((f) => f.name === workflowFile(suffix))?.source;
  const config = source && configFrom(source);
  const canLaunch =
    !live.error &&
    !live.data?.definition?.problem &&
    (!project
      ? !choice && manual
      : !!config &&
        config.project === project.workspaceRoot &&
        !definitions.isPending &&
        !definitions.error &&
        !definitions.data?.problem);
  const belongs = (name: string) =>
    name.startsWith("discode-") && (suffix ? name.endsWith(suffix) : !name.includes("--"));
  const jobs = workflows.filter((job) => belongs(job.name));
  const available = starters.filter((item) => jobs.some((job) => job.name === item.name + suffix));
  const group = useProjectGroup(project ? { environmentId: id, projectId: project.id } : null);
  const connected = useConnectedEnvironmentIds();
  const enabled = useWorkflowEnvironmentIds();
  const { environments } = useEnvironments();
  const sources = JSON.stringify(
    group?.memberProjectRefs.filter(
      (ref) => connected.includes(ref.environmentId) && enabled.includes(ref.environmentId),
    ) ?? [],
  );
  const runs = useAtomValue(
    useMemo(
      () =>
        Atom.make((get) => {
          const refs = JSON.parse(sources) as ScopedProjectRef[];
          const targets: Target[] = refs.length ? refs : [{ environmentId: id, projectId: choice }];
          return targets
            .flatMap(({ environmentId = id, projectId }) => {
              const state = get(serverEnvironment.workflowsLive({ environmentId, input: {} }));
              if (state._tag !== "Success") return [];
              const suffix = projectId && projectSuffix(projectId);
              const questions = new Set(state.value.questions.map((q) => q.runId));
              return state.value.runs
                .filter(
                  (run) =>
                    run.workflow.startsWith("discode-") &&
                    (suffix ? run.workflow.endsWith(suffix) : !run.workflow.includes("--")),
                )
                .map((run) => ({
                  run,
                  environmentId,
                  projectId,
                  waiting: questions.has(run.runId),
                }));
            })
            .sort((a, b) => Date.parse(b.run.updatedAt) - Date.parse(a.run.updatedAt));
        }),
      [sources, id, choice],
    ),
  ).filter(
    ({ run }) =>
      (!roomOnly || !room || run.tags?.includes("room-" + room)) &&
      run.status !== "skipped" &&
      (!filter || run.workflow.startsWith("discode-" + filter)),
  );
  const needsInput = new Set(live.data?.questions.map((item) => item.runId));
  const open = (page: { run?: string; view?: "queue"; definitions?: true }, environmentId = id) => {
    close();
    void navigate({ to: "/workflows", search: { env: environmentId, ...page } });
  };
  return (
    <>
      <div className="dc-line dc-wrap">
        <button className="dc-subtle" onClick={() => open({})}>
          All runs
        </button>
        <button className="dc-subtle" onClick={() => open({ view: "queue" })}>
          Needs you · {needsInput.size}
        </button>
        <button className="dc-subtle" onClick={() => open({ definitions: true })}>
          Definitions
        </button>
      </div>
      <label>
        Automation project
        <select
          value={choice ?? ""}
          onChange={(e) => {
            choose(projects.find((p) => p.id === e.target.value)?.id);
            select("");
            setRoomOnly(false);
          }}
        >
          <option value="">{manual ? "Manual installation" : "Choose a repository"}</option>
          {choice && !project && <option value={choice}>Project unavailable</option>}
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.title} · {p.workspaceRoot}
              {workflows.some((w) => w.name === "discode-workplan" + projectSuffix(p.id))
                ? " · installed"
                : ""}
            </option>
          ))}
        </select>
      </label>
      <div className="dc-line dc-wrap">
        <button
          className="dc-subtle"
          onClick={() => integrations({ environmentId: id, projectId: project?.id, roomId: room })}
        >
          Integrations
        </button>
        {room && project && (
          <button
            className="dc-subtle"
            onClick={() => {
              close();
              openChannel({ environmentId: id, projectId: project.id }, room);
            }}
          >
            Back to channel
          </button>
        )}
      </div>
      {!!jobs.length && !canLaunch && (
        <p role="alert">
          Select a valid installation before launching. Check definitions and the registered project
          path.
        </p>
      )}
      {live.error && (
        <p role="alert">
          {live.error} <button onClick={live.refresh}>Retry</button>
        </p>
      )}
      {live.data?.definition?.problem && <p role="alert">{live.data.definition.problem}</p>}
      {!live.data && !live.error && <p>Reading workflows…</p>}
      {live.data && jobs.length === 0 && (
        <div className="dc-box">
          <strong>Install on {label}</strong>
          <p>
            Open Integrations and choose a repository on this machine. Each inbox should run on one
            host.
          </p>
        </div>
      )}
      {jobs.length > 0 && (
        <>
          {canLaunch && (
            <div className="dc-line dc-wrap">
              <strong>Start manually</strong>
              {available.map((starter) => (
                <button
                  key={starter.name}
                  className="dc-subtle"
                  aria-pressed={starter.name === selected}
                  onClick={() => select(selected === starter.name ? "" : starter.name)}
                >
                  {starter.label}
                </button>
              ))}
            </div>
          )}
          {canLaunch && selected && available.some((s) => s.name === selected) && (
            <JobStart
              projectId={project?.id}
              roomId={room}
              key={selected + suffix}
              suffix={suffix}
              workflow={selected}
              id={id}
              runs={live.data?.runs ?? []}
              inspect={(run) => open({ run })}
            />
          )}
          {jobs
            .filter((job) => job.triggers.length > 0)
            .map((job) => (
              <small key={job.name}>
                {job.name.split("--")[0]} · {job.triggers.join(", ")}
              </small>
            ))}
        </>
      )}
      {(jobs.length > 0 || runs.length > 0 || group) && (
        <>
          <div className="dc-line dc-wrap">
            {room && (
              <button
                className="dc-subtle"
                aria-pressed={roomOnly}
                onClick={() => setRoomOnly(!roomOnly)}
              >
                This channel only
              </button>
            )}
            {["", "github", "wrike", "workplan"].map((kind, index) => (
              <button
                className="dc-subtle"
                key={kind}
                aria-pressed={filter === kind}
                onClick={() => setFilter(kind)}
              >
                {["Recent", "Reviews", "Tickets", "Workplans"][index]}
              </button>
            ))}
          </div>
          {!runs.length && <p>No matching recent runs.</p>}
          <div className="dc-list">
            {runs.slice(0, 40).map(({ run, environmentId, projectId, waiting }) => {
              const channel = run.tags?.find((t) => t.startsWith("room-"))?.slice(5);
              return (
                <article key={environmentId + ":" + run.runId}>
                  <button
                    className="dc-row"
                    onClick={() => open({ run: run.runId }, environmentId)}
                  >
                    <span className="dc-fill">
                      <strong>{run.title || run.workflow}</strong>
                      <small>
                        {environments.find((env) => env.environmentId === environmentId)?.label ??
                          environmentId}{" "}
                        · {run.workflow.split("--")[0]} · {new Date(run.updatedAt).toLocaleString()}
                      </small>
                      {run.detail && <small>{run.detail}</small>}
                    </span>
                    <span className="dc-status">
                      {waiting ? "Review decision" : <JobStatus run={run} />}
                    </span>
                  </button>
                  {channel && projectId && (
                    <button
                      className="dc-subtle"
                      onClick={() => {
                        close();
                        openChannel({ environmentId, projectId }, channel);
                      }}
                    >
                      Open linked channel
                    </button>
                  )}
                  {run.endedAt === null && <Recovery id={environmentId} run={run} />}
                </article>
              );
            })}
          </div>
        </>
      )}
    </>
  );
}

export default function AutomationPanel({
  close,
  host,
  filter = "",
  environmentId,
  projectId: requestedProject,
  roomId: requestedRoom,
}: Target & {
  close: () => void;
  host?: EnvironmentId | undefined;
  filter?: string;
}) {
  const channel = useActiveChannel();
  const initialHost = environmentId ?? host ?? channel?.ref.environmentId;
  const projectId =
    requestedProject ??
    (initialHost === channel?.ref.environmentId ? channel?.ref.projectId : undefined);
  const roomId =
    requestedRoom ??
    (initialHost === channel?.ref.environmentId && projectId === channel?.ref.projectId
      ? channel?.roomId
      : undefined);
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const { environments } = useEnvironments();
  const connected = useConnectedEnvironmentIds();
  const enabled = useWorkflowEnvironmentIds();
  const { shownTarget } = useShownThreadRouteTarget();
  const [selection, choose] = useState<EnvironmentId | undefined>(
    initialHost ??
      (shownTarget?.kind === "server" ? shownTarget.threadRef.environmentId : undefined),
  );
  const id = selection ?? enabled[0] ?? connected[0];
  const group = useProjectGroup(
    initialHost && projectId ? { environmentId: initialHost, projectId } : null,
  );
  const localProject =
    id === initialHost
      ? projectId
      : group?.memberProjects.find((p) => p.environmentId === id && !p.archivedAt)?.id;
  const selectedHost = environments.find((e) => e.environmentId === id);
  const leave = () => {
    closeChannel();
    if (isMobile) setOpenMobile(false);
    close();
  };
  return (
    <div className="dc-panel">
      <label>
        Execution environment
        <select
          value={id ?? ""}
          onChange={(event) => {
            const next = environments.find((item) => item.environmentId === event.target.value);
            if (next) choose(next.environmentId);
          }}
        >
          {!selectedHost && <option value={id ?? ""}>Select an environment</option>}
          {environments.map((env) => (
            <option key={env.environmentId} value={env.environmentId}>
              {env.label}
              {connected.includes(env.environmentId) ? "" : " (offline)"}
            </option>
          ))}
        </select>
      </label>
      <div className="dc-line dc-wrap">
        {id && !enabled.includes(id) && (
          <button
            className="dc-subtle"
            onClick={() =>
              integrations({
                environmentId: id,
                projectId: localProject,
                roomId: id === initialHost ? roomId : undefined,
              })
            }
          >
            Integrations
          </button>
        )}
        <button
          className="dc-subtle"
          onClick={() => {
            leave();
            void navigate({
              to: "/settings/scheduled-tasks",
              search: { machine: id, environmentId: id },
            });
          }}
        >
          Schedules &amp; webhooks
        </button>
        <button
          className="dc-subtle"
          onClick={() => {
            leave();
            void navigate({ to: "/settings/worktrees", search: { machine: id } });
          }}
        >
          Worktree cleanup
        </button>
      </div>
      {!id || !selectedHost || !connected.includes(id) ? (
        <p>Choose a connected host to inspect its jobs.</p>
      ) : !enabled.includes(id) ? (
        <div className="dc-box">
          <p>
            Enable Workflows in Labs on {selectedHost.label} to use reviews, tickets and tasks.
            Scheduled tasks work independently.
          </p>
          <button
            className="dc-primary"
            onClick={() => {
              leave();
              void navigate({ to: "/settings/labs", search: { machine: id } });
            }}
          >
            Open Labs
          </button>
        </div>
      ) : (
        <HostJobs
          key={id}
          projectId={localProject}
          roomId={id === initialHost ? roomId : undefined}
          initialFilter={filter}
          id={id}
          label={selectedHost.label}
          close={leave}
        />
      )}
      {id && selectedHost && connected.includes(id) && (
        <RestoreFolders key={"restore-" + id} id={id} label={selectedHost.label} />
      )}
    </div>
  );
}
