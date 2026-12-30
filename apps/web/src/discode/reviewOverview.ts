import { useAtomValue } from "@effect/atom-react";
import {
  projectSuffix,
  readyToMerge,
  pullRequestReviewStatus,
  reviewChatNumber,
  reviewChatTitle,
  reviewRevision,
  reviewRunsForEntry,
  reviewStatusForViewer,
  reviewThreadsByProject,
  reviewVerdict,
} from "@t3tools/client-runtime/discode";
import { scopedProjectKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentPullRequestEntry } from "@t3tools/client-runtime/pull-request-list-merge";
import { pullRequestHostAnswer } from "@t3tools/client-runtime/state/pull-requests";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import * as Atom from "effect/reactivity/Atom";
import { useEffect, useRef } from "react";
import { useWorkflowEnvironmentIds } from "../components/workflows/useWorkflowEnvironmentIds";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { pullRequestEnvironment, sharedPullRequestSummaryAtom } from "../state/pullRequests";
import { serverEnvironment } from "../state/server";
import { environmentThreadShells, threadEnvironment } from "../state/threads";
import { useOrchestrationCommand } from "../state/use-orchestration-command";

export const openPulls = ({ environmentId, projectId }: ScopedProjectRef) => ({
  environmentId,
  input: { state: "open", involvement: "all", limit: 99, projectId } as const,
});

const reviewRuns = Atom.family((key: string) => {
  const [environmentId, projectId, url] = JSON.parse(key) as [EnvironmentId, string, string];
  const workflow = "discode-github-review" + projectSuffix(projectId);
  return Atom.make((get) => {
    const live = get(serverEnvironment.workflowsLive({ environmentId, input: {} }));
    if (live._tag !== "Success")
      return { runs: [], failed: live._tag === "Failure", loading: true };
    const entry = { projectId, url };
    let runs = reviewRunsForEntry(entry, live.value.runs);
    if (!runs.length && live.value.workflows.some((w) => w.name === workflow)) {
      const history = get(
        serverEnvironment.workflowRunsAbout({ environmentId, input: { subject: url } }),
      );
      if (history._tag !== "Success")
        return { runs, failed: history._tag === "Failure", loading: true };
      runs = reviewRunsForEntry(entry, history.value.runs);
    }
    // Older workflows store the decision only in the summary. The feed shortens
    // large results to their first field (the head SHA).
    const latest = runs[0];
    if (latest?.status === "completed" && latest.result && !reviewVerdict(latest)) {
      const detail = get(
        serverEnvironment.workflowRun({ environmentId, input: { runId: latest.runId } }),
      );
      if (detail._tag === "Success") runs = [detail.value.run, ...runs.slice(1)];
      else return { runs, failed: detail._tag === "Failure", loading: true };
    }
    return { runs, failed: false, loading: false };
  });
});

const empty = Atom.make({ runs: [], failed: false, loading: false });
export function reviewRunsAtom(entry: ScopedProjectRef & { url: string }) {
  return reviewRuns(JSON.stringify([entry.environmentId, entry.projectId, entry.url]));
}

export function useReviewRuns(entry: EnvironmentPullRequestEntry) {
  const enabled = useWorkflowEnvironmentIds().includes(entry.environmentId);
  return useAtomValue(enabled ? reviewRunsAtom(entry) : empty);
}

const projects = Atom.make((get) =>
  reviewThreadsByProject(get(environmentThreadShells.quietThreadShellsAtom)),
);

type Rename = { environmentId: EnvironmentId; threadId: ThreadId; title: string };
type Overview = { ready: Map<string, string[]>; renames: Rename[] };
type ReviewCheckout = ScopedProjectRef & { enabled: boolean };
const projectLists = (key: string) =>
  (JSON.parse(key) as ReviewCheckout[]).map((ref) =>
    pullRequestHostAnswer(pullRequestEnvironment.list(openPulls(ref))),
  );
const overview = Atom.family((key: string) => {
  const refs = JSON.parse(key) as ReviewCheckout[];
  const lists = projectLists(key);
  return Atom.make((get) => {
    const ready = new Map<string, string[]>();
    const renames: Rename[] = [];
    const threads = get(projects);
    for (const [index, ref] of refs.entries()) {
      const { environmentId } = ref;
      const checkout = scopedProjectKey(ref);
      const chats = threads.get(checkout) ?? [];
      const list = get(lists[index]!);
      if (list._tag !== "Success") continue;
      const live = ref.enabled
        ? get(serverEnvironment.workflowsLive({ environmentId, input: {} }))
        : null;
      const workflow = "discode-github-review" + projectSuffix(ref.projectId);
      const recent =
        live?._tag === "Success" ? live.value.runs.filter((run) => run.workflow === workflow) : [];
      const subjects = new Set(recent.map((run) => run.subject?.url?.toLowerCase()));
      const open = new Map(
        list.value.entries
          .filter(
            (entry) =>
              entry.projectId === ref.projectId &&
              entry.state === "open" &&
              entry.host === "github.com",
          )
          .map((entry) => {
            const viewer = entry.viewer ?? list.value.viewers[entry.host];
            return [entry.number, viewer ? { ...entry, viewer } : entry] as const;
          }),
      );
      const managed = new Map(chats.map((chat) => [reviewChatNumber(chat), chat]));
      const past = new Map<number, string>();
      // Chats can outlive the open PR listing. Resolve their original subject
      // without treating the history as another open pull request.
      for (const chat of chats) {
        const number = reviewChatNumber(chat);
        if (!chat.workflowRun || (number && open.has(number))) continue;
        const { runId } = chat.workflowRun;
        let url = recent.find((run) => run.runId === runId || run.tags?.includes("chat-" + chat.id))
          ?.subject?.url;
        if (!url) {
          if (number && /^#\d+ - (Approved|Blocked)$/.test(chat.title)) continue;
          const detail = get(serverEnvironment.workflowRun({ environmentId, input: { runId } }));
          if (detail._tag === "Success") url = detail.value.run.subject?.url;
        }
        if (!url) continue;
        subjects.add(url.toLowerCase());
        if (number) past.set(number, url);
      }
      const urls: string[] = [];
      for (const number of [...open.keys(), ...past.keys()]) {
        const entry = open.get(number);
        const url = entry?.url ?? past.get(number)!;
        const chat = managed.get(number);
        const revision = entry
          ? reviewRevision(entry, get(sharedPullRequestSummaryAtom(environmentId, entry)))
          : null;
        if (revision && readyToMerge(revision)) {
          urls.push(url.toLowerCase());
        }
        if (live?._tag !== "Success" || (!chat && !subjects.has(url.toLowerCase()))) continue;
        const { runs, loading } = get(reviewRunsAtom({ ...ref, url }));
        if (loading || !runs.length) continue;
        const status = pullRequestReviewStatus(
          revision ?? { projectId: ref.projectId, url },
          runs,
          null,
          "",
        );
        if (revision && reviewStatusForViewer(revision, status) === "ready")
          urls.push(url.toLowerCase());
        if (!chat) continue;
        const title = reviewChatTitle(number, status);
        if (
          title !== chat.title &&
          runs.some(
            (run) => run.runId === chat.workflowRun?.runId || run.tags?.includes("chat-" + chat.id),
          )
        )
          renames.push({ environmentId, threadId: chat.id, title });
      }
      if (urls.length) ready.set(checkout, urls);
    }
    return { ready, renames };
  }).pipe(
    Atom.withEquality<Overview>(
      (a, b) =>
        JSON.stringify([[...a.ready], a.renames]) === JSON.stringify([[...b.ready], b.renames]),
    ),
  );
});

export function useReviewOverview(selected: ScopedProjectRef | null) {
  const enabled = useWorkflowEnvironmentIds();
  const threads = useAtomValue(projects);
  const refs = new Map<string, ScopedProjectRef>();
  for (const [key, chats] of threads) {
    const { environmentId, projectId } = chats[0]!;
    if (enabled.includes(environmentId)) refs.set(key, { environmentId, projectId });
  }
  if (selected) refs.set(scopedProjectKey(selected), selected);
  const key = JSON.stringify(
    [...refs.values()].map(({ environmentId, projectId }) => ({
      environmentId,
      projectId,
      enabled: enabled.includes(environmentId),
    })),
  );
  const { ready, renames } = useAtomValue(overview(key));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Refresh the shared open PR lists while the project rail is visible.
  useEffect(() => {
    const lists = projectLists(key);
    if (!lists.length) return;
    const refresh = () => {
      if (document.hidden) return;
      for (const list of lists)
        if (!appAtomRegistry.get(list).waiting) appAtomRegistry.refresh(list);
    };
    const timer = window.setInterval(refresh, 60_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [key]);
  const rename = useOrchestrationCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });
  const sent = useRef(new Set<string>());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keep managed review titles on the host in step with the review verdict.
  useEffect(() => {
    const previous = sent.current;
    sent.current = new Set();
    for (const { environmentId, threadId, title } of renames) {
      const id = JSON.stringify([environmentId, threadId, title]);
      sent.current.add(id);
      if (!previous.has(id)) void rename({ environmentId, input: { threadId, title } });
    }
  }, [renames, rename]);
  return ready;
}
