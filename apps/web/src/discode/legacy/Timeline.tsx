import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useEffect, useRef, useState } from "react";
import type { Post } from "./archive";
import { loadTimeline, type Legacy } from "./pages";

interface Props {
  id: EnvironmentId;
  cwd: string;
  legacy: Legacy;
  quote: (text: string) => void;
}

export default function Timeline(props: Props) {
  return <Reader key={JSON.stringify([props.id, props.cwd, props.legacy.digest])} {...props} />;
}

function Reader({ id, cwd, legacy, quote }: Props) {
  const [page, setPage] = useState(0);
  const [posts, setPosts] = useState<readonly Post[]>([]);
  const [term, setTerm] = useState("");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [ready, setReady] = useState(false);
  const reader = useRef<Awaited<ReturnType<typeof loadTimeline>> | null>(null);
  const request = useRef(0);
  const { digest, channelId, source, pages, posts: count } = legacy;
  const show = async (index: number, text = "") => {
    const token = ++request.current;
    const read = reader.current;
    if (!read) return;
    const match = text.trim().toLowerCase();
    setError("");
    try {
      // At most one page in flight. Stop at the first matching page, then let
      // the user continue the search without downloading the rest of the archive.
      for (let i = 0; i < pages; i++) {
        const next = (index + i) % pages;
        setStatus((match ? "Searching page " : "Opening page ") + (next + 1) + " of " + pages);
        const rows = await read(next);
        if (request.current !== token) return;
        const hits = match ? rows.filter((row) =>
          [row.id, row.authorName, row.content, row.createdAt, ...(row.attachments?.map(a => a.name) ?? [])]
            .some((value) => value.toLowerCase().includes(match))) : rows;
        if (match && !hits.length) continue;
        setPosts(hits);
        setPage(next);
        setQuery(text);
        return;
      }
      setPosts([]);
      setQuery(text);
    } catch {
      if (request.current === token) setError("Unable to verify a history page. Check your connection and retry.");
    } finally {
      if (request.current === token) setStatus("");
    }
  };

  useEffect(() => {
    if (!pages) return;
    const token = ++request.current;
    setReady(false);
    setError("");
    setStatus("Opening imported history…");
    void loadTimeline(id, cwd, { digest, channelId, source, pages, posts: count }).then(async (read) => {
      if (request.current !== token) return;
      const rows = await read(0);
      if (request.current !== token) return;
      reader.current = read;
      setReady(true);
      setPosts(rows);
      setPage(0);
      setQuery("");
      setStatus("");
    }).catch(() => {
      if (request.current !== token) return;
      setError("Imported history is missing, changed or unavailable. Check access to this host.");
      setStatus("");
    });
    return () => { request.current++; reader.current = null; };
  }, [id, cwd, digest, channelId, source, pages, count, attempt]);

  if (!pages) return <p>This channel had no undeleted posts.</p>;
  return <section className="dc-box" aria-label="Imported history">
    <div className="dc-line dc-wrap">
      <strong className="dc-fill">Imported history · {count} posts</strong>
      <small>{source} · Page {page + 1} of {pages}</small>
    </div>
    <form className="dc-line" onSubmit={(event) => {
      event.preventDefault();
      if (!status) void show(0, term.trim());
    }}>
      <input className="dc-fill" type="search" aria-label="Search imported posts"
        placeholder="Text, ID, author or attachment" value={term} onChange={(e) => setTerm(e.target.value)} />
      <button type="submit" className="dc-subtle" disabled={!!status || !!error}>Search</button>
    </form>
    <div className="dc-line dc-wrap">
      {query ? <>
        <button className="dc-subtle" disabled={!!status || !posts.length || pages < 2}
          onClick={() => void show(page + 1, query)}>Next matching page</button>
        <button className="dc-subtle" disabled={!!status}
          onClick={() => { setTerm(""); void show(page); }}>Show whole page</button>
      </> : <>
        <button className="dc-subtle" disabled={!!status || page === 0}
          onClick={() => void show(page - 1)}>Newer</button>
        <button className="dc-subtle" disabled={!!status || page + 1 >= pages}
          onClick={() => void show(page + 1)}>Older</button>
      </>}
      {status && <small role="status">{status}</small>}
      {status && ready && <button className="dc-subtle" onClick={() => {
        request.current++;
        setStatus("");
      }}>Cancel</button>}
    </div>
    {error && <div role="alert">{error} <button className="dc-subtle" onClick={() => setAttempt(attempt + 1)}>Retry</button></div>}
    {!status && !error && query && <small>{posts.length ? "Matches on this page" : "No matches"} for “{query}”</small>}
    <div className="dc-list" key={JSON.stringify([page, query])} style={{ maxHeight: "42vh" }}>
      {posts.map((post) => <article className="dc-box" key={post.id}>
        <div className="dc-line dc-wrap">
          <strong>{post.authorName}</strong>
          <small className="dc-fill">{post.createdAt}{post.pinned && " · Pinned"}</small>
          <button type="button" className="dc-subtle" onClick={() => {
            const text = [post.authorName + " · " + post.createdAt, post.content,
              ...(post.attachments?.map((file) => "Attachment · " + file.name) ?? [])].join("\n");
            quote(text.split(/\r?\n/).map(line => "> " + line).join("\n") + "\n\n");
          }}>Quote</button>
        </div>
        {post.replyToMessageId && <button className="dc-subtle" disabled={!!status}
          onClick={() => {
            const original = post.replyToMessageId ?? "";
            setTerm(original);
            void show(page, original);
          }}>Find original</button>}
        <div style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{post.content}</div>
        {post.attachments?.map((file) => <small key={file.id}>{file.name} · File in offline export</small>)}
      </article>)}
    </div>
  </section>;
}
