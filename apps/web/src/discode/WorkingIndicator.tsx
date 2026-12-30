import { workflowRunState } from "@t3tools/client-runtime/workflows";
import type { WorkflowRun } from "@t3tools/contracts/workflow";
import { useMessages } from "gt-react";

export function WorkingIndicator() {
  return (
    <svg
      aria-hidden="true"
      data-working=""
      className="inline-block size-4 shrink-0 fill-discode-working-foreground align-middle"
      viewBox="0 0 16 16"
    >
      <circle cx="8" cy="8" r="8" className="fill-discode-working" />
      <circle cx="4.25" cy="8" r="1.2" />
      <circle cx="8" cy="8" r="1.2" />
      <circle cx="11.75" cy="8" r="1.2" />
    </svg>
  );
}

export function JobStatus({ run }: { run: WorkflowRun }) {
  const state = workflowRunState({ run, children: [], questions: [] }, useMessages());
  return state.tone === "working" ? (
    <span className="inline-flex items-center gap-1 align-middle">
      <WorkingIndicator />
      {state.word}
    </span>
  ) : (
    run.status
  );
}

export function ChatSignal({ state }: { state: string }) {
  return state === "working" || state === "preparing" ? (
    <WorkingIndicator />
  ) : (
    <i aria-hidden="true" data-chat-signal="" data-status={state} />
  );
}
