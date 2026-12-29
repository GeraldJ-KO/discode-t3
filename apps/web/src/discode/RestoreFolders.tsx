import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { threadGroupName } from "@t3tools/client-runtime/state/thread-groups";
import * as Schema from "effect/Schema";
import { useState } from "react";
import { useSetThreadGroups } from "../components/ThreadGroupDialog";
import { useEnvironmentScope } from "../state/session";
import { readEnvironmentThreadGroupsEnabled, readThreadShells } from "../state/entities";

const Manifest = Schema.Struct({
  homeCreated: Schema.Literal(true),
  source: Schema.Literal("statev2.sqlite"),
  chat: Schema.Struct({
    channels: Schema.Array(Schema.Struct({
      channelId: Schema.String,
      label: Schema.String,
      threads: Schema.Array(Schema.Struct({
        threadId: Schema.String,
        projectId: Schema.NullOr(Schema.String),
      })),
    })),
  }),
});

async function preview(file: File, environmentId: EnvironmentId) {
  if (file.size > 32 * 1024 * 1024) throw new Error("The manifest exceeds 32 MB.");
  const manifest = Schema.decodeUnknownSync(Schema.fromJsonString(Manifest))(await file.text());
  const native = readThreadShells().filter((thread) => thread.environmentId === environmentId);
  const byId = new Map<string, typeof native[number]>(native.map((thread) => [thread.id, thread]));
  const channels = new Map<string, Set<string>>();
  for (const channel of manifest.chat.channels) {
    for (const { threadId } of channel.threads) {
      const choices = channels.get(threadId) ?? new Set<string>();
      choices.add(channel.channelId);
      channels.set(threadId, choices);
    }
  }
  const claimed = new Set<string>();
  const changes = [];
  for (const channel of manifest.chat.channels) {
    const name = threadGroupName(channel.label);
    if (!name || !channel.channelId) continue;
    const eligible = channel.threads.flatMap(({ threadId, projectId }) => {
      const thread = byId.get(threadId);
      if (!thread || thread.group || thread.archivedAt || thread.workflowRun ||
        thread.projectId !== projectId || channels.get(threadId)?.size !== 1 ||
        claimed.has(threadId)) return [];
      claimed.add(threadId);
      return [thread];
    });
    if (!eligible.length) continue;
    // Stable across partial imports. A renamed folder keeps its current display name.
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(channel.channelId));
    const id = "discode_" + Array.from(new Uint8Array(digest, 0, 16), (b) => b.toString(16).padStart(2, "0")).join("");
    const group = native.find((item) => item.group?.id === id)?.group ?? { id, name };
    for (const thread of eligible) changes.push({ thread, group });
  }
  return { changes, skipped: channels.size - changes.length };
}

export default function RestoreFolders({ id, label }: { id: EnvironmentId; label: string }) {
  const [plan, setPlan] = useState<Awaited<ReturnType<typeof preview>>>();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const allowed = useEnvironmentScope(id, AuthOrchestrationOperateScope);
  const move = useSetThreadGroups();
  const enabled = readEnvironmentThreadGroupsEnabled(id);
  const load = async (file: File) => {
    setPlan(undefined);
    setStatus("");
    setBusy(true);
    try {
      setPlan(await preview(file, id));
    } catch {
      setStatus("Use a complete Discode conversion manifest under 32 MB in the desktop app or a secure browser context.");
    } finally { setBusy(false); }
  };
  const apply = async () => {
    if (!plan || busy || !allowed || !enabled) return;
    setBusy(true);
    let completed = 0;
    try {
      for (let i = 0; i < plan.changes.length; i += 5) {
        if (!readEnvironmentThreadGroupsEnabled(id)) break;
        const batch = plan.changes.slice(i, i + 5);
        const errors = await move(batch);
        completed += batch.length - errors.length;
        if (errors.length) break;
      }
    } finally {
      setStatus("Grouped " + completed + " of " + plan.changes.length +
        " chats on " + label + ". Reopen the manifest to retry any remaining chats.");
      setPlan(undefined);
      setBusy(false);
    }
  };
  return (
    <details className="dc-box">
      <summary>Restore legacy folders</summary>
      <p>After converting history, select the converter’s manifest.json on this device. Only listed chats with matching thread and project IDs on <strong>{label}</strong> can be grouped. Your archive stays local.</p>
      {!allowed || !enabled ? <small>Requires permission to manage threads and Thread groups enabled in Labs.</small> : (
        <input type="file" accept=".json" aria-label="Conversion manifest" disabled={busy}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void load(file);
          }} />
      )}
      {plan && (
        <>
          <div className="dc-list">
            {plan.changes.map(({ group, thread }) => <small key={thread.id}>{group.name} → {thread.title}</small>)}
          </div>
          <p>{plan.skipped} skipped, including ambiguous, missing or already grouped chats. Use the thread menu to ungroup later.</p>
          <button className="dc-primary" disabled={!allowed || !enabled || busy || !plan.changes.length}
            onClick={() => void apply().catch(() => setStatus("Stopped. Preview again to see remaining changes."))}>
            Group {plan.changes.length} chats on {label}
          </button>
        </>
      )}
      {busy && <small>Working…</small>}
      <span role="status">{status}</span>
    </details>
  );
}
