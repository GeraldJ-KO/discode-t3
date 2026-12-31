import { EnvironmentId, MessageId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";
import {
  Room,
  channelReplica,
  deriveDirectory,
  projectChannels,
  rebaseRoom,
  stampRoom,
  appendChatPost,
  bindRecipient,
  channelChats,
  channelThreadLists,
  chatRecipients,
  roomChats,
  projectSuffix,
  observedReviewPoll,
  pullRequestReviewStatus,
  reviewChannelUpdate,
  reviewChatNumber,
  reviewChatTitle,
  reviewThreadsByProject,
  unlinkedReviewThreads,
  unlinkChannelThread,
  reviewPollTime,
  reviewThreadId,
  withChat,
} from "./discode.ts";
import { scopedProjectKey } from "./environment/scoped.ts";
import { presentThreadShell } from "./state/models.ts";
import { v2ThreadShell } from "./state/orchestrationV2TestFixtures.ts";

const agent = {
  name: "claude",
  modelSelection: {
    instanceId: ProviderInstanceId.make("claudeAgent"),
    model: "opus",
    options: [
      { id: "effort", value: "high" },
      { id: "fast", value: true },
    ],
  },
};

it("keeps the original transcript and delivery IDs when the last chat settles and a new one starts", () => {
  const decode = Schema.decodeUnknownSync(Room);
  const room = decode({
    name: "Engineering",
    members: [{ name: "claude", threadId: "first" }],
    items: [],
    pages: ["page-one"],
    posts: [
      {
        id: "old",
        at: "2026-01-01",
        text: "Original",
        to: [{ name: "claude", threadId: "first", messageId: "m1", commandId: "c1" }],
      },
    ],
  });
  const original = channelChats(room, new Map()).current;
  const settled = withChat(room, { ...original, settled: true });
  const next = channelChats(settled, new Map()).current;
  expect(next.members).toEqual([]);
  expect(next.posts).toBeUndefined();
  const recipient = bindRecipient(next, agent, new Map(), () => ThreadId.make("second"));
  const posted = appendChatPost(next, {
    id: "new",
    at: "2026-01-02",
    text: "Another change",
    to: [{ ...recipient, messageId: MessageId.make("m2") }],
  });
  const updated = decode(JSON.parse(JSON.stringify(withChat(settled, posted))));
  expect(roomChats(updated)[1]).toEqual({ ...original, settled: true });
  const reopened = withChat(updated, { ...original, settled: false });
  expect(channelChats(reopened, new Map()).visible.map((chat) => chat.id)).toEqual([
    next.id,
    original.id,
  ]);
  expect(roomChats(updated)[0]?.posts?.[0]?.to[0]).toMatchObject({
    threadId: "second",
    create: true,
    modelSelection: agent.modelSelection,
  });
});

it("distinguishes approval from active review and compares the reviewed commit within a checkout", () => {
  const url = "https://github.com/team/repo/pull/12";
  const entry = { projectId: "one", repository: "team/repo", number: 12, headSha: "new", url };
  const run = {
    workflow: "discode-github-review" + projectSuffix("one"),
    runId: "review",
    status: "completed" as const,
    startedAt: "2026-12-29T10:00:00Z",
    subject: { kind: "url", address: { url }, key: url, title: "", url },
    result: { head: "old" },
  };
  const status = (runs: Parameters<typeof pullRequestReviewStatus>[1]) =>
    pullRequestReviewStatus(entry, runs, null, "");
  expect(status([])).toBe("unreviewed");
  expect(status([{ ...run, workflow: "discode-github-review" + projectSuffix("two") }])).toBe(
    "unreviewed",
  );
  expect(status([{ ...run, subject: { ...run.subject, url: url + "3" } }])).toBe("unreviewed");
  expect(status([run])).toBe("updated");
  expect(status([{ ...run, status: "running", tags: ["reviewing"], result: null }, run])).toBe(
    "reviewing",
  );
  expect(
    status([{ ...run, status: "waiting", tags: ["approval", "head-new"], result: null }]),
  ).toBe("reviewed");
  expect(status([{ ...run, result: { head: "new" } }])).toBe("reviewed");
  expect(status([{ ...run, status: "cancelled", result: null }])).toBe("unreviewed");
  const approved = { ...run, result: { head: "new", recommendation: "approve" } };
  const legacy = (summary: string) => ({
    ...run,
    result: { head: "new", review: { summary: "## Agent Approval\n\n" + summary } },
  });
  expect(status([approved])).toBe("ready");
  expect(status([{ ...run, tags: ["recommendation-approve", "head-new"], result: null }])).toBe(
    "ready",
  );
  expect(status([legacy("I approve the reviewed changes. No blockers remain.")])).toBe("ready");
  expect(status([legacy("Approved for merge based on static review.")])).toBe("ready");
  expect(status([legacy("Approved once the tests pass.")])).toBe("reviewed");
  expect(status([legacy("Changes requested before merge."), approved])).toBe("blocked");
  const blocked = { ...run, result: { head: "new", recommendation: "request_changes" } };
  expect(status([blocked, approved])).toBe("blocked");
  expect(status([{ ...blocked, tags: ["head-old"] }])).toBe("updated");
  expect(status([{ ...run, status: "running", result: null }, blocked])).toBe("reviewing");
  expect(
    pullRequestReviewStatus(
      { ...entry, reviewDecision: "changes-requested" },
      [approved],
      null,
      "",
    ),
  ).toBe("blocked");
  expect(status([{ ...approved, tags: ["head-old"] }])).toBe("updated");
  expect(status([{ ...run, status: "running", result: null }, approved])).toBe("reviewing");
  expect(
    pullRequestReviewStatus({ ...entry, reviewDecision: "approved" }, [approved], null, ""),
  ).toBe("approved");
  expect(reviewChatTitle(12, status([approved]))).toBe("#12 - Approved");
  expect(reviewChatTitle(12, status([legacy("Request changes.")]))).toBe("#12 - Blocked");
  expect(reviewChatTitle(12, "reviewing")).toBe("#12 - Reviewing");
});

it("counts down to the server's deadline without inventing the next interval", () => {
  const due = "2026-12-29T10:00:00.000Z";
  expect(
    observedReviewPoll(
      [
        { workflow: "other", tags: ["next-poll-1800000000000"] },
        { workflow: "sync", tags: ["manual"] },
        { workflow: "sync", tags: ["next-poll-" + Date.parse(due)] },
      ],
      "sync",
    ),
  ).toBe(due);
  expect(reviewPollTime(due, Date.parse(due) - 59_100)).toBe("01:00");
  expect(reviewPollTime(due, Date.parse(due) - 3_601_000)).toBe("1:00:01");
  expect(reviewPollTime(due, Date.parse(due))).toBeNull();
});

it("routes mentions across the full directory and never silently redirects an unknown name", () => {
  const agents = [{ ...agent, name: "review" }, agent];
  const chat = { id: "first", title: "", members: [] };
  const result = chatRecipients(chat, agents, "@CLAUDE @claude: compare with @missing", "review");
  expect(result.recipients).toEqual([agent]);
  expect(result.missing).toEqual(["missing"]);
});

it("links first and repeated workflow reviews to the configured channel even after the live feed rolls over", () => {
  const environmentId = EnvironmentId.make("runner");
  const workflow = "discode-github-review" + projectSuffix(v2ThreadShell.projectId);
  const origin = { environmentId, workflow, step: "review", runId: "first" };
  const first = presentThreadShell(environmentId, { ...v2ThreadShell, workflowRun: origin });
  expect(reviewChatNumber({ ...first, title: "Agent · Review #12 · Fix" })).toBe(12);
  expect(reviewChatNumber({ ...first, title: "#12 - Approved" })).toBe(12);
  const second = { ...first, id: ThreadId.make("other"), workflowRun: { ...origin, runId: "old" } };
  const projects = reviewThreadsByProject([
    first,
    second,
    { ...first, environmentId: EnvironmentId.make("elsewhere") },
    { ...first, projectId: ProjectId.make("elsewhere") },
    { ...first, archivedAt: "2026-01-01" },
  ]);
  expect([...projects.values()]).toEqual([[first, second]]);
  const threads = [first, second];
  const rooms = { custom: { name: "QA", members: [], items: [] } };
  const run = { workflow, runId: "first", tags: ["reviewing", "room-custom"] };
  const { update, missing } = reviewChannelUpdate(rooms, threads, [run]);
  expect(update?.linked).toEqual([first.id]);
  expect(missing).toBe("old");
  const repeat = { ...run, runId: "repeat", tags: ["room-custom", "chat-" + second.id] };
  const batch = reviewChannelUpdate(rooms, threads, [repeat, run, { ...run, runId: "old" }]);
  const saved = { custom: { ...rooms.custom, linked: batch.update!.linked } };
  const rows = channelThreadLists(saved, new Map(threads.map((t) => [t.id, t])));
  expect(rows.get("custom")?.map((row) => row.thread.id)).toEqual([first.id, second.id]);
  expect(unlinkedReviewThreads(saved, threads)).toEqual([]);
  const removed = { custom: unlinkChannelThread(saved.custom, first) };
  expect(unlinkedReviewThreads(removed, threads)).toEqual([]);
});

it("keeps one review conversation per checkout and GitHub pull request", () => {
  const pr = { projectId: "checkout", repository: "Org/Repo", number: 42 };
  const threadId = reviewThreadId(pr);
  expect(reviewThreadId({ ...pr, repository: "org/repo" })).toBe(threadId);
  expect(reviewThreadId({ ...pr, repository: "org/other" })).not.toBe(threadId);
  expect(reviewThreadId({ ...pr, projectId: "second" })).not.toBe(threadId);
  expect(reviewThreadId({ ...pr, number: 43 })).not.toBe(threadId);
});

it("merges independent edits from stale sessions without resurrecting detached chats", () => {
  const decode = Schema.decodeUnknownSync(Room);
  const before = decode({ members: [], items: [], name: "QA", linked: ["removed"] });
  const theirs = decode({ ...before, name: "Testing", linked: ["theirs"] });
  const ours = decode({ ...before, linked: ["removed", "ours"], archived: true });
  expect(rebaseRoom(before, ours, theirs)).toMatchObject({
    name: "Testing",
    archived: true,
    linked: ["theirs", "ours"],
  });
  expect(rebaseRoom(before, { ...ours, name: "Other" }, theirs)).toBeNull();
});

it("converges after concurrent rename and archive without copying private content or stale links", () => {
  const a = { environmentId: EnvironmentId.make("work"), projectId: ProjectId.make("one") };
  const b = { environmentId: EnvironmentId.make("docker"), projectId: ProjectId.make("two") };
  const ka = scopedProjectKey(a),
    kb = scopedProjectKey(b);
  const decode = Schema.decodeUnknownSync(Room);
  const room = stampRoom(
    "channel",
    undefined,
    decode({
      members: [],
      items: [],
      name: "QA",
      linked: ["old"],
      posts: [{ id: "private", at: "2026-01-01", text: "private", to: [] }],
    }),
    "a",
  );
  const books = new Map([[ka, [{ rooms: { channel: room } }]]]);
  const directory = () => deriveDirectory([b, a], books)[0]!;
  const copy = decode(channelReplica({}, directory(), kb)!.room);
  expect(JSON.stringify(copy)).not.toContain("private");
  expect(copy.linked).toBeUndefined();
  expect(copy.sync?.peers[ka]?.ids).toEqual(["old"]);
  const named = stampRoom("channel", room, { ...room, name: "Tests", linked: [] }, "a");
  const closed = stampRoom("channel", copy, { ...copy, archived: true }, "b");
  books.set(ka, [{ rooms: { channel: named } }]);
  books.set(kb, [{ rooms: { channel: closed } }]);
  const merged = directory();
  for (const key of [ka, kb]) {
    const local = books.get(key)![0]!.rooms;
    const updated = decode(channelReplica(local, merged, key)!.room);
    expect(updated).toMatchObject({ name: "Tests", archived: true });
    books.set(key, [{ rooms: { channel: updated } }]);
  }
  expect(books.get(kb)![0]!.rooms.channel.sync?.peers[ka]?.ids).toEqual([]);
  for (const key of [ka, kb])
    expect(channelReplica(books.get(key)![0]!.rooms, directory(), key)).toBeNull();
  books.delete(ka);
  const offline = projectChannels([directory()], [a, b], books, [], new Set([ka]));
  expect(offline[0]?.sources.find((s) => s.ref === a)?.missing).toEqual([]);
});
