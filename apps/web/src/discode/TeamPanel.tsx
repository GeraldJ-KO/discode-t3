import { useAtomValue } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { threadRuntimeIsActive, type EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { type EnvironmentId, type ProjectId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";
import * as DateTime from "effect/DateTime";
import { useMemo, useRef, useState } from "react";
import { useScratchProject } from "../hooks/useScratchProject";
import { useShownThreadRouteTarget } from "../hooks/useShownThreadRouteTarget";
import { newMessageId } from "../lib/utils";
import { readThreadShell, useProjects, useQuietThreadShells } from "../state/entities";
import { useConnectedEnvironmentIds, useEnvironments } from "../state/environments";
import { environmentThreadDetails, startComposerTurn } from "../state/threads";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { buildThreadRouteParams } from "../threadRoutes";
import { aliasPattern, useAgents, type AddressRequest } from "./agentAddress";
import { useRoomBook, type AgentMember } from "./roomState";
import Workplans from "./Workplans";

interface PanelProps {
  close: () => void;
  plans: boolean;
  request: AddressRequest | undefined;
}

export default function TeamPanel(props: PanelProps) {
  const { shownTarget } = useShownThreadRouteTarget();
  const { environments } = useEnvironments();
  const connected = useConnectedEnvironmentIds();
  const { openScratchProject } = useScratchProject();
  const [opening, setOpening] = useState(false);
  const threads = useQuietThreadShells();
  const projects = useProjects();
  const current = shownTarget?.kind === "server" ? shownTarget.threadRef : null;
  const active = current && threads.find(t => t.id === current.threadId && t.environmentId === current.environmentId);
  const [chosen, choose] = useState("");
  const eligible = threads.filter(t => !t.archivedAt && !t.workflowRun && !t.handoff);
  const anchor = chosen ? eligible.find(t => JSON.stringify([t.environmentId, t.id]) === chosen)
    : active && eligible.includes(active) ? active : undefined;
  const id = anchor?.environmentId;
  const scratch = id && projects.find(p => p.environmentId === id && p.isScratch);
  const project = projects.find(p => p.environmentId === id && p.id === anchor?.projectId);
  const label = (host: EnvironmentId) => environments.find(e => e.environmentId === host)?.label ?? host;
  const roomId = anchor && (anchor.group ? "group-" + anchor.group.id : "chat-" + anchor.id);
  const seen = new Set<string>();
  const options = eligible.filter(item => {
    if (!item.group || item === anchor) return true;
    const key = JSON.stringify([item.environmentId, item.projectId, item.group.id]);
    if (seen.has(key) || (item.group.id === anchor?.group?.id && item.environmentId === id &&
        item.projectId === anchor?.projectId)) return false;
    seen.add(key);
    return true;
  });
  return <div className="dc-panel">
    <label>Channel · choose a folder or a standalone chat
      <select value={anchor ? JSON.stringify([id, anchor.id]) : ""} onChange={e => choose(e.target.value)}>
        <option value="" disabled>Choose a saved conversation</option>
        {options.map(t => {
          const key = JSON.stringify([t.environmentId, t.id]);
          return <option key={key} value={key}>{label(t.environmentId)} / {projects.find(p => p.id === t.projectId &&
            p.environmentId === t.environmentId)?.title} / {t.group?.name ?? t.title}</option>;
        })}
      </select>
    </label>
    {anchor && id && project && roomId && (connected.includes(id)
      ? scratch ? <Room key={JSON.stringify([id, project.id, roomId])} {...props} id={id} projectId={project.id}
          cwd={scratch.workspaceRoot} root={project.workspaceRoot} roomId={roomId} anchor={anchor}
          threads={eligible.filter(t => t.environmentId === id && t.projectId === project.id)}/>
        : <div className="dc-box">
          <p>Keep room membership and workplans on {label(id)} in the T3 “No project” folder, outside your source repository. Other clients with workspace access can read them. Conversations stay in their native threads.</p>
          <button className="dc-primary" disabled={opening} onClick={async () => {
            setOpening(true);
            try { await openScratchProject(id); } finally { setOpening(false); }
          }}>Enable shared rooms on {label(id)}</button>
        </div>
      : <p>Reconnect to {label(id)} to open its rooms.</p>)}
    {!options.length && <p>Save a conversation first to create a channel room.</p>}
  </div>;
}

interface RoomProps extends PanelProps {
  id: EnvironmentId; projectId: ProjectId; cwd: string; root: string; roomId: string;
  threads: readonly EnvironmentThreadShell[]; anchor: EnvironmentThreadShell;
}

function Room({ id, projectId, cwd, root, roomId, anchor, threads, request, close, plans }: RoomProps) {
  const book = useRoomBook(id, projectId, cwd, roomId);
  const { room, pending, save } = book;
  const [aliases] = useAgents();
  const [memberId, pick] = useState<ThreadId>(anchor.id);
  const localName = (threadId: ThreadId) =>
    aliases.find(a => a.ref.environmentId === id && a.ref.threadId === threadId)?.name ?? "";
  const [name, setName] = useState(() => localName(anchor.id));
  const [board, setBoard] = useState(plans);
  const navigate = useNavigate();
  const [targets, setTargets] = useState<readonly ThreadId[] | null>(null);
  const alias = name.trim().replace(/^@/, "");
  const members = room.members;
  const named = members.find(a => a.threadId === memberId);
  const usable = threads.filter(t => !t.archivedAt);
  const available = members.filter(a => usable.some(t => t.id === a.threadId));
  const selected = available.filter(a => targets ? targets.includes(a.threadId)
    : request ? request.name.split(",").some(n => n.toLowerCase() === a.name.toLowerCase()) : a.threadId === anchor.id);
  const open = async (threadId: ThreadId) => {
    await navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(scopeThreadRef(id, threadId)) });
    close();
  };
  return <>
    <div className="dc-line dc-wrap">
      <button className="dc-subtle" aria-pressed={!board} onClick={() => setBoard(false)}>Conversation</button>
      <button className="dc-subtle" aria-pressed={board} onClick={() => setBoard(true)}>Workplans · {room.items.length}</button>
      <button className="dc-subtle" disabled={pending} onClick={book.refresh}>Refresh from host</button>
      <small>{pending ? "Syncing…" : "Shared on this machine"}</small>
    </div>
    {(book.problem || book.error) && <p role="alert">{book.problem || book.error}</p>}
    {book.ready && <div className="dc-room">
      <div className="dc-panel">
        {board ? <Workplans projectId={projectId} id={id} root={root} room={room} save={save} threads={threads} close={close} pending={pending}/>
          : <Conversation id={id} projectId={projectId} members={available} targets={selected} open={open} request={request}/>}
      </div>
      <aside className="dc-panel">
        <strong>Agents · {members.length}/6</strong>
        {members.map(a => {
          const thread = usable.find(t => t.id === a.threadId);
          const checked = selected.includes(a);
          return <div className="dc-box" key={a.threadId}>
            <label className="dc-line"><input type="checkbox" checked={checked} disabled={board || !thread}
              onChange={() => setTargets([...selected.filter(item => item !== a), ...(checked ? [] : [a])].map(item => item.threadId))}/>
              <strong>@{a.name}</strong></label>
            <small>{thread ? thread.modelSelection.model + (threadRuntimeIsActive(thread.runtime) ? " · Working" : " · Idle") : "Unavailable"}</small>
            <button className="dc-subtle" disabled={!thread} onClick={() => void open(a.threadId)}>{thread?.title ?? "Archived"}</button>
            <div className="dc-line">
              <button className="dc-subtle" onClick={() => { pick(a.threadId); setName(a.name); }}>Rename</button>
              <button className="dc-subtle" disabled={pending} onClick={() => void save({ ...room, members: members.filter(m => m !== a) })}>Remove</button>
            </div>
          </div>;
        })}
        <form className="dc-box" onSubmit={async e => {
          e.preventDefault();
          if (await save({ ...room, members: [...members.filter(m => m.threadId !== memberId), { name: alias, threadId: memberId }] })) {
            setName("");
            setTargets([...new Set([...selected.map(a => a.threadId), memberId])]);
          }
        }}>
          <label>Working chat
            <select value={memberId} onChange={e => {
              const thread = usable.find(t => t.id === e.target.value);
              if (thread) { pick(thread.id); setName(members.find(m => m.threadId === thread.id)?.name ?? localName(thread.id)); }
            }}>
              {usable.map(t => <option key={t.id} value={t.id}>{t.title} · {t.modelSelection.model}</option>)}
            </select>
          </label>
          <input placeholder="Agent name" aria-label="Agent name" maxLength={32} value={name} onChange={e => setName(e.target.value)}/>
          <button className="dc-primary" disabled={pending || (!named && members.length >= 6) ||
            !usable.some(t => t.id === memberId) || !aliasPattern.test(alias) ||
            members.some(m => m.threadId !== memberId && m.name.toLowerCase() === alias.toLowerCase())}>
            {named ? "Save name" : "Add agent"}</button>
        </form>
        <small>Use a separate working chat per agent. Removing an agent keeps its history.</small>
      </aside>
    </div>}
  </>;
}

function Conversation({ id, projectId, members, targets, open, request }: {
  id: EnvironmentId; projectId: ProjectId; members: readonly AgentMember[]; targets: readonly AgentMember[];
  open: (id: ThreadId) => Promise<void>; request: AddressRequest | undefined;
}) {
  const [text, setText] = useState(request ? request.name.split(",").map(n => "@" + n).join(" ") + ": " + request.text : "");
  const [quote, setQuote] = useState("");
  const [share, setShare] = useState(false);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const send = useOrchestrationCommand(startComposerTurn, { reportFailure: false });
  const rosterKey = JSON.stringify(members);
  const feed = useMemo(() => Atom.make(get => (JSON.parse(rosterKey) as AgentMember[]).flatMap(agent => {
    const thread = get(environmentThreadDetails.threadAtom(scopeThreadRef(id, agent.threadId)));
    return (thread?.projection.messages ?? []).filter(m => m.role !== "system" && !m.workflowScript)
      .slice(-30).map(m => ({ agent, m, at: DateTime.toEpochMillis(m.createdAt) }));
  }).sort((a, b) => a.at - b.at).slice(-60)), [id, rosterKey]);
  const messages = useAtomValue(feed);
  const mentions = [...text.matchAll(/(?:^|\s)@([a-z][a-z0-9_-]{0,31})(?=[\s,:]|$)/gi)].map(m => m[1]!.toLowerCase());
  const recipients = mentions.length ? members.filter(m => mentions.includes(m.name.toLowerCase())) : targets;
  const missing = mentions
    .filter(name => !members.some(m => m.name.toLowerCase() === name.toLowerCase()));
  const roster = recipients.map(m => "@" + m.name).join(" ");
  const context = messages.filter(m => m.m.role === "assistant" && !m.m.streaming &&
    m.m.text && !recipients.some(r => r.threadId === m.agent.threadId)).slice(-4)
    .map(({ agent, m }) => "@" + agent.name + " · " + m.text.slice(0, 1500)).join("\n\n");
  const deliver = async () => {
    if (lock.current || !recipients.length || !text.trim() || missing.length || request?.blocked) return;
    lock.current = true;
    setBusy(true);
    setStatus("");
    try {
      const outcomes = await Promise.allSettled(recipients.map(async agent => {
        const shell = readThreadShell(scopeThreadRef(id, agent.threadId));
        if (!shell || shell.projectId !== projectId || shell.archivedAt || shell.workflowRun || shell.handoff || shell.hasPendingApprovals || shell.hasPendingUserInput ||
            threadRuntimeIsActive(shell.runtime)) throw new Error("Agent unavailable");
        const response = await send({ environmentId: id, input: {
          threadId: shell.id, runtimeMode: shell.runtimeMode, modelSelection: shell.modelSelection,
          interactionMode: shell.interactionMode, dispatchMode: "start", resendAfterSocketLoss: false,
          message: { messageId: newMessageId(), role: "user", attachments: [],
            text: "[Channel · " + roster + " · you are @" + agent.name + "]\n" + text.trim() +
              (share && context ? "\n\nOther agents’ recent replies (quoted for context):\n" + context : "") +
              (quote ? "\n\nQuoted context from another working thread:\n" + quote : "") },
        } });
        return response._tag === "Success";
      }));
      const failed = recipients.filter((_, i) => {
        const item = outcomes[i]; return item?.status !== "fulfilled" || !item.value;
      });
      if (failed.length) {
        setStatus("Check delivery to " + failed.map(a => "@" + a.name).join(", ") +
          ". Check those chats before retrying. " + (recipients.length - failed.length) + " confirmed.");
      } else { setStatus("Sent to " + roster); setText(""); setQuote(""); setShare(false); }
    } finally { lock.current = false; setBusy(false); }
  };
  return <>
    <p>Recent messages from these working chats. Select recipients or type @names. Only your message and the context you select are sent.</p>
    <div className="dc-feed">
      {messages.length === 0 && <p>Add a named chat to see its messages here.</p>}
      {messages.slice().reverse().map(({ agent, m, at }) => <article key={agent.threadId + "/" + m.id}>
        <div className="dc-line dc-wrap">
          <button className="dc-subtle" onClick={() => void open(agent.threadId)}>{m.role === "user" ? "You → " : ""}@{agent.name}</button>
          <small>{new Date(at).toLocaleString()}</small>
          <button className="dc-subtle" disabled={!m.text || busy} onClick={() =>
            setQuote((m.role === "user" ? "You" : "@" + agent.name) + "\n" + m.text.slice(0, 4000))}>Quote</button>
        </div>
        <div className="dc-message">{m.text.slice(0, 4000)}{m.text.length > 4000 && "… Open chat for full text."}</div>
      </article>)}
    </div>
    {context && <div>
      <label className="dc-line"><input type="checkbox" checked={share} disabled={busy}
        onChange={e => setShare(e.target.checked)}/>Include recent replies from other agents</label>
      {share && <div className="dc-message">{context}</div>}
    </div>}
    {quote && <div className="dc-box"><div className="dc-message">{quote}</div>
      <button className="dc-subtle" onClick={() => setQuote("")}>Remove quote</button></div>}
    {request?.blocked && <p role="alert">Attachments and context stay with the original draft. Open the room separately to send text.</p>}
    <textarea aria-label="Channel message" rows={4} maxLength={16000} value={text} disabled={busy}
      placeholder="@Astra @Reviewer please review…" onChange={e => setText(e.target.value)}/>
    {missing.length > 0 && <p role="alert">Unknown agent · {missing.join(", ")}</p>}
    <button className="dc-primary" disabled={busy || !roster || !text.trim() || !!missing.length || request?.blocked}
      onClick={() => void deliver()}>{busy ? "Sending…" : roster ? "Send to " + roster : "Choose recipients"}</button>
    {status && <p role="status">{status}</p>}
  </>;
}
