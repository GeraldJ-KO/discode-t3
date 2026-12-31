import { useAtomValue } from "@effect/atom-react";
import { preferredCheckout } from "@t3tools/client-runtime/discode";
import { scopedProjectKey } from "@t3tools/client-runtime/environment";
import { ScopedProjectRef } from "@t3tools/contracts/environment";
import * as Atom from "effect/reactivity/Atom";
import * as Schema from "effect/Schema";
import { useEffect, useMemo } from "react";
import { useWorkflowEnvironmentIds } from "../components/workflows/useWorkflowEnvironmentIds";
import { useLocalStorage, writeLocalStorageValue } from "../hooks/useLocalStorage";
import { useSidebarProjectGroups } from "../hooks/useSidebarProjectGroups";
import { useConnectedEnvironmentIds } from "../state/environments";
import { serverEnvironment } from "../state/server";
import { configFrom, projectSuffix, workflowFile } from "./workflowBundle";

export type Service = "github" | "wrike";
const Hosts = Schema.Record(Schema.String, ScopedProjectRef);
const hostsKey = "discode.automationHosts.v1";
const serviceKey = (key: string, service: Service) => JSON.stringify([key, service]);
export function recordHost(
  key: string,
  service: Service,
  ref: ScopedProjectRef,
  installed: boolean,
) {
  writeLocalStorageValue(
    hostsKey,
    (previous: typeof Hosts.Type) => {
      const id = serviceKey(key, service);
      const next = { ...previous };
      if (installed) next[id] = ref;
      else if (next[id] && scopedProjectKey(next[id]) === scopedProjectKey(ref)) delete next[id];
      return next;
    },
    {},
    Hosts,
  );
}

export function useProjectGroup(ref: ScopedProjectRef | null) {
  const groups = useSidebarProjectGroups();
  return ref
    ? groups.find((g) =>
        g.memberProjectRefs.some(
          (p) => p.environmentId === ref.environmentId && p.projectId === ref.projectId,
        ),
      )
    : undefined;
}

export function useAutomationHosts(key: string, members: readonly ScopedProjectRef[]) {
  const [saved] = useLocalStorage(hostsKey, {} as typeof Hosts.Type, Hosts);
  const enabled = useWorkflowEnvironmentIds();
  const online = useConnectedEnvironmentIds();
  const candidates = JSON.stringify(
    members.filter((p) => online.includes(p.environmentId) && enabled.includes(p.environmentId)),
  );
  const { installed, verified, pending } = useAtomValue(
    useMemo(
      () =>
        Atom.make((get) => {
          const result: Record<Service, ScopedProjectRef[]> = { github: [], wrike: [] };
          const verified = new Set<string>();
          let pending = false;
          for (const ref of JSON.parse(candidates) as ScopedProjectRef[]) {
            const state = get(
              serverEnvironment.workflowDefinition({ environmentId: ref.environmentId, input: {} }),
            );
            if (state._tag === "Initial" || state.waiting) pending = true;
            if (state._tag !== "Success" || state.waiting || state.value.problem) continue;
            verified.add(scopedProjectKey(ref));
            const file = state.value.files.find(
              (f) => f.name === workflowFile(projectSuffix(ref.projectId)),
            );
            const config = file && configFrom(file.source);
            if (config?.github.repository) result.github.push(ref);
            if (config?.wrike.enabled) result.wrike.push(ref);
          }
          return { installed: result, verified, pending };
        }),
      [candidates],
    ),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Remember installations through host disconnects, even after restarting Discode.
  useEffect(() => {
    for (const service of ["github", "wrike"] as const) {
      const refs = installed[service];
      const previous = saved[serviceKey(key, service)];
      if (pending) continue;
      if (
        previous &&
        verified.has(scopedProjectKey(previous)) &&
        !refs.some((ref) => scopedProjectKey(ref) === scopedProjectKey(previous))
      ) {
        recordHost(key, service, previous, false);
      } else if (refs.length === 1 && !previous) recordHost(key, service, refs[0]!, true);
    }
  }, [installed, key, saved, verified, pending]);
  const owner = (service: Service) => saved[serviceKey(key, service)] ?? installed[service][0];
  return { installed, pending, github: owner("github"), wrike: owner("wrike") };
}

const Defaults = Schema.Record(Schema.String, Schema.String);
export function useChatDefaults() {
  const [settings, set] = useLocalStorage(
    "discode.chatHosts.v1",
    {} as typeof Defaults.Type,
    Defaults,
  );
  return {
    settings,
    set: (key: string, value: string) => set((previous) => ({ ...previous, [key]: value })),
    choose: (
      key: string,
      refs: readonly ScopedProjectRef[],
      available: (p: ScopedProjectRef) => boolean,
    ) => preferredCheckout(refs, available, settings[key], settings[""]),
  };
}

export function useReviewTargets() {
  const [saved] = useLocalStorage(hostsKey, {} as typeof Hosts.Type, Hosts);
  const groups = useSidebarProjectGroups();
  const hosts = new Map<string, ScopedProjectRef>();
  for (const group of groups) {
    const host = saved[serviceKey(group.projectKey, "github")];
    if (host) for (const ref of group.memberProjectRefs) hosts.set(scopedProjectKey(ref), host);
  }
  return (ref: ScopedProjectRef) => hosts.get(scopedProjectKey(ref)) ?? ref;
}
