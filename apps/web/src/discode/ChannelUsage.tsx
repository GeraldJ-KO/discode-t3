import { useAtomValue } from "@effect/atom-react";
import type { AgentPreset } from "@t3tools/client-runtime/discode";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import { instanceHubs } from "@t3tools/shared/usageLimits";
import { useGT } from "gt-react";
import { ThreadDetailsUsage } from "../components/chat/ThreadDetailsUsage";
import { serverEnvironment } from "../state/server";

export function ChannelUsage({
  project,
  agents,
  participants,
}: {
  project: EnvironmentProject;
  agents: readonly AgentPreset[];
  participants: ReadonlyMap<string, { name: string; thread: EnvironmentThreadShell }>;
}) {
  const gt = useGT();
  const { environmentId } = project;
  const sources = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (config) => config?.usageLimitSources,
  );
  const providers = useAtomValue(serverEnvironment.providersValueAtom(environmentId));
  const groups = new Map<
    string,
    { names: string[]; selection: AgentPreset["modelSelection"]; cwd: string }
  >();
  // A hub can route different models on one instance to separate account pools.
  const add = (name: string, selection: AgentPreset["modelSelection"], cwd: string) => {
    const provider = providers?.find((entry) => entry.instanceId === selection.instanceId);
    const routed = provider && sources && instanceHubs(provider, sources).length > 0;
    const key = JSON.stringify([selection.instanceId, routed ? selection.model : null]);
    const group = groups.get(key);
    if (group) group.names.push("@" + name);
    else groups.set(key, { names: ["@" + name], selection, cwd });
  };
  for (const { name, thread } of participants.values()) {
    add(name, thread.modelSelection, thread.worktreePath ?? project.workspaceRoot);
  }
  for (const agent of agents) {
    if (!participants.has(agent.name.toLowerCase()))
      add(agent.name, agent.modelSelection, project.workspaceRoot);
  }
  return (
    <footer className="dc-limits">
      <strong className="dc-rail-label">{gt`Usage limits`}</strong>
      <div className="dc-scroll">
        {!groups.size && <p>{gt`No agents yet`}</p>}
        {[...groups].map(([key, { names, selection, cwd }]) => (
          <div className="dc-limit" key={key}>
            <strong>{names.join(" · ")}</strong>
            <ThreadDetailsUsage
              environmentId={environmentId}
              cwd={cwd}
              providerInstanceId={selection.instanceId}
              model={selection.model}
              sources={sources ?? []}
            />
            <small className="dc-limit-empty">{gt`Unavailable`}</small>
          </div>
        ))}
      </div>
    </footer>
  );
}
