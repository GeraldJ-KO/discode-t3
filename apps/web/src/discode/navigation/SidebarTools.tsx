import { reviewingProject } from "@t3tools/client-runtime/discode";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import { useWorkflowEnvironmentIds } from "../../components/workflows/useWorkflowEnvironmentIds";
import { useQuietThreadShells } from "../../state/entities";
import { usePullRequestHostList } from "../../state/pullRequests";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { ChevronDownIcon, SlidersHorizontalIcon, type LucideIcon } from "lucide-react";
import {
  Menu,
  MenuCheckboxItem,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "../../components/ui/menu";
import { useHiddenNavigationEntries } from "../../hooks/useHiddenNavigationEntries";
import { Tooltip, TooltipTrigger, TooltipPopup } from "../../components/ui/tooltip";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useReviewSchedule } from "../ReviewStatus";
import { WorkingIndicator } from "../WorkingIndicator";
import { openPulls } from "../reviewOverview";

type Tool = {
  id: string;
  label: string;
  icon: LucideIcon;
  onClick: () => void;
  disabled?: boolean;
  current?: boolean;
  checkout?: ScopedProjectRef | null;
};

function ReadyCount({ count }: { count: number }) {
  const gt = useGT();
  if (!count) return null;
  const label = gt`Ready to approve or merge · ${{ count }}`;
  return (
    <Tooltip>
      <TooltipTrigger render={<span data-ready-count="" />}>
        <span aria-hidden>{count}</span>
        <span className="sr-only">{label}</span>
      </TooltipTrigger>
      <TooltipPopup>{label}</TooltipPopup>
    </Tooltip>
  );
}

function PullRequestStatus({
  checkout,
  readyCount,
}: {
  checkout: ScopedProjectRef;
  readyCount: number;
}) {
  const gt = useGT();
  const { environmentId } = checkout;
  const list = usePullRequestHostList([openPulls(checkout)]);
  const enabled = useWorkflowEnvironmentIds().includes(environmentId);
  const live = useEnvironmentQuery(
    enabled ? serverEnvironment.workflowsLive({ environmentId, input: {} }) : null,
  );
  const active = reviewingProject(checkout, useQuietThreadShells(), live.data?.runs ?? []);
  useReviewSchedule(checkout, live.data);
  const count =
    list.data &&
    !list.error &&
    !list.data.errors.length &&
    list.data.providers.some((p) => p.configured)
      ? list.data.entries.length + (list.data.truncated ? "+" : "")
      : null;
  return (
    <span className="ms-auto inline-flex items-center gap-1.5">
      {active && (
        <span className="inline-flex items-center gap-1 text-xs" role="status">
          <WorkingIndicator />
          {gt`Reviewing`}
        </span>
      )}
      <ReadyCount count={readyCount} />
      {count !== null && (
        <span className="rounded-full bg-white/10 px-1.5 text-xs tabular-nums">
          <span className="sr-only">{gt`Open pull requests`}</span>
          {count}
        </span>
      )}
    </span>
  );
}

const HiddenTools = Schema.Array(Schema.String);
const noHiddenTools: typeof HiddenTools.Type = [];

export function SidebarTools({
  general,
  developer,
  readyCount,
}: {
  general: Tool[];
  developer: Tool[];
  readyCount: number;
}) {
  const gt = useGT();
  const [hidden, setHidden] = useLocalStorage("discode.hiddenTools.v1", noHiddenTools, HiddenTools);
  const [navigation, setNavigation] = useHiddenNavigationEntries();
  const [collapsed, setCollapsed] = useLocalStorage(
    "discode.developerToolsCollapsed",
    false,
    Schema.Boolean,
  );
  const visible = ({ id }: Tool) =>
    id === "pullRequests" || id === "issues" ? !navigation.includes(id) : !hidden.includes(id);
  const setVisible = (id: string, show: boolean) => {
    if (show && collapsed && developer.some((tool) => tool.id === id)) setCollapsed(false);
    if (id === "pullRequests" || id === "issues") {
      setNavigation((previous) =>
        show ? previous.filter((item) => item !== id) : [...previous, id],
      );
    } else {
      setHidden((previous) => (show ? previous.filter((item) => item !== id) : [...previous, id]));
    }
  };
  const tools = general.filter(visible);
  const developerTools = developer.filter(visible);
  const choices = (label: string, items: Tool[]) => (
    <MenuGroup>
      <MenuGroupLabel>{label}</MenuGroupLabel>
      {items.map((item) => (
        <MenuCheckboxItem
          key={item.id}
          checked={visible(item)}
          closeOnClick={false}
          indicatorPlacement="end"
          onCheckedChange={(checked) => setVisible(item.id, checked)}
        >
          <span className="flex items-center gap-2">
            <item.icon aria-hidden className="size-4 text-muted-foreground" />
            {item.label}
          </span>
        </MenuCheckboxItem>
      ))}
    </MenuGroup>
  );
  const buttons = (items: Tool[]) => (
    <div className="dc-tools">
      {items.map(({ id, label, icon: Icon, onClick, current, disabled, checkout }) => (
        <button
          key={id}
          type="button"
          className={id === "integrations" ? "dc-tool dc-integrations" : "dc-tool"}
          data-project-pulls={checkout || (id === "pullRequests" && readyCount) ? "" : undefined}
          aria-current={current}
          disabled={disabled}
          onClick={onClick}
        >
          <Icon aria-hidden />
          {label}
          {checkout && !disabled && (
            <PullRequestStatus checkout={checkout} readyCount={readyCount} />
          )}
          {!checkout && id === "pullRequests" && <ReadyCount count={readyCount} />}
        </button>
      ))}
    </div>
  );
  return (
    <>
      <div className="dc-section dc-tool-heading">
        <span className="flex-1">{gt`Tools`}</span>
        <Menu>
          <MenuTrigger
            className="dc-customize"
            aria-label={gt`Customize tools`}
            title={gt`Customize tools`}
          >
            <SlidersHorizontalIcon size={14} aria-hidden />
            {gt`Customize`}
          </MenuTrigger>
          <MenuPopup align="end">
            {choices(gt`Tools`, general)}
            <MenuSeparator />
            {choices(gt`Developer tools`, developer)}
            <MenuSeparator />
            <MenuItem
              disabled={
                !collapsed &&
                tools.length === general.length &&
                developerTools.length === developer.length
              }
              onClick={() => {
                setHidden([]);
                setNavigation((previous) =>
                  previous.filter((id) => id !== "pullRequests" && id !== "issues"),
                );
                setCollapsed(false);
              }}
            >
              {gt`Show all`}
            </MenuItem>
          </MenuPopup>
        </Menu>
      </div>
      {tools.length > 0 && buttons(tools)}
      {developerTools.length > 0 && (
        <>
          <div className="dc-section dc-tool-heading">
            <button
              type="button"
              aria-expanded={!collapsed}
              onClick={() => setCollapsed(!collapsed)}
            >
              <ChevronDownIcon aria-hidden />
              <span>{gt`Developer tools`}</span>
            </button>
          </div>
          {!collapsed && buttons(developerTools)}
        </>
      )}
    </>
  );
}
