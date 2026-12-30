import type { ChannelPost } from "@t3tools/client-runtime/discode";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { readThreadShell } from "../state/entities";
import { environmentThreadDetails, startComposerTurn } from "../state/threads";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { DEFAULT_INTERACTION_MODE } from "../types";
import { workingChatIdle } from "./threadSafety";
import type { useChannelWorkspace } from "./useChannelWorkspace";

type Workspace = Extract<
  Awaited<ReturnType<ReturnType<typeof useChannelWorkspace>>>,
  { status: "proceed" }
>;

export function useChannelSend(
  project: EnvironmentProject,
  runtimeMode: EnvironmentThreadShell["runtimeMode"],
) {
  const { environmentId: id, id: projectId } = project;
  const send = useOrchestrationCommand(startComposerTurn, { reportFailure: false });
  return async (
    post: ChannelPost,
    agent: ChannelPost["to"][number],
    workspace?: Workspace,
    title?: string,
  ) => {
    if (!agent.commandId) return false;
    const ref = scopeThreadRef(id, agent.threadId);
    const shell = readThreadShell(ref);
    if (
      shell &&
      (shell.projectId !== projectId ||
        shell.workflowRun ||
        shell.settledOverride === "settled" ||
        !workingChatIdle(shell))
    )
      return false;
    if (!shell && (!agent.create || !workspace)) return false;
    const modelSelection = agent.modelSelection ?? shell?.modelSelection;
    if (!modelSelection || (shell && modelSelection.instanceId !== shell.modelSelection.instanceId))
      return false;
    if (
      shell &&
      appAtomRegistry
        .get(environmentThreadDetails.threadAtom(ref))
        ?.projection.messages.some((m) => m.id === agent.messageId)
    )
      return true;
    const bootstrap =
      !shell && workspace
        ? {
            createThread: {
              projectId,
              title: ("@" + agent.name + " · " + (title ?? post.text.split("\n")[0])).slice(0, 100),
              modelSelection,
              runtimeMode,
              interactionMode: DEFAULT_INTERACTION_MODE,
              branch: workspace.branch,
              worktreePath: null,
              createdAt: post.at,
            },
            ...(workspace.prepareWorktree
              ? { prepareWorktree: workspace.prepareWorktree, runSetupScript: true }
              : {}),
          }
        : undefined;
    const response = await send({
      environmentId: id,
      input: {
        commandId: agent.commandId,
        threadId: agent.threadId,
        runtimeMode: shell?.runtimeMode ?? runtimeMode,
        modelSelection,
        ...(bootstrap ? { bootstrap } : {}),
        interactionMode: shell?.interactionMode ?? DEFAULT_INTERACTION_MODE,
        dispatchMode: "start",
        resendAfterSocketLoss: false,
        message: {
          messageId: agent.messageId,
          role: "user",
          attachments: [],
          text:
            "[Channel · " +
            post.to.map((m) => "@" + m.name).join(" ") +
            " · you are @" +
            agent.name +
            "]\n" +
            post.text,
        },
      },
    });
    return response._tag === "Success";
  };
}
