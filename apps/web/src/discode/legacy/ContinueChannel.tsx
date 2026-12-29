import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { AuthFilesystemWriteScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { useEffect, useId, useMemo, useRef, useState } from "react";

import { useSidebarMobile } from "../../components/ui/sidebar";
import { useScratchProject } from "../../hooks/useScratchProject";
import { randomUUID } from "../../lib/utils";
import { readThreadShell, useProjects, useQuietThreadShells } from "../../state/entities";
import { useConnectedEnvironmentIds, useEnvironments } from "../../state/environments";
import { projectEnvironment } from "../../state/projects";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { aliasPattern } from "../agentAddress";
import { openChannel } from "../directory";
import { useRoomBook, type AgentMember } from "../roomState";
import type { Archive, ArchiveChannel, ArchiveInfo } from "./archive";
import { uploadTimeline } from "./pages";

interface Source {
  archive: Archive;
  info: ArchiveInfo;
  channel: ArchiveChannel;
  close: () => void;
}

export default function ContinueChannel(props: Source) {
  const [open, setOpen] = useState(false);
  const [host, setHost] = useState("");
  const { environments } = useEnvironments();
  const connected = useConnectedEnvironmentIds();
  const hosts = environments.filter((env) => connected.includes(env.environmentId));
  const selected = hosts.find((env) => env.environmentId === host);
  if (!open) return (
    <button className="dc-primary" onClick={() => setOpen(true)}>Continue in channel</button>
  );
  return <div className="dc-box">
    <div className="dc-line">
      <strong className="dc-fill">Continue in a new channel</strong>
      <button className="dc-subtle" onClick={() => setOpen(false)}>Cancel</button>
    </div>
    <label>Destination host
      <select value={host} onChange={(e) => setHost(e.target.value)}>
        <option value="">Choose a connected host…</option>
        {hosts.map((env) => <option key={env.environmentId} value={env.environmentId}>
          {env.label} · {env.environmentId}
        </option>)}
      </select>
    </label>
    {selected && <Destination key={host} {...props} id={selected.environmentId} host={selected.label} />}
  </div>;
}

function Destination(props: Source & { id: EnvironmentId; host: string }) {
  const { id } = props;
  const projects = useProjects().filter((project) => project.environmentId === id && !project.archivedAt);
  const [target, setTarget] = useState("");
  const [opening, setOpening] = useState(false);
  const allowed = useEnvironmentScope(id, AuthFilesystemWriteScope);
  const { openScratchProject } = useScratchProject();
  const project = projects.find((item) => item.id === target);
  const scratch = projects.find((item) => item.isScratch);
  if (!allowed) return <p>Choose a host where you can write workspace files.</p>;
  return <>
    <label>Destination project
      <select value={target} onChange={(e) => setTarget(e.target.value)}>
        <option value="">Choose a project…</option>
        {projects.map((item) => <option key={item.id} value={item.id}>
          {item.title} · {item.workspaceRoot}
        </option>)}
      </select>
    </label>
    {!scratch ? <>
      <p>Channel history lives in the host’s “No project” workspace. Enable it before copying posts.</p>
      <button className="dc-subtle" disabled={opening} onClick={async () => {
        setOpening(true);
        try { await openScratchProject(id); } finally { setOpening(false); }
      }}>Enable shared rooms on {props.host}</button>
    </> : project && <Preview key={JSON.stringify([target, scratch.workspaceRoot])}
      {...props} projectId={project.id} projectTitle={project.title} cwd={scratch.workspaceRoot} />}
  </>;
}

function usable(thread: EnvironmentThreadShell, environmentId: EnvironmentId, projectId: ProjectId) {
  return thread.environmentId === environmentId && thread.projectId === projectId &&
    !thread.archivedAt && !thread.workflowRun && !thread.handoff && !thread.lineage.sideChat &&
    thread.lineage.relationshipToParent !== "subagent";
}

function Preview({ id, projectId, projectTitle, host, cwd, archive, channel, info, close }: Source & {
  id: EnvironmentId; projectId: ProjectId; projectTitle: string; host: string; cwd: string;
}) {
  const suggestions = useId();
  const [key] = useState(() => "history-" + randomUUID());
  const [name, setName] = useState(channel.label.slice(0, 80));
  const [consent, setConsent] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [manual, setManual] = useState("");
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const directory = useRoomBook(id, projectId, cwd, key);
  const write = useAtomCommand(projectEnvironment.writeFile, { reportFailure: false });
  const posts = useMemo(() => archive.posts.filter((post) =>
    post.channelId === channel.channelId && post.deletedAt === null), [archive, channel.channelId]);
  const eligible = useQuietThreadShells().filter((row) => usable(row, id, projectId));
  const byId = new Map<string, EnvironmentThreadShell>(eligible.map((row) => [row.id, row]));
  // An ID by itself cannot prove a hub reference belongs to this checkout.
  const links = new Map<string, { original: string; match?: EnvironmentThreadShell }>();
  for (const link of channel.threads) {
    const previous = links.get(link.threadId);
    const match = link.projectId === projectId ? byId.get(link.threadId) : undefined;
    if (previous?.match && !match) continue;
    links.set(link.threadId, {
      original: link.agentName || previous?.original || "",
      ...(match ? { match } : {}),
    });
  }
  const [selected, select] = useState(() => {
    const initial = new Map<ThreadId, string>();
    const handles = new Set<string>();
    for (const { match, original } of links.values()) {
      if (!match) continue;
      const handle = original.trim().replace(/^@/, "").replace(/\s+/g, "-");
      const keep = handles.size < 6 && aliasPattern.test(handle) && !handles.has(handle.toLowerCase());
      if (keep) handles.add(handle.toLowerCase());
      initial.set(match.id, keep ? handle : "");
    }
    return initial;
  });
  const change = (threadId: ThreadId, value: string | null) => {
    setConsent(false);
    const next = new Map(selected);
    if (value === null) next.delete(threadId);
    else next.set(threadId, value);
    select(next);
  };
  const linked = [...selected.keys()];
  const members: AgentMember[] = [...selected].flatMap(([threadId, value]) => {
    const name = value.trim().replace(/^@/, "");
    return name ? [{ threadId, name }] : [];
  });
  const duplicate = Object.values(directory.book.rooms).some((room) =>
    room.name?.toLowerCase() === name.trim().toLowerCase());
  const unavailable = linked.some((threadId) => !byId.has(threadId));
  const issue = !name.trim() || name.split(" / ").some((part) => !part.trim())
    ? "Enter a channel name." : duplicate ? "Choose a new channel name. The existing channel will stay unchanged."
    : unavailable ? "A selected chat is no longer available. Remove it or reconnect."
    : members.length > 6 ? "Keep at most six named agents. Leave other names blank to link chats only."
    : members.some((agent) => !aliasPattern.test(agent.name)) ?
      "Use up to 32 letters, digits, underscores or hyphens. Start with a letter."
    : new Set(members.map((agent) => agent.name.toLowerCase())).size !== members.length ?
      "Use a different name for each agent." : "";
  const busy = !!progress;
  const recover = async () => {
    if (!consent || pending.current || issue || !directory.ready || directory.pending) return;
    const controller = new AbortController();
    pending.current = controller;
    const signal = controller.signal;
    setError("");
    setProgress("Preparing posts…");
    try {
      if (directory.book.rooms[key]) throw new Error("This channel key already exists. Reopen History.");
      const legacy = await uploadTimeline({
        id, cwd, room: key, channelId: channel.channelId, source: info.source, posts, signal,
        progress: setProgress,
        write: async (relativePath, contents) => {
          const result = await write({ environmentId: id, input: { cwd, relativePath, contents } });
          if (result._tag !== "Success") throw new Error("Unable to copy posts. Check host file access.");
        },
      });
      signal.throwIfAborted();
      for (const threadId of linked) {
        const current = readThreadShell(scopeThreadRef(id, threadId));
        if (!current || !usable(current, id, projectId)) throw new Error("One of the selected chats changed.");
      }
      setProgress("Saving channel…");
      const saved = await directory.save({ name: name.trim(), members, linked, items: [], legacy });
      if (!saved) throw new Error("Could not save the new channel. Refresh the directory and reopen History.");
      if (signal.aborted) return;
      if (isMobile) setOpenMobile(false);
      close();
      openChannel(scopeProjectRef(id, projectId), key, "conversation", name.trim());
    } catch (cause) {
      if (!signal.aborted) {
        setError((cause instanceof Error ? cause.message : "Could not import this channel.") +
          " Earlier pages may remain on this host. Reopen the import to start with a fresh location.");
      }
    } finally {
      pending.current = null;
      setProgress("");
      setConsent(false);
    }
  };
  return <div className="dc-box">
    <label>New channel name
      <input value={name} maxLength={80} disabled={busy} onChange={(e) => {
        setName(e.target.value);
        setConsent(false);
      }} />
    </label>
    <p>{posts.length} posts · {channel.deleted} deleted posts excluded · {members.length} named agents · {linked.length} linked chats</p>
    <small>{host} · {projectTitle} · {projectId}</small>
    {links.size > 0 && <details open>
      <summary>Archived agents and chat IDs</summary>
      <div className="dc-list">
        {[...links].map(([threadId, link]) => <div key={threadId} className="dc-line">
          <span className="dc-fill"><strong>{link.original || "Unnamed chat"}</strong><small>{threadId}</small></span>
          {link.match ? selected.has(link.match.id) ? <small>Linked below</small> :
            <button className="dc-subtle" disabled={busy}
              onClick={() => { if (link.match) change(link.match.id, ""); }}>Link match</button>
            : <small>No verified project match</small>}
        </div>)}
      </div>
    </details>}
    <datalist id={suggestions}>
      {[...new Set(channel.threads.map((link) => link.agentName?.trim().replace(/^@/, "").replace(/\s+/g, "-")))]
        .map((agent) => agent && aliasPattern.test(agent) ? <option key={agent} value={agent} /> : null)}
    </datalist>
    <p>Give linked chats an agent name to address them here. Leave names blank to keep ordinary chat links.</p>
    <div className="dc-list">
      {[...selected].map(([threadId, alias]) => <div key={threadId} className="dc-line">
        <span className="dc-fill"><strong>{byId.get(threadId)?.title ?? "Unavailable"}</strong><small>{threadId}</small></span>
        <input className="dc-fill" disabled={busy} value={alias} list={suggestions} maxLength={33} aria-label={"Agent name for " + threadId}
          placeholder="Agent name" onChange={(event) => change(threadId, event.target.value)} />
        <button className="dc-subtle" disabled={busy} onClick={() => change(threadId, null)}>Remove</button>
      </div>)}
    </div>
    <div className="dc-line">
      <select className="dc-fill" aria-label="Link another chat" disabled={busy} value={manual}
        onChange={(e) => setManual(e.target.value)}>
        <option value="">Choose another project chat…</option>
        {eligible.filter((row) => !selected.has(row.id)).map((row) =>
          <option key={row.id} value={row.id}>{row.title} · {row.id}</option>)}
      </select>
      <button className="dc-subtle" disabled={busy || !byId.has(manual)} onClick={() => {
        const row = byId.get(manual);
        if (row) change(row.id, "");
        setManual("");
      }}>Link chat</button>
    </div>
    <p>Copy all undeleted posts and attachment names from this channel, including posts outside the search results.
      The files stay in the offline export. You can link chats later. No messages will be sent.</p>
    <small>Shared history storage · {cwd} · .discode/legacy</small>
    {busy && <p role="status">Keep this view open. Interrupting a copy can leave unlinked pages on the host.</p>}
    <label className="dc-line">
      <input type="checkbox" style={{ width: "auto" }} checked={consent} disabled={busy}
        onChange={(e) => setConsent(e.target.checked)} />
      I allow copying these posts and links to {host}. Other users with access to this workspace can read them.
    </label>
    {issue && <p role="alert">{issue}</p>}
    {(directory.problem || directory.error || error) && <p role="alert">{error || directory.error || directory.problem}</p>}
    {!directory.ready && !directory.problem && <small>Loading the destination directory…</small>}
    {directory.problem && <button className="dc-subtle" onClick={directory.refresh}>Retry</button>}
    <button className="dc-primary" disabled={busy || !!issue || !!error || !consent || !directory.ready || directory.pending}
      onClick={() => void recover()}>
      {progress || "Copy history and open channel"}
    </button>
  </div>;
}
