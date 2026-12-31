import { toServerClock } from "@t3tools/client-runtime/clock";
import {
  observedReviewPoll,
  projectSuffix,
  pullRequestReviewStatus,
  reviewHeadKey,
  reviewRevision,
  reviewStatusForViewer,
  reviewPollTime,
  reviewThreadId,
} from "@t3tools/client-runtime/discode";
import { scopeThreadRef, scopedProjectKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentPullRequestEntry } from "@t3tools/client-runtime/pull-request-list-merge";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import type { WorkflowRunsSnapshot } from "@t3tools/contracts/workflow";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { ClockIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { useWorkflowEnvironmentIds } from "../components/workflows/useWorkflowEnvironmentIds";
import { useLocalStorage, writeLocalStorageValue } from "../hooks/useLocalStorage";
import { useNowSecond } from "../hooks/useNowSecond";
import { cn } from "../lib/utils";
import { useQuietThreadShell } from "../state/entities";
import { useSharedPullRequestSummary } from "../state/pullRequests";
import { useEnvironmentQuery } from "../state/query";
import { serverEnvironment } from "../state/server";
import { useReviewTargets } from "./projectHosts";
import { useConnectedEnvironmentIds } from "../state/environments";
import { useReviewRuns } from "./reviewOverview";
import { WorkingIndicator } from "./WorkingIndicator";

function useReviews({ environmentId }: ScopedProjectRef) {
  const enabled = useWorkflowEnvironmentIds().includes(environmentId);
  const live = useEnvironmentQuery(
    enabled ? serverEnvironment.workflowsLive({ environmentId, input: {} }) : null,
  );
  return { enabled, live };
}

export function useReviewSchedule(
  project: ScopedProjectRef,
  snapshot: WorkflowRunsSnapshot | null,
) {
  const name = "discode-github-sync" + projectSuffix(project.projectId);
  const sync = snapshot?.workflows.find((w) => w.name === name);
  const interval = sync?.triggers.find((t) => t.startsWith("every "));
  const key = "discode:poll:" + scopedProjectKey(project) + ":" + interval;
  const observed =
    interval && !snapshot?.nextRuns ? observedReviewPoll(snapshot?.runs ?? [], name) : null;
  const [last] = useLocalStorage(key, "", Schema.String);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keep the last scheduled tick when an older host removes an idle poll from the feed.
  useEffect(() => {
    if (observed && observed > last)
      writeLocalStorageValue(key, observed, "", Schema.String, { keepRejected: true });
  }, [observed, key, last]);
  const deadline = snapshot?.nextRuns?.[name] ?? (interval && !snapshot?.nextRuns ? last : null);
  const active = snapshot?.runs.some((r) => r.workflow === name && r.status === "running");
  return { deadline, active, interval };
}

function Countdown({
  next,
  environmentId,
  interval,
}: {
  next: string;
  environmentId: ScopedProjectRef["environmentId"];
  interval: string | undefined;
}) {
  const gt = useGT();
  const now = toServerClock(environmentId, useNowSecond());
  const time = reviewPollTime(next, now);
  if (interval && now > Date.parse(next) + 10_000) return gt`PR checks ${interval}`;
  return (
    <time dateTime={next} className="tabular-nums">
      {time ? gt`Next PR check in ${time}` : gt`PR check due`}
    </time>
  );
}

function Schedule({ project, label }: { project: ScopedProjectRef; label?: string }) {
  const gt = useGT();
  const { enabled, live } = useReviews(project);
  const { deadline, active, interval } = useReviewSchedule(project, live.data);
  if (label && !interval && !deadline && !active) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5 px-2 py-1 text-xs text-muted-foreground">
      {active && !live.error && !live.data?.definition?.problem ? (
        <WorkingIndicator />
      ) : (
        <ClockIcon aria-hidden className="size-3.5" />
      )}
      {label && <span>{label}</span>}
      {live.error || live.data?.definition?.problem ? (
        gt`Polling unavailable`
      ) : enabled && !live.data ? (
        gt`Checking schedule…`
      ) : active ? (
        gt`Checking pull requests…`
      ) : deadline ? (
        <Countdown next={deadline} environmentId={project.environmentId} interval={interval} />
      ) : interval ? (
        gt`PR checks ${interval}`
      ) : (
        gt`Automatic PR checks off`
      )}
    </div>
  );
}

export function ReviewSchedules({
  project,
  entries,
}: {
  project: ScopedProjectRef | null;
  entries: readonly EnvironmentPullRequestEntry[];
}) {
  const target = useReviewTargets();
  const online = useConnectedEnvironmentIds();
  const gt = useGT();
  if (project) {
    const host = target(project);
    return online.includes(host.environmentId) ? (
      <Schedule key={scopedProjectKey(host)} project={host} />
    ) : (
      <span className="px-2 text-xs text-muted-foreground">
        {gt`PR review host`} · {gt`Offline`}
      </span>
    );
  }
  const projects = new Map(
    entries
      .filter((e) => e.host.toLowerCase() === "github.com")
      .map((entry) => [scopedProjectKey(target(entry)), entry]),
  );
  return Array.from(
    projects,
    ([key, entry]) =>
      online.includes(target(entry).environmentId) && (
        <Schedule key={key} project={target(entry)} label={entry.repository} />
      ),
  );
}

function ReviewState({ entry }: { entry: EnvironmentPullRequestEntry }) {
  const gt = useGT();
  const { environmentId } = entry;
  const { runs, failed, loading } = useReviewRuns(entry);
  const chat = useQuietThreadShell(scopeThreadRef(environmentId, reviewThreadId(entry)));
  const [head] = useLocalStorage(reviewHeadKey(entry), "", Schema.String);
  const summary = useSharedPullRequestSummary(environmentId, entry);
  const revision = reviewRevision(entry, summary);
  const status = reviewStatusForViewer(
    revision,
    pullRequestReviewStatus(revision, runs, chat, head),
  );
  const labels = {
    merge: gt`Ready to merge`,
    ready: gt`Ready for approval`,
    approved: gt`Approved`,
    blocked: gt`Blocked`,
    reviewed: gt`Reviewed`,
    reviewing: gt`Reviewing`,
    unreviewed: gt`Not reviewed`,
    updated: gt`Updated since review`,
    queued: gt`Queued`,
    waiting: gt`Awaiting approval`,
    paused: gt`Review paused`,
  };
  if (status === "unreviewed" && failed) return gt`Status unavailable`;
  if (status === "unreviewed" && loading) return gt`Checking…`;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1",
        (status === "ready" || status === "merge") && "font-semibold text-success",
        status === "blocked" && "font-semibold text-destructive",
        (status === "updated" || status === "paused") && "text-warning",
        status === "reviewing" && "text-foreground",
        status === "queued" && "text-info",
      )}
    >
      {status === "reviewing" ? (
        <WorkingIndicator />
      ) : (
        <span aria-hidden className="size-1.5 rounded-full bg-current" />
      )}
      {labels[status]}
    </span>
  );
}

export function ReviewBadge({ entry }: { entry: EnvironmentPullRequestEntry }) {
  const [visible, setVisible] = useState(false);
  return (
    <span
      className="min-h-4 text-xs text-muted-foreground"
      ref={(element) => {
        if (!element || visible) return;
        const observer = new IntersectionObserver(([row]) => {
          if (row?.isIntersecting) setVisible(true);
        });
        observer.observe(element);
        return () => observer.disconnect();
      }}
    >
      {visible && <ReviewState entry={entry} />}
    </span>
  );
}
