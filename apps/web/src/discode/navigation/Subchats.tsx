import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { orchestrationV2WorktreePending } from "@t3tools/shared/orchestrationV2ThreadError";
import { useGT } from "gt-react";
import { MessageSquarePlusIcon } from "lucide-react";
import { useState } from "react";

import { useSideChat } from "../../components/chat/useSideChat";
import { toastManager } from "../../components/ui/toast";
import { useSidebarMobile } from "../../components/ui/sidebar";
import { useThreadOutline } from "../../state/entities";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { isThreadPoppedOut } from "../../threadPopoutStore";
import { channelRef, type Channel } from "../channelActions";

export function subchatsByParent(threads: readonly Channel[]) {
  const result = new Map<string, Channel[]>();
  for (const thread of threads) {
    const { parentThreadId, sideChat } = thread.lineage;
    if (!sideChat || !parentThreadId || thread.archivedAt) continue;
    const key = scopedThreadKey(scopeThreadRef(thread.environmentId, parentThreadId));
    const rows = result.get(key);
    if (rows) rows.push(thread);
    else result.set(key, [thread]);
  }
  return result;
}

// Mount only for the current main thread. Reading every row's outline would
// subscribe to an entire project's conversation histories.
export function NewSubchat({ parent }: { parent: Channel }) {
  const ref = channelRef(parent);
  const gt = useGT();
  const [busy, setBusy] = useState(false);
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const allowed = useEnvironmentScope(ref.environmentId, AuthOrchestrationOperateScope);
  const supported = useAtomValue(serverEnvironment.configValueAtom(ref.environmentId),
    (config) => config?.environment.capabilities.sideChats === true);
  const outline = useThreadOutline(ref);
  const available = allowed && supported && !parent.delegatedFrom &&
    parent.lineage.relationshipToParent !== "subagent" && !parent.lineage.sideChat &&
    !isThreadPoppedOut(ref);
  const side = useSideChat({
    threadRef: available ? ref : null,
    readSettings: () => ({ runtimeMode: parent.runtimeMode, modelSelection: parent.modelSelection }),
    onError: (title) => toastManager.add({ type: "error", title }),
  });
  if (!available) return null;
  const pending = !outline || orchestrationV2WorktreePending(parent.worktreePath, outline.projection.runs);
  return (
    <button
      className="dc-icon"
      type="button"
      aria-label={gt`New subchat`}
      title={pending ? gt`Waiting for the workspace` : gt`New subchat`}
      disabled={busy || pending}
      onClick={() => {
        setBusy(true);
        void side.open().then((opened) => {
          if (opened && isMobile) setOpenMobile(false);
        }).finally(() => setBusy(false));
      }}
    >
      <MessageSquarePlusIcon />
    </button>
  );
}
