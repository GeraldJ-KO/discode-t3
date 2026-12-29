import { useNavigate } from "@tanstack/react-router";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { useSidebarMobile } from "../components/ui/sidebar";
import { useQuietThreadShells } from "../state/entities";
import { useConnectedEnvironmentIds, useEnvironments } from "../state/environments";
import { buildThreadRouteParams } from "../threadRoutes";
import { closeChannel } from "./directory";
import ContinueChannel from "./legacy/ContinueChannel";
import {
  forgetArchive, listArchives, mapArchive, parseArchive, readArchive, saveArchive,
  type Archive, type ArchiveInfo,
} from "./legacy/archive";

const pageSize = 30;

function Reader({ info, archive, remap, close }: {
  info: ArchiveInfo;
  archive: Archive;
  remap: (value: string) => void;
  close: () => void;
}) {
  const [channelId, setChannelId] = useState("");
  const [query, setQuery] = useState("");
  const [deleted, setDeleted] = useState(false);
  const [page, setPage] = useState(0);
  const [error, setError] = useState("");
  const term = useDeferredValue(query.trim().toLowerCase());
  const channels = useMemo(() => new Map(archive.chat.channels.map((c) => [c.channelId, c])), [archive]);
  const results = useMemo(() => archive.posts.filter((post) => {
    if ((channelId && channelId !== post.channelId) || (!deleted && post.deletedAt !== null)) return false;
    return !term || [post.authorName, post.content, post.id, channels.get(post.channelId)?.label]
      .some((text) => text?.toLowerCase().includes(term)) ||
      post.attachments?.some((a) => a.name.toLowerCase().includes(term));
  }), [archive, channelId, deleted, channels, term]);
  const { environments } = useEnvironments();
  const connected = useConnectedEnvironmentIds();
  const threads = useQuietThreadShells();
  const native = new Map(threads.filter((t) => t.environmentId === info.environment)
    .map((t) => [String(t.id), t]));
  const selected = channels.get(channelId);
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const choose = (id: string) => {
    setChannelId(id);
    setPage(0);
  };
  const start = page * pageSize;
  return (
    <>
      <div className="dc-line">
        <select aria-label="Legacy channel" value={channelId} onChange={(e) => choose(e.target.value)}>
          <option value="">All {channels.size} channels</option>
          {archive.chat.channels.map((channel) => (
            <option key={channel.channelId} value={channel.channelId}>{channel.label} · {channel.messages}</option>
          ))}
        </select>
        <button className="dc-subtle" aria-pressed={deleted} onClick={() => {
          setDeleted(!deleted);
          setPage(0);
        }}>{deleted ? "Hide" : "Show"} deleted ({archive.chat.deletedMessages})</button>
      </div>
      {!selected && <small>Select one channel to continue it in a project.</small>}
      <input type="search" value={query} aria-label="Search legacy posts"
        placeholder="Find a post, author, channel or attachment…" onChange={(e) => {
          setQuery(e.target.value);
          setPage(0);
        }} />
      {selected && (
        <ContinueChannel key={selected.channelId} channel={selected} archive={archive} info={info} close={close} />
      )}
      {selected && selected.threads.length > 0 && (
        <details className="dc-box" open>
          <summary>Working chats</summary>
          <label>Match thread IDs on this host
            <select value={info.environment} onChange={(e) => remap(e.target.value)}>
              <option value="">Choose a host…</option>
              {environments.map((env) => (
                <option key={env.environmentId} value={env.environmentId}>{env.label} · {env.environmentId}</option>
              ))}
            </select>
          </label>
          {info.source === "hub.sqlite" && <small>Hub references have no local project ID. Verify the host and title before opening.</small>}
          <div className="dc-list">
            {[...new Map(selected.threads.map((t) => [t.threadId, t])).values()].map((link) => {
              const thread = native.get(link.threadId);
              const available = thread && connected.includes(thread.environmentId) &&
                (thread.projectId === link.projectId || (info.source === "hub.sqlite" && link.projectId === null));
              return (
                <button className="dc-row" key={link.threadId} disabled={!available}
                  onClick={async () => {
                    if (!thread || !available) return;
                    try {
                      closeChannel();
                      await navigate({
                        to: "/$environmentId/$threadId",
                        params: buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id)),
                      });
                      if (isMobile) setOpenMobile(false);
                      close();
                    } catch { setError("Could not open that thread. Check the host and try again."); }
                  }}>
                  <span className="dc-fill">
                    <strong>{available ? thread.title : link.title ?? "Working chat"}</strong>
                    <small>{link.threadId}</small>
                  </span>
                  <small>{available ? "Open →" : "No connected match"}</small>
                </button>
              );
            })}
          </div>
          {error && <p role="alert">{error}</p>}
        </details>
      )}
      <div className="dc-line">
        <small className="dc-fill" role="status">{results.length
          ? (start + 1) + "–" + Math.min(start + pageSize, results.length) + " of " + results.length
          : "No matching posts"}</small>
        <button className="dc-subtle" disabled={!page} onClick={() => setPage(page - 1)}>Newer</button>
        <button className="dc-subtle" disabled={start + pageSize >= results.length}
          onClick={() => setPage(page + 1)}>Older</button>
      </div>
      <div className="dc-list" key={JSON.stringify([page, channelId, term])} style={{ maxHeight: "44vh" }}>
        {results.slice(start, start + pageSize).map((post) => (
          <article className="dc-box" key={post.id}>
            {!selected && <button className="dc-subtle" onClick={() => choose(post.channelId)}>
              {channels.get(post.channelId)?.label} →
            </button>}
            <div><strong>{post.authorName}</strong> <small>{post.createdAt} {post.pinned && " · Pinned"} {post.deletedAt && " · Deleted"}</small></div>
            {post.replyToMessageId && <button className="dc-subtle" onClick={() => {
              setQuery(post.replyToMessageId ?? "");
              setPage(0);
            }}>Find original post</button>}
            <div style={{ whiteSpace: "pre-wrap" }}>{post.content}</div>
            {post.attachments?.map((item) => <small key={item.id}>{item.name} · Search archive/attachments for {item.id}</small>)}
          </article>
        ))}
      </div>
    </>
  );
}

export default function HistoryPanel({ close }: { close: () => void }) {
  const [catalog, setCatalog] = useState<ArchiveInfo[]>([]);
  const [id, setId] = useState("");
  const [archive, setArchive] = useState<Archive>();
  const [manifest, setManifest] = useState<File>();
  const [entities, setEntities] = useState<File>();
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [adding, setAdding] = useState(false);
  const active = catalog.find((info) => info.id === id);
  useEffect(() => {
    let cancelled = false;
    void listArchives().then((items) => {
      if (!cancelled) {
        setCatalog(items);
        setId(items[0]?.id ?? "");
      }
    }).catch(() => setError("Local archive storage is unavailable. Open the exported index.html instead."))
      .finally(() => setBusy(false));
    return () => { cancelled = true; };
  }, []);
  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    void readArchive(id).then((data) => {
      if (cancelled) return;
      if (data) setArchive(data);
      else setError("This archive was cleared in another window. Reopen History.");
    }).catch(() => setError("Unable to read the archive on this device."));
    return () => { cancelled = true; };
  }, [id]);
  function select(value: string) {
    setArchive(undefined);
    setId(value);
    setError("");
    setConfirm(false);
    setAdding(false);
  }
  async function change(run: () => Promise<void>) {
    setError("");
    setBusy(true);
    try { await run(); }
    catch (cause) {
      setError(cause instanceof Error && cause.name === "Error" && cause.message.length < 150
        ? cause.message : "Check the manifest, posts file and available device storage, then try again.");
    } finally { setBusy(false); }
  }
  return (
    <div className="dc-panel">
      {active && (
        <div className="dc-line">
          <select aria-label="Saved archive" value={id} disabled={busy} onChange={(e) => select(e.target.value)}>
            {catalog.map((info) => <option key={info.id} value={info.id}>{info.name} · {info.messages} posts</option>)}
          </select>
          <button className="dc-subtle" disabled={busy} onClick={() => setAdding(!adding)}>{adding ? "Cancel" : "Import"}</button>
          <button className="dc-subtle" disabled={busy} onClick={() => setConfirm(!confirm)}>Clear</button>
        </div>
      )}
      {confirm && active && <div className="dc-box">
        <p>Remove {active.name} from this device? The original export and native threads stay unchanged.</p>
        <div className="dc-line">
          <button className="dc-subtle" onClick={() => setConfirm(false)}>Cancel</button>
          <button className="dc-primary" disabled={busy} onClick={() => void change(async () => {
            await forgetArchive(id);
            const others = catalog.filter((entry) => entry.id !== id);
            setCatalog(others);
            select(others[0]?.id ?? "");
          })}>Clear this archive</button>
        </div>
      </div>}
      {(!active || adding) && (
        <form className="dc-box" onSubmit={(e) => {
          e.preventDefault();
          if (!manifest || !entities || busy) return;
          void change(async () => {
            const result = await parseArchive(manifest, entities, label);
            await saveArchive(result.info, result.archive);
            setCatalog([...catalog, result.info]);
            setManifest(undefined);
            setEntities(undefined);
            setLabel("");
            select(result.info.id);
          });
        }}>
          <strong>Import legacy channel posts</strong>
          <p>Choose both files from one offline conversion. This browser profile stores a searchable copy, including deleted text and attachment names. Files stay in the export.</p>
          <label>Archive name<input required value={label} maxLength={80} onChange={(e) => setLabel(e.target.value)} /></label>
          <label>manifest.json<input type="file" required accept=".json" onChange={(e) => setManifest(e.target.files?.[0])} /></label>
          <label>archive/entities.jsonl<input type="file" required accept=".jsonl" onChange={(e) => setEntities(e.target.files?.[0])} /></label>
          <button className="dc-primary" disabled={busy || !manifest || !entities || !label.trim()}>Import on this device</button>
        </form>
      )}
      {busy && <small role="status">Reading local archive storage…</small>}
      {error && <p role="alert">{error}</p>}
      {archive && active && !adding && <Reader key={id} info={active} archive={archive} close={close}
        remap={(environment) => {
          if (busy) return;
          void change(async () => {
            const updated = { ...active, environment };
            await mapArchive(updated);
            setCatalog(catalog.map((info) => info.id === id ? updated : info));
          });
        }} />}
    </div>
  );
}
