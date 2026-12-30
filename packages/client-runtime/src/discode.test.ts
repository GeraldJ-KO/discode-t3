import { MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";
import {
  Room,
  appendChatPost,
  bindRecipient,
  channelChats,
  chatRecipients,
  roomChats,
  reviewThreadId,
  withChat,
} from "./discode.ts";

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

it("routes mentions across the full directory and never silently redirects an unknown name", () => {
  const agents = [{ ...agent, name: "review" }, agent];
  const chat = { id: "first", title: "", members: [] };
  const result = chatRecipients(chat, agents, "@CLAUDE @claude: compare with @missing", "review");
  expect(result.recipients).toEqual([agent]);
  expect(result.missing).toEqual(["missing"]);
});

it("keeps one review conversation per checkout and GitHub pull request", () => {
  const pr = { projectId: "checkout", repository: "Org/Repo", number: 42 };
  const threadId = reviewThreadId(pr);
  expect(reviewThreadId({ ...pr, repository: "org/repo" })).toBe(threadId);
  expect(reviewThreadId({ ...pr, repository: "org/other" })).not.toBe(threadId);
  expect(reviewThreadId({ ...pr, projectId: "second" })).not.toBe(threadId);
  expect(reviewThreadId({ ...pr, number: 43 })).not.toBe(threadId);
});
