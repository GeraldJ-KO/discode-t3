import { closeChannel } from "./directory";
import { useNavigate } from "@tanstack/react-router";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useState } from "react";
import { useShownThreadRouteTarget } from "../hooks/useShownThreadRouteTarget";
import { useConnectedEnvironmentIds, useEnvironments } from "../state/environments";
import { useQuietThreadShell } from "../state/entities";
import { buildThreadRouteParams } from "../threadRoutes";
import { useSidebarMobile } from "../components/ui/sidebar";
import {
  composerDraftHasUserContent,
  composerTargetKey,
  resolveComposerDraftKey,
  useComposerDraftStore,
} from "../composerDraftStore";
import { hasPendingKeys } from "../components/chat/pendingKeys";
import { countPreparingComposerImages } from "../components/chat/preparingComposerImages";
import { aliasPattern, sameThread, useAgents, type AddressRequest, type AgentAddress } from "./agentAddress";

function hasDraft(ref: ScopedThreadRef) {
  const store = useComposerDraftStore.getState();
  return composerDraftHasUserContent(store.getComposerDraft(ref)) ||
    [composerTargetKey(ref), resolveComposerDraftKey(store, ref)].some(
      (key) => key !== null && (hasPendingKeys(key) || countPreparingComposerImages(key) > 0),
    );
}

function AgentRow({ agent, selected, pick, forget }: {
  agent: AgentAddress;
  selected: boolean;
  pick: () => void;
  forget: () => void;
}) {
  const shell = useQuietThreadShell(agent.ref);
  return (
    <div className="dc-line">
      <button className="dc-row" aria-pressed={selected} onClick={pick}>
        <span className="dc-avatar">{agent.name[0]?.toUpperCase()}</span>
        <span className="dc-fill">
          <strong>@{agent.name}</strong>
          <small>{shell?.title ?? "Unavailable on this device"}</small>
        </span>
        <small>{shell?.modelSelection.model}</small>
      </button>
      <button className="dc-subtle" aria-label={"Forget name " + agent.name} onClick={forget}>
        Forget
      </button>
    </div>
  );
}

export default function AgentPanel({ close, request }: {
  close: () => void;
  request: AddressRequest | undefined;
}) {
  const [agents, save] = useAgents();
  const { shownTarget } = useShownThreadRouteTarget();
  const here = shownTarget?.kind === "server" ? shownTarget.threadRef : null;
  const active = useQuietThreadShell(here);
  const existing = here ? agents.find((agent) => sameThread(agent.ref, here)) : undefined;
  const [name, setName] = useState(existing?.name ?? "");
  const [recipient, setRecipient] = useState(request?.name ?? existing?.name ?? agents[0]?.name ?? "");
  const [text, setText] = useState(request?.text ?? "");
  const [error, setError] = useState("");
  const connected = useConnectedEnvironmentIds();
  const { environments } = useEnvironments();
  const matches = agents.filter((agent) => agent.name.toLowerCase() === recipient.toLowerCase());
  const ref = matches.length === 1 ? matches[0]!.ref : null;
  const target = useQuietThreadShell(ref);
  const host = environments.find((env) => env.environmentId === ref?.environmentId);
  const available = target && ref && !target.archivedAt && connected.includes(ref.environmentId);
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const current = here && ref && sameThread(here, ref);
  const open = async (copy: boolean) => {
    if (!available || !ref) return;
    setError("");
    if (copy && (hasDraft(ref) || request?.blocked)) {
      setError("The destination already has a draft or the source includes attachments. Open the thread to review it first.");
      return;
    }
    try {
      if (copy) useComposerDraftStore.getState().setPrompt(ref, text.trim());
      closeChannel();
      await navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(ref) });
      if (isMobile) setOpenMobile(false);
      close();
    } catch {
      setError("Could not open this thread. Check the environment and review its draft before retrying.");
    }
  };
  const choose = (value: string) => {
    setRecipient(value);
    setError("");
  };
  const invalid = !aliasPattern.test(name) ||
    agents.some((a) => a.name.toLowerCase() === name.toLowerCase() && here && !sameThread(a.ref, here));
  return (
    <div className="dc-panel">
      <button className="dc-subtle" onClick={() => window.dispatchEvent(new CustomEvent("discode:team", { detail: request }))}>Open channel room · address multiple agents</button>
      <p>Give an existing chat a name on this device. Type <code>@name: message</code> in a composer to preview a handoff. Each chat keeps its own model and history.</p>
      {active && here && !active.archivedAt ? (
        <form className="dc-box" onSubmit={(event) => {
          event.preventDefault();
          if (invalid) return;
          save((before) => [...before.filter((a) => !sameThread(a.ref, here)), { name, ref: here }]);
          choose(name);
        }}>
          <label htmlFor="dc-name">{existing ? "Rename" : "Name"} the agent in <strong>{active.title}</strong></label>
          <div className="dc-line">
            <input id="dc-name" value={name} placeholder="Astra" maxLength={32} autoComplete="off"
              onChange={(event) => setName(event.target.value.trim().replace(/^@/, ""))} />
            <button className="dc-primary" disabled={invalid || existing?.name === name}>Save name</button>
          </div>
          {name && invalid && <small>Choose a unique name starting with a letter. Use letters, numbers, underscores or hyphens.</small>}
        </form>
      ) : <p className="dc-box">Open a saved chat to give its agent a name.</p>}
      {agents.length > 0 && (
        <div className="dc-list">
          {agents.map((agent) => (
            <AgentRow key={agent.name} agent={agent} selected={ref !== null && sameThread(ref, agent.ref)}
              pick={() => choose(agent.name)}
              forget={() => {
                save((before) => before.filter((item) => !sameThread(item.ref, agent.ref)));
                if (ref && sameThread(ref, agent.ref)) choose("");
                if (here && sameThread(here, agent.ref)) setName("");
              }} />
          ))}
        </div>
      )}
      {request && <p role="status">Your source draft is unchanged. {request.blocked
        ? "Attachments and context stay with it. Open the destination and attach them there."
        : "Review the copy in the destination before sending."}</p>}
      {recipient && !ref && <p role="alert">No unique agent named @{recipient}. Choose a saved name.</p>}
      {ref && (
        <div className="dc-box">
          <strong>@{recipient} · {host?.label ?? "Disconnected"}</strong>
          <small>{target?.title ?? "Thread unavailable"} · {target?.modelSelection.instanceId} {target?.modelSelection.model}</small>
          {!available ? <p>Reconnect or restore this chat before addressing it.</p> : (
            <>
              {!request?.blocked && <textarea aria-label="Message for the named agent" value={text}
                placeholder="Draft a message…" rows={3} onChange={(e) => setText(e.target.value)} />}
              <div className="dc-line">
                <button className="dc-subtle" onClick={() => void open(false)}>Open chat</button>
                <button className="dc-primary" disabled={!text.trim() || request?.blocked || Boolean(current && request)}
                  onClick={() => void open(true)}>Copy to composer</button>
              </div>
            </>
          )}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
