import { scopedProjectKey } from "@t3tools/client-runtime/environment";
import { projectChatActivity, projectChatNotices } from "@t3tools/client-runtime/discode";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react";
import { LayoutGridIcon, PinIcon, PlusIcon } from "lucide-react";
import type { MouseEvent } from "react";

import { ProjectFavicon } from "../../components/ProjectFavicon";
import { resolveThreadLastVisitedAt, useSnoozeWakeClock } from "../../components/Sidebar.logic";
import { openContextMenuFromKeyboard } from "../../contextMenuSource";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import { useUiStateStore } from "../../uiStateStore";
import { channelKey, type Channel } from "../channelActions";
import { useDelegatedUnderParent } from "../../state/entities";
import { useChannelIndex } from "../roomState";
import { WorkingIndicator } from "../WorkingIndicator";
import { useSidebarOrder } from "./useSidebarOrder";

export function ProjectRail(props: {
  readyReviews: ReadonlyMap<string, readonly string[]>;
  groups: readonly SidebarProjectSnapshot[];
  selected: SidebarProjectSnapshot | null;
  select: (group: SidebarProjectSnapshot | null) => void;
  menu: (event: MouseEvent, group: SidebarProjectSnapshot) => void;
  add: () => void;
  threads: readonly Channel[];
  online: readonly EnvironmentId[];
}) {
  const { groups, selected, select, menu, add, online, threads } = props;
  const gt = useGT();
  const visits = useUiStateStore((s) => s.threadLastVisitedAtById);
  const activity = projectChatActivity(
    threads,
    useDelegatedUnderParent(),
    new Date(useSnoozeWakeClock(threads)).toISOString(),
    (thread) => resolveThreadLastVisitedAt(thread.lastVisitedAt, visits[channelKey(thread)]),
  );
  const books = useChannelIndex(
    [...activity].flatMap(([key, stats]) =>
      stats.requests.length || stats.unread.length ? [key] : [],
    ),
  );

  const { ordered, drag } = useSidebarOrder(
    "discode.servers.v1",
    groups.toSorted(
      (a, b) =>
        Number(b.pinned) - Number(a.pinned) ||
        a.displayName.localeCompare(b.displayName) ||
        a.projectKey.localeCompare(b.projectKey),
    ),
    (group) => group.projectKey,
  );
  return (
    <div className="dc-rail" role="group" aria-label={gt`Projects`}>
      <button
        type="button"
        aria-pressed={!selected}
        title={gt`All projects`}
        aria-label={gt`All projects`}
        onClick={() => select(null)}
      >
        <LayoutGridIcon size={20} />
      </button>
      <hr />
      {ordered.map((group) => {
        let running = 0;
        const unread: string[] = [];
        const requests: string[] = [];
        const ready = new Set<string>();
        for (const member of group.memberProjects) {
          if (member.archivedAt) continue;
          const key = scopedProjectKey({
            environmentId: member.environmentId,
            projectId: member.id,
          });
          for (const url of props.readyReviews.get(key) ?? []) ready.add(url);
          const stats = activity.get(key);
          if (!stats) continue;
          if (!online.includes(member.environmentId)) continue;
          running += stats.running;
          if (!stats.unread.length && !stats.requests.length) continue;
          const notices = projectChatNotices(stats, books.get(key) ?? []);
          const describe = (title: string) =>
            [member.environmentLabel ?? member.environmentId, title || gt`New chat`].join(" · ");
          unread.push(...notices.unread.map(describe));
          requests.push(...notices.requests.map(describe));
        }
        const count = unread.length;
        const needsAttention = requests.length > 0;
        const offline = group.memberProjectRefs.every((ref) => !online.includes(ref.environmentId));
        const working = !offline && running > 0;
        const tooltip = [
          group.displayName,
          offline && gt`Offline`,
          ready.size && gt`Ready to approve or merge · ${{ count: ready.size }}`,
          running && gt`Running · ${{ count: running }}`,
          count && gt`Unread · ${{ count }}`,
          ...unread.slice(0, 5),
          needsAttention && gt`Needs attention · ${{ count: requests.length }}`,
          ...requests.slice(0, 5),
          ...group.memberProjects.map(
            (p) => `${p.environmentLabel ?? p.environmentId} · ${p.workspaceRoot}`,
          ),
        ]
          .filter(Boolean)
          .join("\n");
        return (
          <button
            key={group.projectKey}
            {...drag(group.projectKey)}
            type="button"
            title={tooltip}
            aria-label={tooltip}
            aria-pressed={group.projectKey === selected?.projectKey}
            data-offline={offline}
            data-activity={count > 0 || needsAttention || !!running}
            onClick={() => select(group)}
            onKeyDown={openContextMenuFromKeyboard}
            onContextMenu={(event) => menu(event, group)}
          >
            <ProjectFavicon
              project={group}
              fallbackProjects={group.memberProjects.filter(
                (member) => member.environmentId !== group.environmentId || member.id !== group.id,
              )}
              monogramTitle={group.displayName}
              className="size-6"
              defer
            />
            {group.pinned && !(working && needsAttention && count > 0) && (
              <PinIcon className="dc-pin" />
            )}
            {ready.size > 0 && (
              <span data-ready-count="" aria-hidden="true">
                {ready.size > 99 ? "99+" : ready.size}
              </span>
            )}
            {needsAttention && (
              <span className="dc-attention" aria-hidden="true">
                !
              </span>
            )}
            {count > 0 ? (
              <span className="dc-activity-count" aria-hidden="true">
                {count > 99 ? "99+" : count}
              </span>
            ) : !needsAttention && offline ? (
              <i className="dc-project-state" />
            ) : null}
            {working && <WorkingIndicator />}
          </button>
        );
      })}
      <button
        type="button"
        className="dc-add"
        title={gt`Add project`}
        aria-label={gt`Add project`}
        onClick={add}
      >
        <PlusIcon size={22} />
      </button>
    </div>
  );
}
