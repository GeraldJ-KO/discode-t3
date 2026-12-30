import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { resolveWorktreeRepositorySelection } from "@t3tools/client-runtime/state/thread-repositories";
import { resolveDefaultWorktreeBaseBranch } from "@t3tools/client-runtime/state/vcs";
import { resolveSendEnvMode } from "@t3tools/shared/projectSettings";
import { useGT } from "gt-react";
import { useWorktreeRepositoryChoices } from "../hooks/useWorktreeRepositoryChoices";
import { newThreadWorkspace } from "../lib/retargetDraftWorkspace";
import { readEnvironment } from "../state/environments";
import { useAtomCommand } from "../state/use-atom-command";
import { vcsEnvironment } from "../state/vcs";
import { ensureWorktreeLayoutApproved } from "../worktreeLayoutApproval";
import {
  readWorktreeBaseBranch,
  useRememberedWorktreeRepositories,
} from "../worktreeRepositoryChoiceStore";

export function useChannelWorkspace(project: EnvironmentProject) {
  const gt = useGT();
  const readRefs = useAtomCommand(vcsEnvironment.readRefs, { reportFailure: false });
  const folders = useWorktreeRepositoryChoices(project);
  const chosen = useRememberedWorktreeRepositories(project);
  const { environmentId, id: projectId, workspaceRoot: projectCwd } = project;

  return async () => {
    const local = { status: "proceed", branch: null, prepareWorktree: undefined } as const;
    if (project.isScratch) return local;
    const unavailable = {
      status: "blocked",
      message: gt`The environment request failed.`,
    } as const;
    if (!readEnvironment(environmentId)?.serverConfig) return unavailable;
    const signal = AbortSignal.timeout(10_000);
    const { envMode, startFromOrigin } = await newThreadWorkspace(
      { environmentId, projectId },
      signal,
    );
    if (signal.aborted || !readEnvironment(environmentId)?.serverConfig) return unavailable;
    if (envMode === "local") return local;

    const result = await readRefs(
      { environmentId, input: { cwd: projectCwd, limit: 2 } },
      { signal },
    );
    if (result._tag !== "Success") return unavailable;
    const { isRepo, refs } = result.value;
    if (
      resolveSendEnvMode({
        requestedEnvMode: envMode,
        isGitRepo: isRepo,
        tracksGitRepositories: folders.tracksGitRepositories,
      }) === "local"
    )
      return local;

    const branch = isRepo ? resolveDefaultWorktreeBaseBranch(refs) : null;
    if (isRepo && !branch) {
      return {
        status: "blocked",
        message: gt`Select a base branch before sending in New worktree mode.`,
      } as const;
    }
    const { strategyRepositories } = resolveWorktreeRepositorySelection({
      choices: folders.choices,
      chosen,
    });
    const approval = await ensureWorktreeLayoutApproved({
      environmentId,
      projectId,
      projectTitle: project.title,
    });
    if (approval.status !== "proceed") return approval;
    return {
      status: "proceed",
      branch,
      prepareWorktree: {
        projectCwd,
        baseBranch: branch ?? (readWorktreeBaseBranch(project) || "HEAD"),
        startFromOrigin,
        ...(strategyRepositories ? { repositories: strategyRepositories } : {}),
      },
    } as const;
  };
}
