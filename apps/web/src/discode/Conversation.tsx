import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { workingChatIdle } from "./threadSafety";
import { executeAtomQuery } from "@t3tools/client-runtime/state/runtime";
import { CommandId, type EnvironmentId, type ProjectId, type ThreadId, type MessageId } from "@t3tools/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { useEffect, useMemo, useRef, useState } from "react";
import { newMessageId, randomUUID } from "../lib/utils";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { readThreadShell } from "../state/entities";
import { projectEnvironment } from "../state/projects";
import { environmentThreadDetails, startComposerTurn, threadEnvironment } from "../state/threads";
import { useAtomCommand } from "../state/use-atom-command";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import type { AddressRequest } from "./agentAddress";
import Timeline from "./legacy/Timeline";
import { Post, type ChannelPost, type AgentMember, type RoomData } from "./roomState";

const decode = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Array(Post)));
const pagePath = (page: string) => ".discode-posts/" + page + ".json";

// Keep unsent text in this window only, scoped to the host, project and channel.
const drafts = new Map<string, { text: string; quote: string }>();
export default function Conversation({ id, projectId, members, targets, open, request, cwd, roomId, room, save, pending }: {
  id: EnvironmentId; projectId: ProjectId; members: readonly AgentMember[]; targets: readonly AgentMember[];
  open: (id: ThreadId) => Promise<void>; request: AddressRequest | undefined;
  cwd: string; roomId: string; room: RoomData; save: (room: RoomData) => Promise<boolean>; pending: boolean;
}) {
  const draftKey = JSON.stringify([id, projectId, roomId]);
  const incoming = request ? request.name.split(",").map(n => "@" + n).join(" ") + ": " + request.text : "";
  const [suggested, suggest] = useState(() => drafts.has(draftKey) && drafts.get(draftKey)?.text !== incoming ? incoming : "");
  const [text, setText] = useState(() => drafts.get(draftKey)?.text ?? incoming);
  const [quote, setQuote] = useState(() => drafts.get(draftKey)?.quote ?? "");
  useEffect(() => {
    if (text || quote) drafts.set(draftKey, { text, quote });
    else drafts.delete(draftKey);
  }, [text, quote, draftKey]);
  const [share, setShare] = useState(false);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [limit, setLimit] = useState(80);
  const [pages, setPages] = useState<Record<string, readonly ChannelPost[]>>({});
  const [retry, setRetry] = useState<{ post: ChannelPost; ids: readonly MessageId[] }>();
  const [confirmed, setConfirmed] = useState<ReadonlySet<MessageId>>(() => new Set());
  const lock = useRef(false);
  const send = useOrchestrationCommand(startComposerTurn, { reportFailure: false });
  const earlier = useAtomCommand(threadEnvironment.loadEarlierHistory, { reportFailure: false });
  const write = useAtomCommand(projectEnvironment.writeFile, { reportFailure: false });
  const rosterKey = JSON.stringify(members);
  const feed = useMemo(() => Atom.make(get => (JSON.parse(rosterKey) as AgentMember[]).flatMap(agent => {
    const thread = get(environmentThreadDetails.threadAtom(scopeThreadRef(id, agent.threadId)));
    return (thread?.projection.messages ?? []).slice(-limit).filter(m => m.role !== "system" && !m.workflowScript)
      .map(m => ({ agent, m, at: DateTime.toEpochMillis(m.createdAt) }));
  }).sort((a, b) => a.at - b.at)), [id, rosterKey, limit]);
  const messages = useAtomValue(feed);
  const posts = useMemo(() => [...Object.values(pages).flat(), ...(room.posts ?? [])], [pages, room.posts]);
  const indexed = useMemo(() => new Set(posts.flatMap(p => p.to.map(a => a.messageId))), [posts]);
  const seen = useMemo(() => new Set([...confirmed, ...messages.map(({ m }) => m.id)]), [confirmed, messages]);
  const entries = useMemo(() => [
    ...messages.filter(({ m }) => !indexed.has(m.id)).map(({ m, agent, at }) => ({
      key: agent.threadId + "/" + m.id, at, body: m.text, thread: agent.threadId, delivery: "", recovery: undefined,
      author: (m.role === "user" ? "You → " : "") + "@" + agent.name,
    })),
    ...posts.map(post => ({
      key: post.id, at: Date.parse(post.at), body: post.text, thread: undefined,
      delivery: post.to.length ? post.to.filter(a => seen.has(a.messageId)).length + "/" + post.to.length + " confirmed here" : "",
      recovery: post.to.some(a => a.commandId && !seen.has(a.messageId)) ? post : undefined,
      author: post.to.length ? "You → " + post.to.map(m => "@" + m.name).join(" ") : "Channel note",
    })),
  ].sort((a, b) => b.at - a.at), [messages, indexed, posts, seen]);
  const page = room.pages?.slice().reverse().find(item => !Object.hasOwn(pages, item));
  const load = async () => {
    setLoading(true);
    try {
      if (page) {
        const result = await executeAtomQuery(appAtomRegistry, projectEnvironment.readFile({
          environmentId: id, input: { cwd, relativePath: pagePath(page) },
        }), { label: "Read earlier channel posts", reportFailure: false });
        if (result._tag !== "Success" || result.value.truncated) throw Error();
        const prior = decode(result.value.contents);
        setPages(current => ({ ...current, [page]: prior }));
      }
      const results = await Promise.all(members.map(m => earlier({ environmentId: id, input: { threadId: m.threadId } })));
      if (results.some(result => result._tag === "Failure")) setStatus("Some earlier replies couldn't load. Open their working chat or retry.");
      setLimit(n => n + 80);
    } catch { setStatus("Could not load earlier posts. Check host access and try again."); }
    finally { setLoading(false); }
  };
  const mentions = [...text.matchAll(/(?:^|\s)@([a-z][a-z0-9_-]{0,31})(?=[\s,:]|$)/gi)].map(m => m[1]!.toLowerCase());
  const recipients = mentions.length ? members.filter(m => mentions.includes(m.name.toLowerCase())) : targets;
  const missing = mentions.filter(name => !members.some(m => m.name.toLowerCase() === name));
  const roster = recipients.map(m => "@" + m.name).join(" ");
  const context = messages.filter(m => m.m.role === "assistant" && !m.m.streaming && m.m.text &&
    !recipients.some(r => r.threadId === m.agent.threadId)).slice(-4)
    .map(({ agent, m }) => "@" + agent.name + " · " + m.text.slice(0, 1500)).join("\n\n");
  const append = async (post: ChannelPost) => {
    const current = room.posts ?? [];
    const contents = JSON.stringify(current);
    if (contents.length < 50_000) return save({ ...room, posts: [...current, post] });
    const token = randomUUID();
    const result = await write({ environmentId: id, input: { cwd, relativePath: pagePath(token), contents } });
    if (result._tag !== "Success") return false;
    return save({ ...room, pages: [...(room.pages ?? []), token], posts: [post] });
  };
  // T3 journals command IDs separately from message IDs. Persist both before
  // sending so another client can replay a lost reply without starting a new turn.
  // Older posts have no command ID and cannot be safely replayed.
  const deliver = async (note: boolean, previous?: typeof retry) => {
    if (lock.current || room.archived || pending || request?.blocked) return;
    if (!previous && (!text.trim() || (!note && (missing.length || !recipients.length)))) return;
    lock.current = true;
    setBusy(true);
    setStatus("");
    const post: ChannelPost = previous?.post ?? {
      id: randomUUID(), at: new Date().toISOString(),
      text: text.trim() + (share && context && !note ? "\n\nRecent replies\n" + context : "") + (quote ? "\n\nQuoted context\n" + quote : ""),
      to: note ? [] : recipients.map(m => ({ ...m, messageId: newMessageId(), commandId: CommandId.make(randomUUID()) })),
    };
    try {
      if (!previous) {
        if (!await append(post)) { setStatus("Post not saved. No messages sent. Refresh and try again."); return; }
        drafts.delete(draftKey);
        setText(""); setQuote(""); setShare(false);
      }
      if (note) { setStatus("Note saved to this channel."); return; }
      const batch = post.to.filter(a => !previous || previous.ids.includes(a.messageId));
      const outcomes = await Promise.allSettled(batch.map(async agent => {
        if (seen.has(agent.messageId)) return true;
        if (!agent.commandId || !members.some(m => m.name === agent.name && m.threadId === agent.threadId)) return false;
        const ref = scopeThreadRef(id, agent.threadId);
        const shell = readThreadShell(ref);
        if (!shell || shell.projectId !== projectId || shell.workflowRun || !workingChatIdle(shell)) return false;
        if (appAtomRegistry.get(environmentThreadDetails.threadAtom(ref))?.projection.messages.some(m => m.id === agent.messageId)) return true;
        const response = await send({ environmentId: id, input: {
          commandId: agent.commandId, threadId: shell.id, runtimeMode: shell.runtimeMode, modelSelection: shell.modelSelection,
          interactionMode: shell.interactionMode, dispatchMode: "start", resendAfterSocketLoss: false,
          message: { messageId: agent.messageId, role: "user", attachments: [],
            text: "[Channel · " + post.to.map(m => "@" + m.name).join(" ") + " · you are @" + agent.name + "]\n" + post.text },
        } });
        return response._tag === "Success";
      }));
      const failed = batch.filter((_, i) => {
        const item = outcomes[i]; return item?.status !== "fulfilled" || !item.value;
      });
      const accepted = batch.filter(a => !failed.includes(a));
      setConfirmed(current => new Set([...current, ...accepted.map(a => a.messageId)]));
      setRetry(failed.length ? { post, ids: failed.map(a => a.messageId) } : undefined);
      setStatus(failed.length ? "Unconfirmed · " + failed.map(a => "@" + a.name).join(", ") +
        ". Inspect these working chats before retrying. " + accepted.length + " confirmed."
        : "Confirmed by " + accepted.map(a => "@" + a.name).join(" "));
    } catch { setStatus("Host connection interrupted. Check the channel and working chats before resending."); }
    finally { lock.current = false; setBusy(false); }
  };
  const disabled = busy || !!room.archived || !!request?.blocked;
  return <>
    <div className="dc-feed" aria-label="Channel history">
      {!entries.length && <p className="dc-pad">Post a note or add agents from this project. Select recipients or address them with @names.</p>}
      {entries.slice(0, limit).map(({ key, body, thread, at, author, delivery, recovery }) =>
        <article key={key}>
          <div className="dc-line dc-wrap">
            {thread ? <button className="dc-subtle" onClick={() => void open(thread)}>{author}</button> : <strong>{author}</strong>}
            <small>{new Date(at).toLocaleString()}</small>
            {delivery && <small>{delivery}</small>}
            {recovery && !retry && <button className="dc-subtle" disabled={disabled || pending}
              onClick={() => setRetry({ post: recovery, ids: recovery.to.filter(a => a.commandId && !seen.has(a.messageId)).map(a => a.messageId) })}>
              Review delivery
            </button>}
            <button className="dc-subtle" disabled={!body || disabled} onClick={() =>
              setQuote(author + "\n" + body.slice(0, 4000))}>Quote</button>
          </div>
          <div className="dc-message">{body || "Open chat to view attachments."}</div>
        </article>)}
      {(page || members.length > 0 || entries.length > limit) &&
        <button className="dc-subtle" disabled={loading} onClick={() => void load()}>{loading ? "Loading…" : "Load earlier messages"}</button>}
      {room.legacy && <Timeline id={id} cwd={cwd} legacy={room.legacy} quote={value => setQuote(value.slice(0, 4000))}/>}
    </div>
    <div className="dc-panel dc-compose">
      {context && <div>
        <label className="dc-line"><input type="checkbox" checked={share} disabled={disabled}
          onChange={e => setShare(e.target.checked)}/>Include recent replies from other agents</label>
        {share && <div className="dc-message">{context}</div>}
      </div>}
      {quote && <div className="dc-box"><div className="dc-message">{quote}</div>
        <button className="dc-subtle" disabled={busy} onClick={() => setQuote("")}>Remove quote</button></div>}
      {request?.blocked && <p role="alert">Attachments and context stay with the original draft. Open the channel separately to send text.</p>}
      {suggested && !request?.blocked && <div className="dc-box">
        <small>Your channel already has a draft. Your original working chat still holds the incoming message.</small>
        <div className="dc-message">{suggested}</div>
        <div className="dc-line">
          <button className="dc-subtle" disabled={disabled || text.length + suggested.length + 1 > 16000}
            onClick={() => { setText(text + "\n" + suggested); suggest(""); }}>Append to draft</button>
          <button className="dc-subtle" onClick={() => suggest("")}>Keep draft</button>
        </div>
      </div>}
      <textarea aria-label="Channel message" rows={3} maxLength={16000} value={text} disabled={disabled}
        placeholder="@Astra @Reviewer please review…" onChange={e => setText(e.target.value)}/>
      {missing.length > 0 && <p role="alert">Unknown agent · {missing.join(", ")}</p>}
      {retry && <div className="dc-box">
        <strong>Check delivery to {retry.post.to.filter(a => retry.ids.includes(a.messageId)).map(a => "@" + a.name).join(", ")}</strong>
        <div className="dc-message">{retry.post.text}</div>
        <small>Older replies may be outside the loaded history. Retry uses each original T3 command ID. A previously rejected command stays rejected. Check the working chat before sending a new post.</small>
      </div>}
      <div className="dc-line dc-wrap">
        <button className="dc-primary" disabled={disabled || pending || !roster || !text.trim() || !!missing.length || !!retry}
          onClick={() => void deliver(false)}>{busy ? "Saving…" : roster ? "Send to " + roster : "Choose recipients"}</button>
        <button className="dc-subtle" disabled={disabled || pending || !text.trim() || !!retry} onClick={() => void deliver(true)}>Post note</button>
        {retry && <>
          <button className="dc-subtle" disabled={disabled || pending} onClick={() => void deliver(false, retry)}>Retry unconfirmed only</button>
          <button className="dc-subtle" disabled={busy} onClick={() => setRetry(undefined)}>Dismiss</button>
        </>}
      </div>
      {status && <p role="status">{status}</p>}
      <small>Notes and addressed posts are shared on this host. An address records the intended recipients. Open their chats to verify delivery.</small>
    </div>
  </>;
}

