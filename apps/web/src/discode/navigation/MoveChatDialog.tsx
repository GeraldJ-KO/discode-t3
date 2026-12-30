import { scopedProjectKey } from "@t3tools/client-runtime/environment";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { ThreadGroup } from "@t3tools/contracts/orchestrationV2";
import { useGT } from "gt-react";
import { useState } from "react";

import { useSetThreadGroups } from "../../components/ThreadGroupDialog";
import { ThreadGroupIcon } from "../../components/ProjectFavicon";
import { Button } from "../../components/ui/button";
import {
  Dialog, DialogDescription, DialogFooter, DialogHeader, DialogPanel, DialogPopup, DialogTitle,
} from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import { randomUUID } from "../../lib/utils";
import { readEnvironmentThreadGroupsEnabled, useQuietThreadShells } from "../../state/entities";
import { readEnvironmentScope } from "../../state/session";
import type { Channel } from "../channelActions";
import { folderPath } from "./folders";

export function useMoveChatDialog() {
  const [moving, moveChat] = useState<Channel | null>(null);
  return {
    moveChat,
    moveDialog: moving && <MoveChatDialog thread={moving} close={() => moveChat(null)} />,
  };
}

function MoveChatDialog({ thread, close }: { thread: Channel; close: () => void }) {
  const gt = useGT();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const setGroups = useSetThreadGroups();
  const groups = new Map<string, ThreadGroup>();
  const checkout = scopedProjectKey(thread);
  const threads = useQuietThreadShells();
  for (const row of threads) {
    if (row.archivedAt || !row.group || scopedProjectKey(row) !== checkout) continue;
    groups.set(row.group.id, row.group);
  }
  const path = folderPath(name);
  const matches = [...groups.values()].filter((group) =>
    group.name.toLowerCase().includes(name.trim().toLowerCase()));
  const exists = matches.some((group) => group.name.toLowerCase() === path?.toLowerCase());
  const move = async (group: ThreadGroup) => {
    if (busy) return;
    if (!readEnvironmentThreadGroupsEnabled(thread.environmentId) ||
        !readEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope)) {
      setError(gt`Check your permissions and the Thread groups setting on this machine.`);
      return;
    }
    setBusy(true);
    try {
      const failed = await setGroups([{ thread, group }]);
      if (failed.length === 0) close();
      else setError(gt`Could not move this chat. Reopen the menu to try again.`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) close(); }}>
      <DialogPopup>
        <form onSubmit={(event) => {
          event.preventDefault();
          if (path && !exists) void move({ id: randomUUID(), name: path });
        }}>
          <DialogHeader>
            <DialogTitle>{gt`Move to folder`}</DialogTitle>
            <DialogDescription>{thread.title}</DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="dc-folder-editor">
              <Input autoFocus value={name} onChange={(e) => setName(e.target.value)}
                maxLength={80} aria-label={gt`Folder name`} placeholder={gt`Search or create a folder`} />
              <p>{gt`Use Parent / Child to create a nested folder in this checkout.`}</p>
              {matches.map((group) => (
                <Button key={group.id} type="button" variant="outline"
                  disabled={busy || !!error || group.id === thread.group?.id}
                  onClick={() => void move(group)}>
                  {group.icon && <ThreadGroupIcon icon={group.icon} className="size-3.5" />}
                  <span className="truncate" dir="auto">{group.name}</span>
                </Button>
              ))}
              {error && <p role="alert">{error}</p>}
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={close}>{gt`Cancel`}</Button>
            <Button type="submit" disabled={busy || !!error || !path || exists}>
              {busy ? gt`Saving…` : gt`Create and move`}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
