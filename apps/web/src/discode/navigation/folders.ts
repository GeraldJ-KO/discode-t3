import { scopedProjectKey } from "@t3tools/client-runtime/environment";
import { threadGroupName } from "@t3tools/client-runtime/state/thread-groups";
import type { ThreadGroup } from "@t3tools/contracts/orchestrationV2";
import type { Channel } from "../channelActions";

export interface Folder {
  key: string;
  project: string;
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

function projectOf(thread: Channel, projects: ProjectKeys) {
  const key = scopedProjectKey(thread);
  return projects.get(key) ?? key;
}

export function buildFolders(threads: readonly Channel[], projects: ProjectKeys) {
  const roots = new Map<string, Folder>();
  const ungrouped: Channel[] = [];
  for (const thread of threads) {
    if (!thread.group) {
      ungrouped.push(thread);
      continue;
    }
    const project = projectOf(thread, projects);
    const parts = thread.group.name.split(separator);
    let children = roots;
    let path = "";
    for (const [depth, name] of parts.entries()) {
      path = childPath(path, name);
      const key = JSON.stringify([project, path]);
      let folder = children.get(key);
      if (!folder) {
        folder = {
          key, project, name, path, depth, group: null,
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

// Scope by logical project first, then include all copies of each actual group.
// A native group can span machines. An unrelated group with the same name cannot
// join the operation merely because All projects happens to be selected.
export function folderSnapshot(folder: Folder, projects: ProjectKeys, threads: readonly Channel[]) {
  const paths = new Map<string, ThreadGroup | null>();
  const groupIds = new Set<string>();
  for (const thread of threads) {
    const group = thread.group;
    if (thread.archivedAt || !group || projectOf(thread, projects) !== folder.project) continue;
    if (inBranch(group.name, folder.path)) groupIds.add(group.id);
    paths.set(group.name, group);
    for (let parent = parentPath(group.name); parent; parent = parentPath(parent)) {
      if (!paths.has(parent)) paths.set(parent, null);
    }
  }
  const members = threads.filter((t) => !t.archivedAt && t.group && groupIds.has(t.group.id));
  return { paths, members };
}
