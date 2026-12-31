import {
  pullRequestReviewPrompt,
  reviewAgents,
  reviewChannel,
  reviewHeadKey,
  reviewThreadId,
  type ChannelPost,
} from "@t3tools/client-runtime/discode";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentPullRequestEntry } from "@t3tools/client-runtime/pull-request-list-merge";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { AuthFilesystemWriteScope, AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import {
  CommandId,
  ThreadId,
  type EnvironmentId,
  type ProjectId,
} from "@t3tools/contracts/baseSchemas";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { resolveNewThreadModelSelection } from "@t3tools/shared/usageLimits";
import { useGT } from "gt-react";
import * as Schema from "effect/Schema";
import { writeLocalStorageValue } from "../hooks/useLocalStorage";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { toastManager } from "../components/ui/toast";
import { useWorkflowEnvironmentIds } from "../components/workflows/useWorkflowEnvironmentIds";
import { useEnvironmentSettings } from "../hooks/useSettings";
import { newMessageId, randomUUID } from "../lib/utils";
import { resolveProjectDefaultProviderModelSelection } from "../providerInstances";
import {
  useProjects,
  useQuietThreadShells,
  readThreadShell,
  waitForThreadShell,
} from "../state/entities";
import { executeAtomQuery } from "@t3tools/client-runtime/state/runtime";
import { useThreadActions } from "../hooks/useThreadActions";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { orchestrationEnvironment } from "../state/orchestration";
import { environmentThreadShells, threadFamilies } from "../state/threads";
import { waitForAtomValue } from "../state/waitForAtomValue";
import { workingChatIdle } from "./threadSafety";
import { useHostActions } from "./hostActions";
import {
  useConnectedEnvironmentIds,
  useEnvironmentProvidersIgnoringCheckedAt,
} from "../state/environments";
import { projectEnvironment } from "../state/projects";
import { useEnvironmentQuery } from "../state/query";
import { serverEnvironment } from "../state/server";
import { useEnvironmentScope } from "../state/session";
import { useAtomCommand } from "../state/use-atom-command";
import { useAgents } from "./agentAddress";
import { openChannel } from "./directory";
import { useRoomBook } from "./roomState";
import { useAutomationHosts, useProjectGroup } from "./projectHosts";
import { useChannelSend } from "./useChannelSend";
import { useChannelWorkspace } from "./useChannelWorkspace";
import { configFrom, projectSuffix, workflowFile } from "./workflowBundle";

type Request = { entry: EnvironmentPullRequestEntry; done: () => void };

export default function ReviewChat({ entry, done }: Request) {
  const group = useProjectGroup(entry);
  const { github, pending } = useAutomationHosts(
    group?.projectKey ?? "",
    group?.memberProjectRefs ?? [],
  );
  if (pending && !github) return null;
  return <PinnedReview entry={github ? { ...entry, ...github } : entry} done={done} />;
}

function PinnedReview({ entry, done }: Request) {
  const [pinned] = useState(entry);
  return <ReviewOnHost entry={pinned} done={done} />;
}

function ReviewOnHost({ entry, done }: Request) {
  const gt = useGT();
  const { environmentId, projectId } = entry;
  const projects = useProjects().filter((p) => p.environmentId === environmentId && !p.archivedAt);
  const project = projects.find((p) => p.id === projectId && !p.isScratch);
  const cwd = projects.find((p) => p.isScratch)?.workspaceRoot;
  const connected = useConnectedEnvironmentIds().includes(environmentId);
  const allowed = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const writable = useEnvironmentScope(environmentId, AuthFilesystemWriteScope);
  const open = useAtomCommand(projectEnvironment.openScratch);
  const opening = useRef(false);
  const available = !!project && connected && allowed && writable;
  const prepare = useEffectEvent(async () => {
    if (opening.current) return;
    opening.current = true;
    if (available) {
      const result = await open({ environmentId, input: {} });
      if (result._tag === "Success") return;
    } else {
      toastManager.add({
        type: "error",
        title: gt`Connect to this checkout with write access to open its channels.`,
      });
    }
    done();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Open the host scratch project when its channel directory is missing.
  useEffect(() => {
    if (!available || !cwd) void prepare();
  }, [available, cwd]);
  return available && project && cwd ? (
    <StartReview entry={entry} done={done} project={project} cwd={cwd} />
  ) : null;
}

async function reviewRun(environmentId: EnvironmentId, runId: string, sync: boolean) {
  const atom = serverEnvironment.workflowRun({ environmentId, input: { runId } });
  const ready = await waitForAtomValue({
    registry: appAtomRegistry,
    atom,
    timeoutMs: 30_000,
    predicate: (r) =>
      r._tag === "Failure" ||
      (r._tag === "Success" &&
        (r.value.run.endedAt !== null ||
          r.value.run.status === "paused" ||
          (!sync &&
            r.value.steps.some(
              (s) => (s.kind === "ask" && s.status === "running") || s.threadId !== null,
            )))),
  });
  const result = appAtomRegistry.get(atom);
  return ready && result._tag === "Success" ? result.value : null;
}

async function existingReview(
  environmentId: EnvironmentId,
  projectId: ProjectId,
  threadId: ThreadId,
  actions: ReturnType<typeof useThreadActions>,
) {
  const ref = scopeThreadRef(environmentId, threadId);
  const release = threadFamilies.mount(appAtomRegistry, environmentId, threadId);
  try {
    const shell =
      readThreadShell(ref) ??
      (await threadFamilies.readWithFamily(appAtomRegistry, environmentId, threadId, () =>
        readThreadShell(ref),
      ));
    if (shell && (shell.projectId !== projectId || shell.handoff)) throw Error();
    if (!shell || shell.archivedAt) {
      const archive = await executeAtomQuery(
        appAtomRegistry,
        orchestrationEnvironment.archivedShellSnapshot({ environmentId, input: {} }),
        { refresh: true },
      );
      if (archive._tag !== "Success") throw Error();
      const archived = archive.value.threads.find((t) => t.id === threadId);
      if (!archived) return null;
      if (
        archived.projectId !== projectId ||
        archived.handoff ||
        (await actions.unarchiveThread(ref))._tag !== "Success"
      )
        throw Error();
    }
    if (!shell || shell.archivedAt || shell.settledOverride === "settled") {
      if ((await actions.unsettleThread(ref))._tag !== "Success") throw Error();
      const active = await waitForAtomValue({
        registry: appAtomRegistry,
        atom: environmentThreadShells.threadShellAtom(ref),
        predicate: (t) => !!t && !t.archivedAt && t.settledOverride !== "settled",
        timeoutMs: 5_000,
      });
      if (!active) throw Error();
    }
    return readThreadShell(ref);
  } finally {
    release();
  }
}

function StartReview({
  entry,
  done,
  project,
  cwd,
}: Request & { project: EnvironmentProject; cwd: string }) {
  const gt = useGT();
  const { environmentId, projectId } = entry;
  const actions = useThreadActions();
  const terminal = useQuietThreadShells().find(
    (t) =>
      t.environmentId === environmentId &&
      t.projectId === projectId &&
      !t.workflowRun &&
      !t.handoff &&
      !t.archivedAt,
  );
  const host = useHostActions(
    environmentId,
    projectId,
    terminal ? scopeThreadRef(environmentId, terminal.id) : undefined,
  );
  const [agents] = useAgents();
  const settings = useEnvironmentSettings(environmentId);
  const defaults = resolveProjectSettings(settings, projectId, project).settings;
  const providers = useEnvironmentProvidersIgnoringCheckedAt().get(environmentId) ?? [];
  const prepareWorkspace = useChannelWorkspace(project);
  const send = useChannelSend(project, defaults.defaultRuntimeMode);
  const directory = useRoomBook(environmentId, projectId, cwd, "");
  const enabled = useWorkflowEnvironmentIds().includes(environmentId);
  const definitions = useEnvironmentQuery(
    enabled ? serverEnvironment.workflowDefinition({ environmentId, input: {} }) : null,
  );
  const problem = directory.problem || definitions.error;
  const ready =
    directory.ready &&
    !directory.pending &&
    (!enabled || (!!definitions.data && !definitions.isPending));
  const started = useRef(false);
  const start = useEffectEvent(async () => {
    if (started.current) return;
    started.current = true;
    const fail = (title: string) => toastManager.add({ type: "error", title });
    const unavailable = gt`Check the review channel and reviewers in Developer tools → Reviews.`;
    try {
      if (problem) return fail(problem);
      const file = definitions.data?.files.find(
        (f) => f.name === workflowFile(projectSuffix(projectId)),
      );
      const config = file && configFrom(file.source);
      if (file && (!config || config.project !== project.workspaceRoot)) return fail(unavailable);
      const github = config?.github;
      if (
        !/^[\w.-]+\/[\w.-]+$/.test(entry.repository) ||
        (github?.repository && github.repository.toLowerCase() !== entry.repository.toLowerCase())
      )
        return fail(unavailable);
      const routes = github?.routes ?? [];
      const rule = routes.find((r) => r.match === entry.baseBranch) ?? routes.find((r) => !r.match);
      if (routes.length && !rule) return fail(unavailable);
      const destination = reviewChannel(directory.book.rooms, rule?.roomId);
      if (!destination) return fail(unavailable);
      const ref = scopeProjectRef(environmentId, projectId);
      const roomId = destination.id ?? "group-" + randomUUID();
      const link = async (threadId: ThreadId) => {
        const linked = destination.room.linked ?? [];
        if (linked.includes(threadId)) return true;
        if (!(await directory.save({ ...destination.room, linked: [...linked, threadId] }, roomId)))
          return false;
        return true;
      };
      const open = (id: ThreadId) =>
        openChannel(ref, roomId, "conversation", destination.room.name, id);
      const delivery = gt`Review delivery was not confirmed. Check the chat before retrying.`;
      const saveError = gt`Could not save the review chat. Refresh the channel and try again.`;
      if (github?.repository && github.requireComment !== undefined) {
        const suffix = projectSuffix(projectId);
        const workflow = "discode-github-review" + suffix;
        const about = await executeAtomQuery(
          appAtomRegistry,
          serverEnvironment.workflowRunsAbout({
            environmentId,
            input: { subject: entry.url },
          }),
          { refresh: true },
        );
        if (about._tag !== "Success") return fail(unavailable);
        const runs = about.value.runs.filter((r) => r.workflow === workflow && r.version === 3);
        const previous = runs.flatMap((r) => r.tags ?? []).find((t) => t.startsWith("chat-"));
        if (previous)
          await existingReview(environmentId, projectId, ThreadId.make(previous.slice(5)), actions);
        const active = runs.find((r) => !r.endedAt && r.status !== "paused");
        let runId = active?.runId;
        if (!runId) {
          if (host.disabled) return fail(host.disabled);
          let syncId = "";
          const launched = await host.start(
            "discode-github-sync",
            { number: entry.number, manual: true },
            "discode-" + randomUUID(),
            suffix,
            (id) => {
              syncId = id;
            },
          );
          if (!launched) return fail(delivery);
          const sync = await reviewRun(environmentId, syncId, true);
          const result = sync?.run.result;
          if (
            !result ||
            typeof result !== "object" ||
            !("started" in result) ||
            !Array.isArray(result.started) ||
            typeof result.started[0] !== "string"
          )
            return fail(sync?.run.detail || delivery);
          runId = result.started[0];
        }
        const run = await reviewRun(environmentId, runId, false);
        const step = run?.steps.find((s) => s.kind === "agent" && s.threadId);
        if (run?.run.workflow !== workflow || !step?.threadId || step.environmentId) {
          if (run?.run.status === "waiting" || run?.run.status === "paused" || !run) {
            window.dispatchEvent(
              new CustomEvent("discode:jobs", {
                detail: { environmentId, projectId, filter: "github" },
              }),
            );
          }
          if (run?.run.status !== "waiting") fail(run?.run.detail || delivery);
          return;
        }
        const id = ThreadId.make(step.threadId);
        const target = scopeThreadRef(environmentId, id);
        if (!(await waitForThreadShell(target)) || readThreadShell(target)?.projectId !== projectId)
          return fail(delivery);
        if (!(await link(id))) return fail(saveError);
        open(id);
        return;
      }

      const threadId = reviewThreadId(entry);
      const known = Object.values(directory.book.rooms).some((r) => r.linked?.includes(threadId));
      const shell =
        known || readThreadShell(scopeThreadRef(environmentId, threadId))
          ? await existingReview(environmentId, projectId, threadId, actions)
          : null;
      if (shell && !workingChatIdle(shell)) {
        open(threadId);
        return;
      }
      const fallback = resolveNewThreadModelSelection({
        defaultSelection:
          defaults.defaultModelSelection ??
          resolveProjectDefaultProviderModelSelection(providers, settings, projectId),
        fallbackSelection: settings.fallbackModelSelection ?? null,
        providers,
        settings,
        projectId,
        now: Date.now(),
      });
      const reviewer = reviewAgents(
        shell ? [] : (rule?.assignees.slice(0, 1) ?? []),
        agents,
        shell?.modelSelection ?? fallback.selection,
      )[0];
      if (
        !reviewer ||
        !providers.some(
          (p) =>
            p.instanceId === reviewer.modelSelection.instanceId &&
            p.enabled &&
            p.availability !== "unavailable",
        )
      )
        return fail(unavailable);
      const workspace = shell ? undefined : await prepareWorkspace();
      if (workspace?.status === "cancelled") return;
      if (workspace?.status === "blocked") return fail(workspace.message);
      const agent = {
        ...reviewer,
        threadId,
        create: !shell,
        messageId: newMessageId(),
        commandId: CommandId.make(randomUUID()),
      };
      const post: ChannelPost = {
        id: randomUUID(),
        at: new Date().toISOString(),
        text: pullRequestReviewPrompt(entry, rule, !!shell),
        to: [agent],
      };
      if (!(await link(threadId))) return fail(saveError);
      if (!(await send(post, agent, workspace, "#" + entry.number + " · " + entry.title)))
        return fail(delivery);
      writeLocalStorageValue(reviewHeadKey(entry), entry.headSha ?? "", "", Schema.String, {
        keepRejected: true,
      });
      open(threadId);
    } catch {
      fail(gt`The environment request failed.`);
    } finally {
      done();
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Dispatch the pending request once the host directory and workflow definition arrive.
  useEffect(() => {
    if (problem || ready) void start();
  }, [ready, problem]);
  return null;
}
