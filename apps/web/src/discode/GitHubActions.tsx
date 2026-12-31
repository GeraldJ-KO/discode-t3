import {
  actionLabels,
  actionsHost,
  actionsProjectKey,
  createActionsPanel,
  githubRepository,
  runCommand,
  runStatus,
  validInputs,
  type ActionsPanel,
  type ActionsRun,
} from "@t3tools/client-runtime/github-actions";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { AuthTerminalOperateScope, AuthTerminalReadScope } from "@t3tools/contracts/auth";
import { useGT, useMessages } from "gt-react";
import {
  BanIcon,
  CheckCircle2Icon,
  ChevronDownIcon,
  CircleDotIcon,
  Clock3Icon,
  GitBranchIcon,
  PlayIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  XCircleIcon,
} from "lucide-react";
import { useState, useSyncExternalStore } from "react";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../components/ui/menu";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useProjects } from "../state/entities";
import { useConnectedEnvironmentIds } from "../state/environments";
import { readEnvironmentScope, useEnvironmentScope } from "../state/session";
import { terminalEnvironment } from "../state/terminal";

const host = actionsHost(appAtomRegistry, terminalEnvironment, readEnvironmentScope);

function Status({ run }: { run: ActionsRun }) {
  const m = useMessages();
  const [Icon, color] =
    run.conclusion === "success"
      ? [CheckCircle2Icon, "text-success"]
      : run.conclusion === "cancelled"
        ? [BanIcon, "text-muted-foreground"]
        : run.conclusion === "failure" || run.conclusion === "timed_out"
          ? [XCircleIcon, "text-destructive"]
          : run.status === "in_progress"
            ? [CircleDotIcon, "text-warning"]
            : [Clock3Icon, "text-muted-foreground"];
  return (
    <span className={"inline-flex items-center gap-1.5 text-xs font-medium " + color}>
      <Icon className="size-4" aria-hidden />
      {m(runStatus(run))}
    </span>
  );
}

function Confirm({
  panel,
  view,
}: {
  panel: ActionsPanel;
  view: ReturnType<ActionsPanel["snapshot"]>;
}) {
  const gt = useGT();
  const m = useMessages();
  const selection = view.selection;
  if (!selection) return null;
  const dispatch = selection.action === "dispatch";
  const unavailable = dispatch && selection.fields === null;
  return (
    <div className="space-y-4 rounded-lg border p-4">
      <div className="space-y-1">
        <h3 className="font-semibold">
          {dispatch ? selection.workflow.name : selection.run.name + " #" + selection.run.number}
        </h3>
        {dispatch ? (
          <p className="text-xs text-muted-foreground">{selection.workflow.path}</p>
        ) : (
          <p className="text-sm">
            {selection.run.title} · <code>{selection.run.sha.slice(0, 7)}</code>
          </p>
        )}
        <p className="text-sm text-muted-foreground">
          {unavailable
            ? gt`This workflow does not support manual runs on main. You can re-run a completed run below.`
            : dispatch
              ? gt`Run this workflow on the latest commit on main?`
              : selection.action === "cancel"
                ? gt`Cancel this run? Other runs will continue.`
                : gt`Re-run this workflow on the original commit?`}
        </p>
      </div>
      {dispatch &&
        selection.fields?.map((field) => (
          <label key={field.name} className="grid gap-1 text-sm">
            <span>
              {field.label}
              {field.required ? " *" : ""}
            </span>
            {field.options.length ? (
              <Menu>
                <MenuTrigger render={<Button variant="outline" size="sm" />}>
                  {view.values[field.name]}
                  <ChevronDownIcon />
                </MenuTrigger>
                <MenuPopup>
                  {field.options.map((option) => (
                    <MenuItem key={option} onClick={() => panel.edit(field.name, option)}>
                      {option}
                    </MenuItem>
                  ))}
                </MenuPopup>
              </Menu>
            ) : (
              <Input
                required={field.required}
                type={field.numeric ? "number" : "text"}
                disabled={!!view.busy}
                value={view.values[field.name] ?? ""}
                onChange={(event) => panel.edit(field.name, event.currentTarget.value)}
              />
            )}
          </label>
        ))}
      <div className="flex justify-end gap-2">
        <Button
          size="sm"
          variant="outline"
          disabled={!!view.busy}
          onClick={panel.back}
        >{gt`Back`}</Button>
        {!unavailable && (
          <Button
            size="sm"
            variant={selection.action === "cancel" ? "destructive" : "default"}
            disabled={!validInputs(view)}
            onClick={() => void panel.confirm()}
          >
            {view.busy === "write" ? gt`Sending…` : m(actionLabels[selection.action])}
          </Button>
        )}
      </div>
    </div>
  );
}

function browserPanel(project: EnvironmentProject) {
  const panel = createActionsPanel(host, project);
  return {
    ...panel,
    subscribe: (notify: () => void) => {
      let unsubscribe: (() => void) | undefined;
      const sync = () => {
        unsubscribe?.();
        unsubscribe = document.hidden ? undefined : panel.subscribe(notify);
        notify();
      };
      sync();
      document.addEventListener("visibilitychange", sync);
      return () => {
        unsubscribe?.();
        document.removeEventListener("visibilitychange", sync);
      };
    },
  };
}

function Runs({ project }: { project: EnvironmentProject }) {
  const gt = useGT();
  const m = useMessages();
  const [panel] = useState(() => browserPanel(project));
  const view = useSyncExternalStore(panel.subscribe, panel.snapshot);
  const { data, busy } = view;
  const [activeOnly, setActive] = useState(false);
  const runs = data?.runs.filter((run) => !activeOnly || run.status !== "completed") ?? [];
  return (
    <div className="space-y-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <a
          href={"https://github.com/" + panel.repository + "/actions?query=branch%3Amain"}
          target="_blank"
          rel="noreferrer"
          className="truncate font-medium hover:underline"
        >
          {panel.repository}
        </a>
        <span className="flex items-center gap-1 text-xs text-muted-foreground">
          <GitBranchIcon className="size-3.5" aria-hidden />
          main
        </span>
        {!view.selection && (
          <div className="ms-auto flex items-center gap-2">
            <Button
              size="sm"
              variant="ghost"
              disabled={!!busy}
              onClick={() => void panel.refresh()}
            >
              <RefreshCwIcon />
              {busy === "list" ? gt`Refreshing…` : gt`Refresh`}
            </Button>
            <Menu>
              <MenuTrigger
                disabled={!!busy || !data?.workflows.length}
                render={<Button size="sm" />}
              >
                <PlayIcon />
                {busy === "definition" ? gt`Loading…` : gt`Run workflow`}
                <ChevronDownIcon />
              </MenuTrigger>
              <MenuPopup align="end">
                {data?.workflows.map((workflow) => (
                  <MenuItem key={workflow.id} onClick={() => void panel.selectWorkflow(workflow)}>
                    <span className="grid gap-0.5">
                      <span>{workflow.name}</span>
                      <span className="text-xs text-muted-foreground">{workflow.path}</span>
                    </span>
                  </MenuItem>
                ))}
              </MenuPopup>
            </Menu>
          </div>
        )}
      </div>
      {view.error && (
        <p role="alert" className="text-destructive">
          {m(view.error)}
        </p>
      )}
      {view.notice && (
        <p role="status" className="text-success">
          {m(view.notice)}
        </p>
      )}
      {view.selection ? (
        <Confirm panel={panel} view={view} />
      ) : data ? (
        <>
          <div className="flex items-center gap-1">
            <Button
              variant={!activeOnly ? "secondary" : "ghost"}
              size="xs"
              aria-pressed={!activeOnly}
              onClick={() => setActive(false)}
            >{gt`Recent runs`}</Button>
            <Button
              variant={activeOnly ? "secondary" : "ghost"}
              size="xs"
              aria-pressed={activeOnly}
              onClick={() => setActive(true)}
            >{gt`Active only`}</Button>
            <span className="ms-auto text-xs text-muted-foreground">{gt`Refreshes every 15 seconds`}</span>
          </div>
          {!runs.length && (
            <p className="py-8 text-center text-muted-foreground">
              {activeOnly ? gt`No active runs on main.` : gt`No workflow runs on main yet.`}
            </p>
          )}
          <div className="divide-y">
            {runs.map((run) => (
              <div key={run.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
                <div className="min-w-0 flex-1 basis-56 space-y-1">
                  <a
                    className="block truncate font-medium hover:underline"
                    target="_blank"
                    rel="noreferrer"
                    href={"https://github.com/" + panel.repository + "/actions/runs/" + run.id}
                  >
                    {run.name} #{run.number}
                  </a>
                  <div className="truncate text-xs">{run.title}</div>
                  <div className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
                    <code>{run.sha.slice(0, 7)}</code>
                    <span>{run.event}</span>
                    <time dateTime={run.created}>{new Date(run.created).toLocaleString()}</time>
                  </div>
                </div>
                <Status run={run} />
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!!busy}
                  onClick={() => panel.selectRun(run)}
                >
                  {run.status === "completed" ? <RotateCcwIcon /> : <BanIcon />}
                  {m(actionLabels[runCommand(run)])}
                </Button>
              </div>
            ))}
          </div>
        </>
      ) : (
        !view.error && <p role="status">{gt`Loading workflow runs…`}</p>
      )}
    </div>
  );
}

function ProjectActions({ project }: { project: EnvironmentProject }) {
  const gt = useGT();
  const operate = useEnvironmentScope(project.environmentId, AuthTerminalOperateScope);
  const read = useEnvironmentScope(project.environmentId, AuthTerminalReadScope);
  if (!operate || !read) return <p>{gt`Terminal read and operate permissions are required.`}</p>;
  return <Runs project={project} />;
}

export default function GitHubActions({
  environmentId,
  projectId,
}: {
  environmentId: EnvironmentId | undefined;
  projectId: ProjectId | undefined;
}) {
  const gt = useGT();
  const online = useConnectedEnvironmentIds();
  const projects = useProjects().filter(
    (p) => online.includes(p.environmentId) && githubRepository(p),
  );
  const [chosen, choose] = useState({ environmentId, projectId });
  const project = projects.find(
    (p) => p.id === chosen.projectId && p.environmentId === chosen.environmentId,
  );
  if (project) return <ProjectActions key={actionsProjectKey(project)} project={project} />;
  if (projectId || !projects.length)
    return <p>{gt`Select a connected project with a GitHub.com repository.`}</p>;
  return (
    <div className="grid gap-2">
      {projects.map((p) => (
        <Button
          key={JSON.stringify([p.environmentId, p.id])}
          variant="outline"
          onClick={() => choose({ environmentId: p.environmentId, projectId: p.id })}
        >
          {p.title} · {githubRepository(p)}
        </Button>
      ))}
    </div>
  );
}
