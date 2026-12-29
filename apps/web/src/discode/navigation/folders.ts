import { scopeProjectRef, scopedProjectKey } from "@t3tools/client-runtime/environment";
import { threadGroupName } from "@t3tools/client-runtime/state/thread-groups";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import type { ThreadGroup } from "@t3tools/contracts/orchestrationV2";
import type { Channel } from "../channelActions";

export interface Folder {
  key: string;
  ref: ScopedProjectRef;
  ownsChildren: boolean;
  name: string;
  path: string;
  depth: number;
  group: ThreadGroup | null;
  children: Map<string, Folder>;
  direct: Channel[];
  members: Channel[];
}

export type ProjectKeys = ReadonlyMap<string, string>;

// Only the spaced separator has structural meaning in stored names. This keeps
// existing native groups like "CI/CD" and repository paths intact.
const separator = " / ";

export function folderPath(text: string) {
  const parts = text.split(separator).map((part) => part.trim());
  if (parts.some((part) => !part)) return null;
  const path = parts.join(separator);
  return threadGroupName(path) === path ? path : null;
}

export function childPath(parent: string, name: string) {
  return parent ? parent + separator + name : name;
}

export function parentPath(path: string) {
  return path.split(separator).slice(0, -1).join(separator);
}

export function inBranch(path: string, root: string) {
  return path === root || path.startsWith(root + separator);
}

export function buildFolders(threads: readonly Channel[]) {
  const roots = new Map<string, Folder>();
  const ungrouped: Channel[] = [];
  for (const thread of threads) {
    if (!thread.group) {
      ungrouped.push(thread);
      continue;
    }
    const project = scopedProjectKey(thread);
    const parts = thread.group.name.split(separator);
    let children = roots;
    let path = "";
    for (const [depth, name] of parts.entries()) {
      path = childPath(path, name);
      // Native groups may share a display name. A second ID gets a sibling
      // row of its own. Path-only descendants belong to the first row.
      const primary = JSON.stringify([project, path]);
      const occupied = children.get(primary)?.group;
      const ownsChildren = depth !== parts.length - 1 || !occupied || occupied.id === thread.group.id;
      const key = ownsChildren ? primary : JSON.stringify([project, path, thread.group.id]);
      let folder = children.get(key);
      if (!folder) {
        folder = {
          key, ref: scopeProjectRef(thread.environmentId, thread.projectId), ownsChildren,
          name, path, depth, group: null,
          children: new Map(), direct: [], members: [],
        };
        children.set(key, folder);
      }
      folder.members.push(thread);
      if (depth === parts.length - 1) {
        folder.group ??= thread.group;
        folder.direct.push(thread);
      }
      children = folder.children;
    }
  }
  return { roots, ungrouped };
}

export function flattenFolders(
  roots: ReadonlyMap<string, Folder>,
  collapsed: ReadonlySet<string>,
  active: string | null,
  keyOf: (channel: Channel) => string,
) {
  const result: { folder: Folder; shown: readonly Channel[] }[] = [];
  const visit = (folder: Folder) => {
    const closed = collapsed.has(folder.key);
    const shown = closed ? folder.members.filter((t) => keyOf(t) === active) : folder.direct;
    result.push({ folder, shown });
    if (!closed) folder.children.forEach(visit);
  };
  roots.forEach(visit);
  return result;
}

// Folder commands always target one physical checkout. The upstream group
// editor can span projects, even when two projects live on different hosts.
export function folderSnapshot(folder: Folder, threads: readonly Channel[]) {
  const paths = new Map<string, ThreadGroup | null>();
  const members: Channel[] = [];
  const project = scopedProjectKey(folder.ref);
  for (const thread of threads) {
    const group = thread.group;
    if (thread.archivedAt || !group || scopedProjectKey(thread) !== project) continue;
    if (group.name === folder.path
      ? group.id === folder.group?.id
      : folder.ownsChildren && inBranch(group.name, folder.path)) {
      members.push(thread);
    }
    if (!paths.get(group.name)) paths.set(group.name, group);
    for (let parent = parentPath(group.name); parent; parent = parentPath(parent)) {
      if (!paths.has(parent)) paths.set(parent, null);
    }
  }
  return { paths, members };
}
