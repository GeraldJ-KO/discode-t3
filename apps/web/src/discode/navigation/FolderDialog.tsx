import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { ThreadGroup } from "@t3tools/contracts/orchestrationV2";
import { useGT } from "gt-react";
import { lazy, Suspense, useState } from "react";
import { useSetThreadGroups } from "../../components/ThreadGroupDialog";
import { Button } from "../../components/ui/button";
import {
  Dialog, DialogDescription, DialogFooter, DialogHeader, DialogPanel, DialogPopup, DialogTitle,
} from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import { randomUUID } from "../../lib/utils";
import { readEnvironmentThreadGroupsEnabled } from "../../state/entities";
import { readEnvironmentScope } from "../../state/session";
import type { Channel } from "../channelActions";
import { childPath, folderPath, inBranch, parentPath, type Folder } from "./folders";

const GroupIconEditor = lazy(() => import("../../components/ThreadGroupIconEditor"));

export interface FolderRequest {
  action: "create" | "move" | "rename" | "ungroup";
  folder: Folder;
  members: readonly Channel[];
  paths: ReadonlyMap<string, ThreadGroup | null>;
}

export function FolderDialog({ request, close, start }: {
  request: FolderRequest;
  close: () => void;
  start: (group: ThreadGroup, members: readonly Channel[]) => void;
}) {
  const gt = useGT();
  const { action, folder, members, paths } = request;
  const create = action === "create";
  const ungroup = action === "ungroup";
  const move = action === "move";
  const [name, setName] = useState(create ? "" : folder.name);
  const [icon, setIcon] = useState<ThreadGroup["icon"] | null>(folder.group?.icon);
  const editIcon = action === "rename" && !!folder.group;
  const [parent, setParent] = useState(create ? folder.path : parentPath(folder.path));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const setGroups = useSetThreadGroups();
  const labels = {
    create: gt`New subfolder`,
    move: gt`Move folder`,
    rename: gt`Rename folder`,
    ungroup: gt`Ungroup folder`,
  };
  const path = name.trim() ? folderPath(childPath(parent, name.trim())) : null;
  const existing = path ? paths.get(path) : undefined;
  const longestSuffix = members.reduce((max, t) =>
    Math.max(max, (t.group?.name.length ?? 0) - folder.path.length), 0);
  const issue = ungroup ? null
    : !path || (!create && path.length + longestSuffix > 80)
      ? name.trim() ? gt`Every full path must fit in 80 characters.` : ""
    : editIcon && icon === null ? ""
    : !create && path === folder.path ? (editIcon && icon !== folder.group?.icon ? null : "")
    : !create && inBranch(path, folder.path) ? gt`Choose a parent outside this folder.`
    : !create && paths.has(path) ? gt`This folder already exists.`
    : null;
  const submit = async () => {
    if (busy || issue !== null) return;
    if (create && path) {
      close();
      start(existing ?? { id: randomUUID(), name: path }, folder.members);
      return;
    }
    if (!ungroup && !path) return;
    if (members.length === 0 || members.some((t) =>
      !readEnvironmentThreadGroupsEnabled(t.environmentId) ||
      !readEnvironmentScope(t.environmentId, AuthOrchestrationOperateScope) ||
      !t.group || !inBranch(t.group.name, folder.path),
    )) {
      setError(gt`Check the connection, permissions and Thread groups setting on this machine.`);
      return;
    }
    const targets = editIcon && path === folder.path
      ? members.filter((thread) => thread.group?.id === folder.group?.id)
      : members;
    const changes = targets.map((thread) => ({
      thread,
      group: ungroup || !path || !thread.group ? null : {
        ...(editIcon && thread.group.id === folder.group?.id
          ? { id: thread.group.id, ...(icon ? { icon } : {}) }
          : thread.group),
        name: path + thread.group.name.slice(folder.path.length),
      },
    }));
    setBusy(true);
    setError("");
    try {
      // The host checks each row's previous group. Limit concurrent writes and stop
      // at the first conflict rather than overwriting a newer edit on another device.
      for (let i = 0; i < changes.length; i += 6) {
        const failed = await setGroups(changes.slice(i, i + 6));
        if (failed.length) {
          setError(gt`Some changes did not save. Reopen the folder to review the remaining chats.`);
          return;
        }
      }
      close();
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) close(); }}>
      <DialogPopup>
        <form onSubmit={(e) => { e.preventDefault(); void submit(); }}>
          <DialogHeader>
            <DialogTitle>{labels[action]}</DialogTitle>
            <DialogDescription>{folder.path}</DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="dc-folder-editor">
              {move ? (
                <label>
                  {gt`Move into`}
                  <select value={parent} onChange={(e) => setParent(e.target.value)}>
                    <option value="">{gt`Top level`}</option>
                    {[...paths.keys()].sort().filter((key) => !inBranch(key, folder.path)).map((key) => (
                      <option key={key} value={key}>{key}</option>
                    ))}
                  </select>
                </label>
              ) : ungroup ? null : editIcon ? (
                <Suspense fallback={<p>{gt`Loading…`}</p>}>
                  <GroupIconEditor
                    name={name}
                    onNameChange={setName}
                    fallbackName={folder.name}
                    icon={icon}
                    onIconChange={setIcon}
                    count={folder.direct.length}
                  />
                </Suspense>
              ) : (
                <Input
                  autoFocus
                  value={name}
                  aria-label={gt`Folder name`}
                  placeholder={gt`Folder name`}
                  maxLength={80}
                  onChange={(e) => setName(e.target.value)}
                />
              )}
              {!ungroup && path && <strong dir="auto">{path}</strong>}
              {create ? (
                <p>{existing ? gt`Start a chat in the existing folder.` :
                  gt`Send the first message to save the new folder.`}</p>
              ) : (
                <>
                  <p>{gt`Includes loaded, unarchived chats in this checkout and its subfolders.`}</p>
                  <strong>{gt`Chats affected`} · {members.length}</strong>
                  {ungroup && <p>{gt`All these chats will leave their folders. Their messages will stay intact.`}</p>}
                </>
              )}
              {(issue || error) && <p role="alert">{issue || error}</p>}
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={close}>{gt`Cancel`}</Button>
            <Button type="submit" disabled={busy || issue !== null || !!error}>
              {busy ? gt`Saving…` : create ? gt`Start chat` : labels[action]}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
