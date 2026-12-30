import { AgentPreset, aliasPattern, mergeAgentPresets } from "@t3tools/client-runtime/discode";
import { useState } from "react";
import { ScopedThreadRef } from "@t3tools/contracts/environment";
import * as Schema from "effect/Schema";
import { readLocalStorageValue, useLocalStorage } from "../hooks/useLocalStorage";
import { useQuietThreadShells } from "../state/entities";

export { aliasPattern };
const Legacy = Schema.Array(
  Schema.Struct({
    name: Schema.String.check(Schema.isPattern(aliasPattern)),
    ref: ScopedThreadRef,
  }),
);
const Presets = Schema.Array(AgentPreset);

const GlobalPresets = Schema.NullOr(Presets);

function readEnvironmentPresets() {
  let keys: string[];
  try {
    keys = Object.keys(window.localStorage).filter((key) => key.startsWith("discode.agents.v2."));
  } catch {
    return [];
  }
  return keys.sort().flatMap((key) => readLocalStorageValue(key, [], Presets));
}

export function useAgents() {
  const [saved, save] = useLocalStorage("discode.agents.v3", null, GlobalPresets);
  const [imported] = useState(() => (saved === null ? readEnvironmentPresets() : []));
  const [legacy, update] = useLocalStorage(
    "discode.named-threads.v1",
    [] as typeof Legacy.Type,
    Legacy,
  );
  const threads = useQuietThreadShells();
  const converted = legacy.flatMap(({ ref, name }) => {
    const thread = threads.find(
      (t) => t.environmentId === ref.environmentId && t.id === ref.threadId,
    );
    return thread ? [{ name, ref, modelSelection: thread.modelSelection }] : [];
  });
  const agents = mergeAgentPresets([
    ...(saved ?? imported),
    ...converted.map(({ name, modelSelection }) => ({ name, modelSelection })),
  ]);
  return [
    agents,
    (next: readonly AgentPreset[]) => {
      save(next);
      if (converted.length)
        update((before) =>
          before.filter(
            (a) =>
              !converted.some(
                (c) =>
                  c.name === a.name &&
                  c.ref.environmentId === a.ref.environmentId &&
                  c.ref.threadId === a.ref.threadId,
              ),
          ),
        );
    },
  ] as const;
}
