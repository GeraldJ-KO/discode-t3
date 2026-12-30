import { agentConfigLabel, aliasPattern, type AgentPreset } from "@t3tools/client-runtime/discode";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { createModelSelection } from "@t3tools/shared/model";
import { useGT } from "gt-react";
import { useState } from "react";
import { ProviderModelPicker } from "../components/chat/ProviderModelPicker";
import { TraitsPicker } from "../components/chat/TraitsPicker";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { useEnvironmentSettings } from "../hooks/useSettings";
import { getCustomModelOptionsByInstance } from "../modelSelection";
import {
  NO_PROVIDER_MODEL_SELECTION,
  providerInstanceEntriesFor,
  resolveDefaultProviderModelSelection,
} from "../providerInstances";
import {
  useConnectedEnvironmentIds,
  useEnvironmentProvidersIgnoringCheckedAt,
  useEnvironments,
} from "../state/environments";
import { useAgents } from "./agentAddress";

export default function AgentPanel({ host }: { host: EnvironmentId | undefined }) {
  const gt = useGT();
  const connected = useConnectedEnvironmentIds();
  const { environments } = useEnvironments();
  const [choice, choose] = useState(host);
  const id = choice && connected.includes(choice) ? choice : connected[0];
  return (
    <div className="grid gap-4 text-sm">
      {connected.length > 1 && (
        <label className="flex items-center gap-2">
          {gt`Models from`}
          <select
            value={id}
            onChange={(e) => choose(connected.find((candidate) => candidate === e.target.value))}
          >
            {environments
              .filter((env) => connected.includes(env.environmentId))
              .map((env) => (
                <option key={env.environmentId} value={env.environmentId}>
                  {env.label}
                </option>
              ))}
          </select>
        </label>
      )}
      {id && connected.includes(id) ? (
        <Presets key={id} id={id} />
      ) : (
        gt`Reconnect to manage agents.`
      )}
    </div>
  );
}

function Presets({ id }: { id: EnvironmentId }) {
  const gt = useGT();
  const [agents, save] = useAgents();
  const settings = useEnvironmentSettings(id);
  const providers = useEnvironmentProvidersIgnoringCheckedAt().get(id) ?? [];
  const entries = providerInstanceEntriesFor(providers, settings, null);
  const [editing, edit] = useState<AgentPreset>();
  const [name, setName] = useState("");
  const [model, setModel] = useState<ModelSelection>();
  const selection =
    model ??
    resolveDefaultProviderModelSelection(providers, settings.defaultModelSelection) ??
    NO_PROVIDER_MODEL_SELECTION;
  const { instanceId, model: modelId } = selection;
  const entry = entries.find((e) => e.instanceId === instanceId);
  const invalid =
    !aliasPattern.test(name) ||
    agents.some((a) => a.name !== editing?.name && a.name.toLowerCase() === name.toLowerCase());
  const reset = (agent?: AgentPreset) => {
    edit(agent);
    setName(agent?.name ?? "");
    setModel(agent?.modelSelection);
  };
  return (
    <>
      <p className="text-muted-foreground">{gt`Use @name across all projects and environments on this device. The selected environment must support the model.`}</p>
      <form
        className="grid gap-3 rounded-xl border p-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (invalid || !entry?.enabled || !modelId) return;
          const preset = { name, modelSelection: selection };
          save(
            editing
              ? agents.map((a) => (a.name === editing.name ? preset : a))
              : [...agents, preset],
          );
          reset();
        }}
      >
        <label className="grid gap-1.5">
          {gt`Nickname`}
          <Input
            value={name}
            placeholder="@claude"
            maxLength={32}
            autoComplete="off"
            onChange={(event) => setName(event.target.value.trim().replace(/^@/, ""))}
          />
        </label>
        {invalid && name && (
          <small role="alert">{gt`Choose a unique name starting with a letter. Use letters, numbers, underscores or hyphens.`}</small>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <ProviderModelPicker
            environmentId={id}
            activeInstanceId={instanceId}
            model={modelId}
            lockedProvider={null}
            instanceEntries={entries}
            settingLabel={gt`Model`}
            modelOptionsByInstance={getCustomModelOptionsByInstance(
              settings,
              providers,
              instanceId,
              modelId,
            )}
            onInstanceModelChange={(instance, next) =>
              setModel(createModelSelection(instance, next))
            }
          />
          {entry && (
            <TraitsPicker
              provider={entry.driverKind}
              instanceId={instanceId}
              models={entry.models}
              model={modelId}
              modelOptions={selection.options}
              allowPromptInjectedEffort={false}
              onModelOptionsChange={(options) =>
                setModel(createModelSelection(instanceId, modelId, options))
              }
            />
          )}
        </div>
        <div className="flex gap-2">
          <Button type="submit" disabled={invalid || !entry?.enabled || !modelId}>
            {editing ? gt`Save changes` : gt`Create agent`}
          </Button>
          {editing && (
            <Button type="button" variant="outline" onClick={() => reset()}>{gt`Cancel`}</Button>
          )}
        </div>
      </form>
      {agents.map((agent) => (
        <div key={agent.name} className="flex items-center gap-3">
          <button className="min-w-0 flex-1 text-left" onClick={() => reset(agent)}>
            <strong>@{agent.name}</strong>
            <span className="block truncate text-xs text-muted-foreground">
              {agentConfigLabel(agent)}
            </span>
          </button>
          <Button variant="outline" onClick={() => reset(agent)}>{gt`Edit`}</Button>
          <Button
            variant="ghost"
            onClick={() => {
              save(agents.filter((a) => a !== agent));
              if (editing?.name === agent.name) reset();
            }}
          >{gt`Remove`}</Button>
        </div>
      ))}
    </>
  );
}
