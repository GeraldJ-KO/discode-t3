import { useNavigate } from "@tanstack/react-router";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { threadRuntimeIsActive, type EnvironmentProject, type EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import { ArrowLeftIcon, HashIcon, RefreshCwIcon, UsersIcon, XIcon } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";
import { useComposerDraftStore } from "../composerDraftStore";
import { SidebarTrigger } from "../components/ui/sidebar";
import { useWorkflowEnvironmentIds } from "../components/workflows/useWorkflowEnvironmentIds";
import { useHandleNewThread } from "../hooks/useHandleNewThread";
import { useScratchProject } from "../hooks/useScratchProject";
import { randomUUID } from "../lib/utils";
import { useProjects, useQuietThreadShells, readEnvironmentThreadGroupsEnabled } from "../state/entities";
import { useConnectedEnvironmentIds, useEnvironments } from "../state/environments";
import { useEnvironmentQuery } from "../state/query";
import { serverEnvironment } from "../state/server";
import { buildThreadRouteParams } from "../threadRoutes";
import { aliasPattern, useAgents } from "./agentAddress";
import Conversation from "./Conversation";
import { closeChannel, openChannel, type ChannelTarget } from "./directory";
import { folderPath } from "./navigation/folders";
import { useRoomBook, type RoomData } from "./roomState";
import Settlement from "./Settlement";
import { TerminalTarget } from "./TerminalTarget";
import { projectSuffix } from "./workflowBundle";
import Workplans from "./Workplans";

const nativeKey = (t: EnvironmentThreadShell) => t.group ? "group-" + t.group.id : "chat-" + t.id;

export default function TeamPanel({ target }: { target: ChannelTarget }) {
  const { environmentId: id, projectId } = target.ref;
  const { environments } = useEnvironments();
  const connected = useConnectedEnvironmentIds().includes(id);
  const { openScratchProject } = useScratchProject();
  const [opening, setOpening] = useState(false);
  const projects = useProjects();
  const scratch = projects.find(p => p.environmentId === id && p.isScratch);
  const project = projects.find(p => p.environmentId === id && p.id === projectId);
  const label = environments.find(e => e.environmentId === id)?.label ?? id;
  return <section className="dc-panel dc-workspace" aria-label="Channel workspace">
    <header className="dc-line dc-strip">
      <SidebarTrigger/>
      {target.roomId && <button aria-label="Channel directory" onClick={() => openChannel(target.ref, undefined, "directory")}><ArrowLeftIcon size={16}/></button>}
      <strong className="dc-fill">{project?.title} · {label}</strong>
      <button className="dc-subtle" onClick={() => openChannel(target.ref, undefined, "create")}>+ Channel</button>
      <button title="Return to T3 chat" aria-label="Return to T3 chat" onClick={closeChannel}><XIcon size={19}/></button>
    </header>
    {!connected ? <p className="dc-pad">Reconnect to {label} to access these channels.</p>
      : !project ? <p className="dc-pad">Project unavailable on {label}.</p>
      : scratch ? <Room target={target} project={project} cwd={scratch.workspaceRoot}/>
      : <div className="dc-pad dc-panel">
        <p>Keep channels, notes and workplans on {label} in T3’s “No project” folder, outside your repository. Clients with access to that workspace can read them. Each working chat keeps its native transcript.</p>
        <button className="dc-primary" disabled={opening} onClick={async () => {
          setOpening(true);
          try { await openScratchProject(id); } finally { setOpening(false); }
        }}>Enable shared channels on {label}</button>
      </div>}
  </section>;
}

function Room({ target, project, cwd }: { target: ChannelTarget; project: EnvironmentProject; cwd: string }) {
  const { ref, roomId = "", request } = target;
  const { environmentId: id, projectId } = ref;
  const book = useRoomBook(id, projectId, cwd, roomId);
  const { pending } = book;
  const threads = useQuietThreadShells().filter(t => t.environmentId === id && t.projectId === projectId);
  const usable = threads.filter(t => !t.archivedAt && !t.workflowRun && !t.handoff);
  const anchor = usable.find(t => nativeKey(t) === roomId || "chat-" + t.id === roomId);
  const room = book.room;
  const title = room.name || target.name || anchor?.group?.name || anchor?.title || roomId;
  const save = (next: RoomData) => book.save({ ...next, name: next.name || title });
  const [path, setPath] = useState(target.name ?? "");
  const [renaming, rename] = useState<string>();
  const valid = folderPath(path);
  const duplicate = (name: string) => Object.entries(book.book.rooms).some(([key, value]) =>
    key !== roomId && value.name?.toLowerCase() === name.toLowerCase());
  const [currentTab, setTab] = useState({ target, view: target.view });
  const view = currentTab.target === target ? currentTab.view : target.view;
  const setView = (value: ChannelTarget["view"]) => setTab({ target, view: value });
  const [rail, setRail] = useState(() => window.innerWidth > 940);
  const [aliases] = useAgents();
  const [memberBaseline, rememberMember] = useState<string>();
  const [memberId, pick] = useState<string>(anchor?.id ?? "");
  const localName = (threadId: ThreadId) =>
    aliases.find(a => a.ref.environmentId === id && a.ref.threadId === threadId)?.name ?? "";
  const [name, setName] = useState(anchor ? localName(anchor.id) : "");
  const [targets, setTargets] = useState<readonly ThreadId[] | null>(null);
  const alias = name.trim().replace(/^@/, "");
  const members = room.members;
  const named = members.find(a => a.threadId === memberId);
  const memberChanged = memberBaseline !== undefined && memberBaseline !== JSON.stringify(named ?? null);
  const candidate = usable.find(t => t.id === memberId);
  const available = members.filter(a => usable.some(t => t.id === a.threadId));
  const selected = available.filter(a => targets ? targets.includes(a.threadId)
    : request ? request.name.split(",").some(n => n.toLowerCase() === a.name.toLowerCase()) : a.threadId === anchor?.id);
  const navigate = useNavigate();
  const { handleNewThread } = useHandleNewThread();
  const open = async (threadId: ThreadId) => {
    closeChannel();
    await navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(scopeThreadRef(id, threadId)) });
  };
  const show = (panel: "settings" | "jobs", cleanup = false) =>
    window.dispatchEvent(new CustomEvent("discode:" + panel, { detail: { ...ref, roomId, cleanup } }));
  const enabled = useWorkflowEnvironmentIds().includes(id);
  const query = useEnvironmentQuery(enabled && roomId ? serverEnvironment.workflowsLive({ environmentId: id, input: {} }) : null);
  const known = new Set(room.items.flatMap(item => [...(item.previousRuns ?? []), ...(item.runId ? [item.runId] : [])]));
  const runs = query.data?.runs.filter(r => r.workflow.endsWith(projectSuffix(projectId)) &&
    (r.tags?.includes("room-" + roomId) || known.has(r.runId))) ?? [];
  const group = roomId.startsWith("group-") && readEnvironmentThreadGroupsEnabled(id) && folderPath(title)
    ? anchor?.group ?? { id: roomId.slice(6), name: title } : undefined;
  const [notice, notify] = useState("");
  const createChat = async () => {
    try {
      if (!book.book.rooms[roomId] && !await save(room)) return;
      const options = { environmentSelection: "manual", ...(group ? { group } : {}) } as const;
      const draft = await handleNewThread(ref, options);
      if (draft) {
        const drafts = useComposerDraftStore.getState();
        const session = drafts.getDraftSession(draft.draftId);
        if (session?.environmentId === id && session.projectId === projectId && session.environmentSelection !== "manual") {
          drafts.setDraftThreadContext(draft.draftId, { environmentSelection: "manual" });
        }
        closeChannel();
      }
      else notify("Could not open a draft for this project.");
    } catch { notify("Check your connection and project before starting a chat."); }
  };
  const options = new Map<string, string>();
  for (const chat of usable) {
    if (!book.book.rooms[nativeKey(chat)]) options.set(nativeKey(chat), chat.group?.name ?? chat.title);
  }
  const refresh = book.refresh;
  const poll = useEffectEvent(() => { if (!pending && !document.hidden && !book.error) refresh(); });
  useEffect(() => {
    if (!roomId) return;
    const timer = window.setInterval(poll, 30_000);
    return () => window.clearInterval(timer);
  }, [roomId]);
  const alert = (book.problem || book.error || notice) && <div className="dc-line dc-pad">
    <span role="alert">{book.problem || book.error || notice}</span>
    <button className="dc-subtle" onClick={() => { notify(""); refresh(); }}>Reload</button>
  </div>;
  if (!book.ready) return alert || <p className="dc-pad">Loading channels…</p>;
  const destination = view === "plans" || view === "settle" ? view : "conversation";
  if (!roomId) return <div className="dc-panel dc-pad dc-scroll">
    {alert}
    {view === "settle" && <strong>Choose a channel or native folder to settle its chats.</strong>}
    {view === "plans" && <strong>Choose a channel or native folder to open its workplans.</strong>}
    <form className="dc-box" onSubmit={async e => {
      e.preventDefault();
      if (!valid || duplicate(valid) || pending) return;
      const key = "group-" + randomUUID();
      if (await book.save({ name: valid, members: [], items: [] }, key)) openChannel(ref, key, destination, valid, request);
    }}>
      <strong>Create a channel</strong>
      <label>Channel path · use “ / ” for a subchannel
        <input value={path} placeholder="Engineering / Releases" onChange={e => setPath(e.target.value)}/>
      </label>
      {valid && duplicate(valid) && <small>That channel already exists.</small>}
      <button className="dc-primary" disabled={!valid || duplicate(valid) || pending}>Create channel</button>
    </form>
    {[false, true].map(archived => <section className="dc-panel" key={String(archived)}>
      <strong>{archived ? "Archived channels" : "Shared channels"}</strong>
      {Object.entries(book.book.rooms).filter(([, r]) => !!r.archived === archived).map(([key, r]) =>
        <div className="dc-line" key={key}>
          <button className="dc-row" onClick={() => openChannel(ref, key, destination, r.name, request)}>
            <HashIcon size={15}/>{r.name || options.get(key) || key} · {r.members.length} agents · {r.items.length} items
          </button>
          <button className="dc-subtle" disabled={pending} onClick={() => void book.save({ ...r, archived: !archived }, key)}>
            {archived ? "Restore" : "Archive"}
          </button>
        </div>)}
    </section>)}
    <details><summary>Start from a native folder or chat · {options.size}</summary>
      {[...options].map(([key, text]) => <button key={key} className="dc-row"
        onClick={() => openChannel(ref, key, destination, text, request)}>{text}</button>)}
    </details>
  </div>;
  return <>
    <div className="dc-line dc-wrap dc-strip">
      <HashIcon size={18}/><strong className="dc-fill">{title}</strong>
      {(["conversation", "plans", "settle"] as const).map(tab => <button className="dc-subtle" key={tab}
        aria-pressed={view === tab} onClick={() => setView(tab)}>
        {tab === "plans" ? "Workplans · " + room.items.length : tab === "settle" ? "Settle" : "Conversation"}
      </button>)}
      <button aria-label="Refresh channel" title="Refresh channel" disabled={pending} onClick={refresh}><RefreshCwIcon size={15}/></button>
      <button aria-label="Toggle members" title="Toggle members" aria-pressed={rail} onClick={() => setRail(!rail)}><UsersIcon size={18}/></button>
    </div>
    {alert}
    {room.archived && <div className="dc-line dc-pad">Archived · active jobs continue.
      <button className="dc-primary" disabled={pending} onClick={() => void save({ ...room, archived: false })}>Restore channel</button>
    </div>}
    <div className="dc-room-body">
      <div className="dc-discussion" hidden={view !== "conversation"}>
        <Conversation id={id} projectId={projectId} members={available} targets={selected} open={open} request={request}
          cwd={cwd} roomId={roomId} room={room} save={save} pending={pending}/>
      </div>
      <div className="dc-pad dc-panel dc-scroll dc-main" hidden={view !== "plans"}>
        <TerminalTarget id={id} projectId={projectId}/>
        <Workplans projectId={projectId} id={id} root={project.workspaceRoot} roomId={roomId} cwd={cwd}
          room={room} save={save} threads={usable} close={closeChannel} pending={pending || !!room.archived}/>
      </div>
      {view === "settle" && <div className="dc-pad dc-panel dc-scroll dc-main">
        <Settlement project={project} roomId={roomId} room={room} save={save} threads={threads}
          runs={runs} pending={pending || !!room.archived} configure={() => show("settings", true)} open={open}/>
      </div>}
      {rail && <aside className="dc-panel dc-roster dc-scroll">
        <strong>Agents · {members.length}/6</strong>
        {members.map(a => {
          const thread = usable.find(t => t.id === a.threadId);
          const checked = selected.includes(a);
          return <div key={a.threadId} className="dc-member">
            <label className="dc-line"><input type="checkbox" checked={checked} disabled={!thread || !!room.archived}
              onChange={() => setTargets([...selected.filter(item => item !== a), ...(checked ? [] : [a])].map(item => item.threadId))}/>
              <span className="dc-avatar">{a.name[0]?.toUpperCase()}</span><strong>@{a.name}</strong></label>
            <small>{thread ? thread.modelSelection.model + (thread.hasPendingApprovals || thread.hasPendingUserInput ? " · Needs input"
              : threadRuntimeIsActive(thread.runtime) ? " · Working" : " · Idle") : "Unavailable"}</small>
            <button className="dc-row" disabled={!thread} onClick={() => void open(a.threadId)}>{thread?.title ?? "Archived"}</button>
            <div className="dc-line">
              <button className="dc-subtle" onClick={() => { rememberMember(JSON.stringify(a)); pick(a.threadId); setName(a.name); }}>Rename</button>
              <button className="dc-subtle" disabled={pending || !!room.archived} onClick={() => void save({ ...room,
                past: [...(room.past ?? []).filter(m => m.threadId !== a.threadId), a],
                members: members.filter(m => m !== a) })}>Remove</button>
            </div>
          </div>;
        })}
        <form className="dc-panel" onSubmit={async e => {
          e.preventDefault();
          if (!candidate || room.archived || memberChanged) return;
          if (await save({ ...room, members: [...members.filter(m => m.threadId !== memberId), { name: alias, threadId: candidate.id }],
            past: (room.past ?? []).filter(m => m.threadId !== memberId) })) {
            setName(""); pick(""); rememberMember(undefined);
            setTargets([...new Set([...selected.map(a => a.threadId), candidate.id])]);
          }
        }}>
          <label>Working chat
            <select value={memberId} onChange={e => {
              const thread = usable.find(t => t.id === e.target.value);
              rememberMember(JSON.stringify(members.find(m => m.threadId === thread?.id) ?? null));
              pick(thread?.id ?? "");
              setName(thread ? members.find(m => m.threadId === thread.id)?.name ?? localName(thread.id) : "");
            }}>
              <option value="">Choose a chat</option>
              {usable.map(t => <option key={t.id} value={t.id}>{t.title} · {t.modelSelection.model} · {t.id.slice(-6)}</option>)}
            </select>
          </label>
          {memberChanged && <p role="alert">Another client changed this agent. Select the chat again to reload it.</p>}
          <input onFocus={() => { if (memberBaseline === undefined) rememberMember(JSON.stringify(named ?? null)); }} placeholder="Agent name" aria-label="Agent name" maxLength={32} value={name} onChange={e => setName(e.target.value)}/>
          <button className="dc-primary" disabled={pending || !!room.archived || (!named && members.length >= 6) ||
            memberChanged || !candidate || !aliasPattern.test(alias) || members.some(m => m.threadId !== memberId && m.name.toLowerCase() === alias.toLowerCase())}>
            {named ? "Save name" : "Add agent"}</button>
          <button type="button" className="dc-subtle" disabled={pending || !!room.archived} onClick={() => void createChat()}>New working chat</button>
          <small>Save the first message, then choose that chat here. Each agent keeps its own T3 history.</small>
        </form>
        {!!room.past?.length && <details><summary>Previous agents</summary>
          {room.past.map(m => <button key={m.threadId} className="dc-row" onClick={() => void open(m.threadId)}>@{m.name}</button>)}
        </details>}
        <strong>Channel activity</strong>
        {room.items.filter(i => !["done", "cancelled"].includes(i.stage)).map(item =>
          <button key={item.id} className="dc-row" onClick={() => setView("plans")}>{item.title} · {item.stage}</button>)}
        {runs.slice(0, 8).map(r => <button key={r.runId} className="dc-row" onClick={() => {
          closeChannel(); void navigate({ to: "/workflows", search: { env: id, run: r.runId } });
        }}>{r.title} · {r.status}</button>)}
        <button className="dc-subtle" onClick={() => show("jobs")}>Jobs & approvals</button>
        <button className="dc-subtle" onClick={() => show("settings")}>Integrations</button>
        <button className="dc-subtle" onClick={() => show("settings", true)}>Worktree cleanup</button>
        {!book.book.rooms[roomId] && <button className="dc-primary" disabled={pending} onClick={() => void save(room)}>Save channel</button>}
        {!room.archived && <details>
          <summary>Channel settings</summary>
          <label>Shared channel path
            <input value={path} onFocus={() => { if (renaming === undefined) { rename(title); setPath(title); } }}
              onChange={e => setPath(e.target.value)}/>
          </label>
          {renaming !== undefined && renaming !== title && <p role="alert">The channel name changed. Reload before renaming.</p>}
          <button className="dc-subtle" disabled={pending || !valid || duplicate(valid) || renaming !== title || valid === title}
            onClick={async () => { if (valid && await save({ ...room, name: valid })) rename(undefined); }}>Rename or move</button>
          <small>Native folders retain their names. Archiving hides only this channel. Jobs and working chats stay active.</small>
          <button className="dc-subtle" disabled={pending} onClick={() => void save({ ...room, archived: true })}>Archive channel</button>
        </details>}
      </aside>}
    </div>
  </>;
}

