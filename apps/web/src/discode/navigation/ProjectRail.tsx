import { scopedProjectKey } from "@t3tools/client-runtime/environment";
import { hasUnseenCompletion, resolveThreadListStatus } from "@t3tools/client-runtime/state/thread-status";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react";
import { LayoutGridIcon, PinIcon, PlusIcon } from "lucide-react";
import { Fragment, type MouseEvent } from "react";

import { ProjectFavicon } from "../../components/ProjectFavicon";
import { resolveThreadLastVisitedAt } from "../../components/Sidebar.logic";
import { openContextMenuFromKeyboard } from "../../contextMenuSource";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import { useUiStateStore } from "../../uiStateStore";
import { channelKey, type Channel } from "../channelActions";
import type { ProjectKeys } from "./folders";

type Activity = { unread: number; running: number; requests: number };

function projectActivity(
  threads: readonly Channel[],
  projects: ProjectKeys,
  localVisits: Readonly<Record<string, string | undefined>>,
) {
  const activity = new Map<string, Activity>();
  for (const thread of threads) {
    if (thread.archivedAt || thread.lineage.relationshipToParent === "subagent") continue;
    const key = projects.get(scopedProjectKey(thread));
    if (!key) continue;
    const stats = activity.get(key) ?? { unread: 0, running: 0, requests: 0 };
    const status = resolveThreadListStatus(thread);
    if (status === "approval" || status === "input" || status === "action" || status === "request") {
      stats.requests++;
    } else if (status === "working" || status === "preparing") {
      stats.running++;
    } else if (thread.settledOverride !== "settled" && hasUnseenCompletion({
      source: thread.source,
      latestRun: thread.latestRun,
      lastVisitedAt: resolveThreadLastVisitedAt(thread.lastVisitedAt, localVisits[channelKey(thread)]),
    })) {
      stats.unread++;
    }
    activity.set(key, stats);
  }
  return activity;
}

export function ProjectRail(props: {
  groups: readonly SidebarProjectSnapshot[];
  selected: SidebarProjectSnapshot | null;
  select: (group: SidebarProjectSnapshot | null) => void;
  menu: (event: MouseEvent, group: SidebarProjectSnapshot) => void;
  add: () => void;
  threads: readonly Channel[];
  projects: ProjectKeys;
  online: readonly EnvironmentId[];
}) {
  const { groups, selected, select, menu, add, online, threads, projects } = props;
  const gt = useGT();
  const visits = useUiStateStore((s) => s.threadLastVisitedAtById);
  const activity = projectActivity(threads, projects, visits);
  return (
    <div className="dc-rail" role="group" aria-label={gt`Projects`}>
      <button type="button" aria-pressed={!selected} title={gt`All projects`} aria-label={gt`All projects`} onClick={() => select(null)}>
        <LayoutGridIcon size={20} />
      </button>
      <hr />
      {groups.map((group, index) => {
        const stats = activity.get(group.projectKey);
        const count = stats ? stats.requests + stats.unread : 0;
        const offline = group.memberProjectRefs.every((ref) => !online.includes(ref.environmentId));
        const tooltip = [
          group.displayName,
          offline && gt`Offline`,
          stats?.running && gt`Running · ${{ count: stats.running }}`,
          stats?.unread && gt`Unread · ${{ count: stats.unread }}`,
          stats?.requests && gt`Needs attention · ${{ count: stats.requests }}`,
          ...group.memberProjects.map((p) => `${p.environmentLabel ?? p.environmentId} · ${p.workspaceRoot}`),
        ].filter(Boolean).join("\n");
        return (
          <Fragment key={group.projectKey}>
            {!group.pinned && groups[index - 1]?.pinned && <hr />}
            <button
              type="button"
              title={tooltip}
              aria-label={tooltip}
              aria-pressed={group.projectKey === selected?.projectKey}
              data-offline={offline}
              data-activity={count > 0 || !!stats?.running}
              onClick={() => select(group)}
              onKeyDown={openContextMenuFromKeyboard}
              onContextMenu={(event) => menu(event, group)}
            >
              <ProjectFavicon
                project={group}
                fallbackProjects={group.memberProjects.filter((member) =>
                  member.environmentId !== group.environmentId || member.id !== group.id)}
                monogramTitle={group.displayName}
                className="size-6"
                defer
              />
              {group.pinned && <PinIcon className="dc-pin" />}
              {count > 0 ? (
                <span className="dc-activity-count" data-request={!!stats?.requests}>
                  {count > 99 ? "99+" : count}
                </span>
              ) : offline || stats?.running ? <i className="dc-project-state" /> : null}
            </button>
          </Fragment>
        );
      })}
      <button type="button" className="dc-add" title={gt`Add project`} aria-label={gt`Add project`} onClick={add}>
        <PlusIcon size={22} />
      </button>
    </div>
  );
}
