import { useSyncExternalStore } from "react";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { useShownThreadRouteTarget } from "../hooks/useShownThreadRouteTarget";
import { useQuietThreadShells } from "../state/entities";
import { useEnvironments } from "../state/environments";

const selected = new Map<string, ThreadId>();
const selectionKey = (host: EnvironmentId, project?: ProjectId) => JSON.stringify([host, project]);
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export function useTerminalTarget(id: EnvironmentId, projectId?: ProjectId) {
  const { shownTarget } = useShownThreadRouteTarget();
  const explicit = useSyncExternalStore(subscribe, () => selected.get(selectionKey(id, projectId)));
  return explicit ? { environmentId: id, threadId: explicit }
    : shownTarget?.kind === "server" && shownTarget.threadRef.environmentId === id ? shownTarget.threadRef : null;
}

export function TerminalTarget({ id, projectId }: { id: EnvironmentId; projectId?: ProjectId | undefined }) {
  const ref = useTerminalTarget(id, projectId);
  const { environments } = useEnvironments();
  const label = environments.find(h => h.environmentId === id)?.label;
  const chats = useQuietThreadShells().filter(t => t.environmentId === id && !t.archivedAt && !t.workflowRun && !t.handoff);
  const chosen = chats.find(t => t.id === ref?.threadId && (!projectId || t.projectId === projectId));
  return <details className="dc-box" open={!chosen}>
    <summary>Command terminal · {chosen?.title ?? "Choose a chat"} · {label}</summary>
    <label>Attach fresh terminals to this saved chat on {label}
      <select value={chosen?.id ?? ""} onChange={e => {
        const thread = chats.find(t => t.id === e.target.value);
        if (thread) selected.set(selectionKey(id, projectId), thread.id);
        else selected.delete(selectionKey(id, projectId));
        listeners.forEach(fn => fn());
      }}>
        <option value="">Choose a working chat or follow the open chat</option>
        {chats.filter(t => !projectId || t.projectId === projectId).map(t =>
          <option key={t.id} value={t.id}>{t.title} · {t.id.slice(-7)}</option>)}
      </select>
    </label>
    <small>The terminal displays command output. Jobs use the configured automation project. No prompts are sent to this chat.</small>
  </details>;
}
