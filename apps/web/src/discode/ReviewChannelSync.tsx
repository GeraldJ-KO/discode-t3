import {
  reviewChannelUpdate,
  reviewThreadsByProject,
  unlinkedReviewThreads,
  type ReviewRouteRun,
} from "@t3tools/client-runtime/discode";
import { scopedProjectKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { executeAtomQuery } from "@t3tools/client-runtime/state/runtime";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import { AuthFilesystemWriteScope, AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { useEffect, useRef, useState } from "react";
import { useWorkflowEnvironmentIds } from "../components/workflows/useWorkflowEnvironmentIds";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useProjects, useQuietThreadShells } from "../state/entities";
import { useEnvironmentQuery } from "../state/query";
import { serverEnvironment } from "../state/server";
import { useEnvironmentScope } from "../state/session";
import { useRoomBook } from "./roomState";

export function ReviewChannelSync({ manual }: { manual: ScopedProjectRef | null }) {
  const enabled = useWorkflowEnvironmentIds();
  const projects = useProjects();
  const reviews = reviewThreadsByProject(useQuietThreadShells());
  if (!reviews.size) return null;
  return projects.map(({ id: projectId, environmentId, isScratch, archivedAt }) => {
    if (isScratch || archivedAt || !enabled.includes(environmentId)) return null;
    const key = scopedProjectKey({ environmentId, projectId });
    const threads = reviews.get(key);
    if (!threads || (manual && scopedProjectKey(manual) === key)) return null;
    const scratch = projects.find((p) => p.environmentId === environmentId && p.isScratch);
    return scratch ? (
      <ProjectReviews
        key={key}
        environmentId={environmentId}
        projectId={projectId}
        cwd={scratch.workspaceRoot}
        threads={threads}
      />
    ) : null;
  });
}

function ProjectReviews({
  environmentId,
  projectId,
  cwd,
  threads,
}: ScopedProjectRef & {
  cwd: string;
  threads: readonly EnvironmentThreadShell[];
}) {
  const writable = useEnvironmentScope(environmentId, AuthFilesystemWriteScope);
  const allowed = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const directory = useRoomBook(environmentId, projectId, cwd, "");
  const rooms = directory.book.rooms;
  const ready = writable && allowed && directory.ready && !directory.pending;
  const [history, setHistory] = useState<readonly ReviewRouteRun[]>([]);
  const unlinked = unlinkedReviewThreads(rooms, threads);
  const live = useEnvironmentQuery(
    writable && allowed && directory.ready && unlinked.length
      ? serverEnvironment.workflowsLive({ environmentId, input: {} })
      : null,
  );
  const { update, missing } = reviewChannelUpdate(rooms, unlinked, [
    ...(live.data?.runs ?? []),
    ...history,
  ]);
  const lookup = ready && live.data && !update ? missing : undefined;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Recover chats outside the live feed one run at a time.
  useEffect(() => {
    if (!lookup) return;
    let cancelled = false;
    const query = serverEnvironment.workflowRun({ environmentId, input: { runId: lookup } });
    void executeAtomQuery(appAtomRegistry, query).then((result) => {
      if (cancelled) return;
      const run = result._tag === "Success" ? result.value.run : null;
      setHistory((previous) => [
        ...previous,
        { runId: lookup, workflow: run?.workflow ?? "", tags: run?.tags },
      ]);
    });
    return () => {
      cancelled = true;
    };
  }, [environmentId, lookup]);

  const attempted = useRef({ signature: "", count: 0 });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Persist the workflow's channel assignments in the shared directory.
  useEffect(() => {
    if (!ready) return;
    if (!update) {
      attempted.current = { signature: "", count: 0 };
      return;
    }
    if (!live.data) return;
    const { id, room, linked } = update;
    const signature = JSON.stringify([id, linked]);
    if (attempted.current.signature !== signature) attempted.current = { signature, count: 0 };
    // Re-read and retry a concurrent directory edit once.
    if (attempted.current.count >= 2) return;
    attempted.current.count++;
    void directory.save({ ...room, linked }, id).then((saved) => {
      if (!saved) directory.refresh();
    });
  }, [ready, live.data, update, directory]);
  return null;
}
