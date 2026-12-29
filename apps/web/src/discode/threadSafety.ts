import { threadRuntimeIsActive, type EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { resolveProjectScripts } from "@t3tools/shared/projectScripts";
import { readProject } from "../state/entities";
import { readEnvironment } from "../state/environments";

// Re-read before each dispatch. The project settings can change on another
// device between a confirmation and the last chat in a long settlement.
export function readSettlementPolicy(environmentId: EnvironmentId, projectId: ProjectId) {
  const host = readEnvironment(environmentId);
  const project = readProject({ environmentId, projectId });
  if (!host?.serverConfig || host.connection.phase !== "connected" || !project || project.archivedAt) return null;
  const scripts = resolveProjectScripts(host.serverConfig.settings, project).filter(script => script.runOnSettle);
  return { root: project.workspaceRoot, scripts };
}

export function workingChatIdle(t: EnvironmentThreadShell) {
  return !t.archivedAt && !t.handoff && !t.remoteWorking && !t.blockedOnThreadWait &&
    !t.hasPendingUserInput && !t.hasPendingApprovals && !t.pendingSubagentRequest &&
    !t.pendingBackgroundTasks.length && !t.runningSubagentCount && !threadRuntimeIsActive(t.runtime);
}

