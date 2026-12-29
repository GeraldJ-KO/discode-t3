import { threadRuntimeIsActive, type EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";

export function workingChatIdle(t: EnvironmentThreadShell) {
  return !t.archivedAt && !t.handoff && !t.remoteWorking && !t.blockedOnThreadWait &&
    !t.hasPendingUserInput && !t.hasPendingApprovals && !t.pendingSubagentRequest &&
    !t.pendingBackgroundTasks.length && !t.runningSubagentCount && !threadRuntimeIsActive(t.runtime);
}

