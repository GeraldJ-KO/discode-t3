import * as Effect from "effect/Effect";
import { AuthTerminalOperateScope, AuthTerminalReadScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { fromYaml } from "@t3tools/shared/schemaYaml";
import * as Schema from "effect/Schema";
import { msg } from "gt-i18n";
import { type ActionsHost, requestActions } from "./githubActionsHost.ts";
import { projectRepositoryOn } from "./sourceControlClients.ts";
import type { EnvironmentProject } from "./state/models.ts";

export function githubRepository(project: EnvironmentProject) {
  const identity = project.repositoryIdentity;
  if (project.archivedAt || project.isScratch || identity?.provider !== "github") return null;
  const origin = projectRepositoryOn(identity.provider, identity);
  return origin?.host === "github.com" ? origin.repository : null;
}

export function actionsProjectKey(project: EnvironmentProject) {
  return JSON.stringify([
    project.environmentId,
    project.id,
    project.workspaceRoot,
    githubRepository(project),
  ]);
}

export function actionsHost(
  registry: ActionsHost["registry"],
  terminal: ActionsHost["terminal"],
  readScope: (
    id: EnvironmentId,
    scope: typeof AuthTerminalOperateScope | typeof AuthTerminalReadScope,
  ) => boolean,
): ActionsHost {
  return {
    registry,
    terminal,
    canOperate: (id) =>
      readScope(id, AuthTerminalOperateScope) && readScope(id, AuthTerminalReadScope),
  };
}

const Snapshot = Schema.Struct({
  workflows: Schema.Array(
    Schema.Struct({ id: Schema.Int, name: Schema.String, path: Schema.String }),
  ),
  runs: Schema.Array(
    Schema.Struct({
      id: Schema.Int,
      number: Schema.Int,
      attempt: Schema.Int,
      name: Schema.String,
      title: Schema.String,
      sha: Schema.String,
      event: Schema.String,
      created: Schema.String,
      status: Schema.String,
      conclusion: Schema.NullOr(Schema.String),
    }),
  ),
});
export type ActionsRun = (typeof Snapshot.Type.runs)[number];
export type ActionsWorkflow = (typeof Snapshot.Type.workflows)[number];
export type ActionInput = {
  name: string;
  label: string;
  required: boolean;
  options: string[];
  initial: string;
  numeric: boolean;
};
export type ActionSelection =
  | { action: "cancel" | "rerun"; run: ActionsRun }
  | { action: "dispatch"; workflow: ActionsWorkflow; fields: ActionInput[] | null };

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : {};
}

const decodeSnapshot = Schema.decodeUnknownSync(Snapshot);
const decodeWorkflow = Schema.decodeUnknownSync(fromYaml(Schema.Unknown));
function inputs(yaml: unknown): ActionInput[] | null {
  const root = record(decodeWorkflow(yaml));
  const trigger = root.on;
  if (
    trigger === "workflow_dispatch" ||
    (Array.isArray(trigger) && trigger.includes("workflow_dispatch"))
  )
    return [];
  const events = record(trigger);
  if (!Object.hasOwn(events, "workflow_dispatch")) return null;
  return Object.entries(record(record(events.workflow_dispatch).inputs)).map(([name, value]) => {
    const input = record(value);
    const options =
      input.type === "boolean"
        ? ["false", "true"]
        : Array.isArray(input.options)
          ? input.options.map(String)
          : [];
    return {
      name,
      label: typeof input.description === "string" ? input.description : name,
      required: input.required === true,
      numeric: input.type === "number",
      options,
      initial: String(input.default ?? options[0] ?? ""),
    };
  });
}

const errors: Record<string, string> = {
  auth: msg("Sign in to GitHub CLI on this host or configure a Discode GitHub token."),
  access: msg("Check repository access and GitHub Actions permissions on this host."),
  changed: msg("This run has changed. Refresh and select it again."),
  invalid: msg("GitHub could not run this workflow. Check the workflow and its inputs."),
  terminal: msg("Could not use the host terminal. Check that Node.js is installed."),
  permission: msg("Terminal read and operate permissions are required."),
  timeout: msg("No response from the host. Check GitHub before trying again."),
  network: msg("Could not reach GitHub. Refresh to check the current status."),
  github: msg("GitHub could not complete the request. Refresh to check the current status."),
  definition: msg("Could not read the workflow inputs on main."),
};

const statuses: Record<string, string> = {
  completed: msg("Completed"),
  success: msg("Succeeded"),
  failure: msg("Failed"),
  cancelled: msg("Cancelled"),
  queued: msg("Queued"),
  requested: msg("Requested"),
  pending: msg("Pending"),
  waiting: msg("Waiting"),
  in_progress: msg("Running"),
  action_required: msg("Action required"),
  timed_out: msg("Timed out"),
  skipped: msg("Skipped"),
  neutral: msg("Neutral"),
  stale: msg("Stale"),
  startup_failure: msg("Startup failed"),
};

export function runStatus(run: ActionsRun) {
  return statuses[run.conclusion ?? run.status] ?? msg("Unknown");
}
export function runCommand(run: ActionsRun) {
  return run.status === "completed" ? "rerun" : "cancel";
}
export const actionLabels = {
  dispatch: msg("Run workflow"),
  rerun: msg("Re-run"),
  cancel: msg("Cancel run"),
};
const accepted = {
  dispatch: msg("Workflow requested on main."),
  rerun: msg("Re-run requested."),
  cancel: msg("Cancellation requested."),
};

type View = {
  data: typeof Snapshot.Type | null;
  selection: ActionSelection | null;
  values: Record<string, string>;
  busy: "list" | "definition" | "write" | null;
  error: string | null;
  notice: string | null;
};
export function validInputs(view: View) {
  const selection = view.selection;
  if (!selection || view.busy) return false;
  if (selection.action !== "dispatch") return true;
  return !!selection.fields?.every((field) => {
    const value = view.values[field.name]?.trim();
    return value ? !field.numeric || Number.isFinite(Number(value)) : !field.required;
  });
}

export function createActionsPanel(host: ActionsHost, project: EnvironmentProject) {
  const repository = githubRepository(project);
  if (!repository) throw new Error("repository");
  const { environmentId, workspaceRoot } = project;
  let view: View = {
    data: null,
    selection: null,
    values: {},
    busy: null,
    error: null,
    notice: null,
  };
  const listeners = new Set<() => void>();
  let stopTimer: (() => void) | undefined;
  const update = (patch: Partial<View>) => {
    view = { ...view, ...patch };
    for (const notify of listeners) notify();
  };
  const send = (request: object) =>
    requestActions(host, environmentId, workspaceRoot, repository, request);
  const schedule = (delay = 15000) => {
    stopTimer?.();
    if (listeners.size && !view.selection && !view.busy && !view.error)
      stopTimer = Effect.runCallback(
        Effect.delay(
          Effect.sync(() => void refresh()),
          delay,
        ),
      );
  };
  const fail = (cause: unknown) => {
    const error =
      cause instanceof Error && Object.hasOwn(errors, cause.message) ? errors[cause.message] : null;
    update({ busy: null, error: error ?? errors.github! });
  };
  const refresh = async () => {
    if (view.busy || view.selection) return;
    stopTimer?.();
    update({ busy: "list", error: null });
    try {
      const data = decodeSnapshot(await send({ action: "list" }));
      update({ data, busy: null });
      schedule();
    } catch (error) {
      fail(error);
    }
  };
  return {
    repository,
    snapshot: () => view,
    subscribe: (notify: () => void) => {
      listeners.add(notify);
      if (listeners.size === 1) schedule(0);
      return () => {
        listeners.delete(notify);
        if (!listeners.size) stopTimer?.();
      };
    },
    refresh,
    selectRun: (run: ActionsRun) => {
      if (view.busy || view.selection) return;
      stopTimer?.();
      update({ selection: { action: runCommand(run), run }, error: null, notice: null });
    },
    selectWorkflow: async (workflow: ActionsWorkflow) => {
      if (view.busy || view.selection) return;
      stopTimer?.();
      update({ busy: "definition", error: null, notice: null });
      try {
        const source = await send({ action: "definition", id: workflow.id });
        let fields;
        try {
          fields = inputs(source);
        } catch {
          throw new Error("definition");
        }
        update({
          busy: null,
          selection: { action: "dispatch", workflow, fields },
          values: Object.fromEntries((fields ?? []).map((field) => [field.name, field.initial])),
        });
      } catch (error) {
        fail(error);
      }
    },
    edit: (name: string, value: string) => update({ values: { ...view.values, [name]: value } }),
    back: () => {
      if (view.busy) return;
      update({ selection: null, error: null, values: {} });
      schedule();
    },
    confirm: async () => {
      const selected = view.selection;
      if (!selected || !validInputs(view)) return;
      update({ busy: "write", error: null, notice: null });
      try {
        const result = await send(
          selected.action === "dispatch"
            ? {
                action: selected.action,
                id: selected.workflow.id,
                inputs: Object.fromEntries(Object.entries(view.values).filter(([, v]) => v !== "")),
              }
            : {
                action: selected.action,
                id: selected.run.id,
                sha: selected.run.sha,
                attempt: selected.run.attempt,
              },
        );
        if (result !== true) throw new Error("github");
        update({ busy: null, selection: null, values: {}, notice: accepted[selected.action] });
        schedule(1500);
      } catch (error) {
        fail(error);
      }
    },
  };
}
export type ActionsPanel = ReturnType<typeof createActionsPanel>;
