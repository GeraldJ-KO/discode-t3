import { scopeProjectRef, scopedProjectKey } from "@t3tools/client-runtime/environment";
import {
  getAddProjectInitialQuery,
  getCloneDestinationPath,
  getCloneDirectoryPath,
  projectSubdirectory,
} from "@t3tools/client-runtime/operations/projects";
import { withoutRemoteUrlCredentials } from "@t3tools/shared/cloneUrl";
import { AuthSourceControlWriteScope } from "@t3tools/contracts/auth";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { useEffect, useReducer, useRef } from "react";
import {
  Dialog,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import { toastManager } from "../components/ui/toast";
import { useLocalStorage } from "../hooks/useLocalStorage";
import { addProjectToMachine } from "../lib/addProjectToMachine";
import { newProjectId } from "../lib/utils";
import type { SidebarProjectSnapshot } from "../sidebarProjectGrouping";
import { useConnectedEnvironmentIds, useEnvironments } from "../state/environments";
import { useEnvironmentsWithScope } from "../state/session";
import { useDirectoryGroups } from "./directoryGroups";
import { useChatDefaults } from "./projectHosts";

const Policies = Schema.Record(Schema.String, Schema.Literals(["automatic", "manual", "demand"]));
export function useSyncPolicies() {
  return useLocalStorage("discode.projectSync.v1", {} as typeof Policies.Type, Policies);
}

export function MachinePreferences({
  group,
  close,
}: {
  group: SidebarProjectSnapshot;
  close: () => void;
}) {
  const gt = useGT();
  const { environments } = useEnvironments();
  const defaults = useChatDefaults();
  const [policies, set] = useSyncPolicies();
  const [realms, setRealms] = useDirectoryGroups();
  const online = useConnectedEnvironmentIds();
  return (
    <Dialog
      open
      onOpenChange={(value) => {
        if (!value) close();
      }}
    >
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>{gt`Chat defaults and project sync`}</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="dc-panel">
            <label>
              {gt`Default for new chats`}
              <select
                value={defaults.settings[""] ?? ""}
                onChange={(e) => defaults.set("", e.target.value)}
              >
                <option value="">{gt`First available machine`}</option>
                {environments.map((h) => (
                  <option key={h.environmentId} value={h.environmentId}>
                    {h.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {group.displayName}
              <select
                value={defaults.settings[group.projectKey] ?? ""}
                onChange={(e) => defaults.set(group.projectKey, e.target.value)}
              >
                <option value="">{gt`Use default`}</option>
                {group.memberProjects
                  .filter((m) => !m.archivedAt)
                  .map((m) => {
                    const key = scopedProjectKey(scopeProjectRef(m.environmentId, m.id));
                    return (
                      <option value={key} key={key}>
                        {m.environmentLabel ?? m.environmentId} · {m.workspaceRoot}
                      </option>
                    );
                  })}
              </select>
            </label>
            <strong>{gt`Channel sync`}</strong>
            <small>{gt`Sessions on the same machine sync automatically. Choose a group to copy channel names, order and chat IDs between trusted machines with matching projects. Set this on each client. Leaving a group stops future copies.`}</small>
            {environments.map((h) => (
              <label key={"sync-" + h.environmentId}>
                {h.label}
                <select
                  value={realms[h.environmentId] ?? "local"}
                  onChange={(e) => {
                    const value = e.target.value;
                    if (value === "personal" || value === "work" || value === "local")
                      setRealms((current) => ({ ...current, [h.environmentId]: value }));
                  }}
                >
                  <option value="local">{gt`This machine only`}</option>
                  <option value="personal">{gt`Personal`}</option>
                  <option value="work">{gt`Work`}</option>
                </select>
              </label>
            ))}
            <strong>{gt`Project sync`}</strong>
            <small>{gt`Applies to all projects on this client. Automatic clones missing repositories without local files or credentials. On demand asks before cloning from New chat.`}</small>
            {environments.map((h) => (
              <label key={h.environmentId}>
                {h.label}
                {!online.includes(h.environmentId) && " · " + gt`Offline`}
                <select
                  value={policies[h.environmentId] ?? "demand"}
                  onChange={(event) => {
                    const policy = event.target.value;
                    if (policy === "manual" || policy === "demand" || policy === "automatic")
                      set((current) => ({ ...current, [h.environmentId]: policy }));
                  }}
                >
                  <option value="demand">{gt`On demand`}</option>
                  <option value="automatic">{gt`Automatic`}</option>
                  <option value="manual">{gt`Manual`}</option>
                </select>
              </label>
            ))}
          </div>
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}

export function ProjectSync({
  groups,
  policies,
}: {
  groups: readonly SidebarProjectSnapshot[];
  policies: typeof Policies.Type;
}) {
  const gt = useGT();
  const { environments } = useEnvironments();
  const connected = useConnectedEnvironmentIds();
  const allowed = useEnvironmentsWithScope(environments, AuthSourceControlWriteScope);
  const attempted = useRef(new Set<string>());
  const busy = useRef(new Set<string>());
  const [revision, next] = useReducer((n: number) => n + 1, 0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Provision missing checkouts on explicitly opted-in machines when they connect.
  useEffect(() => {
    for (const target of environments) {
      const id = target.environmentId;
      const settings = target.serverConfig?.settings;
      if (
        busy.current.has(id) ||
        policies[id] !== "automatic" ||
        !connected.includes(id) ||
        !allowed.has(id) ||
        !settings
      )
        continue;
      for (const group of groups) {
        if (
          group.isScratch ||
          group.archived ||
          group.memberProjects.some((m) => m.environmentId === id)
        )
          continue;
        const source = group.memberProjects.find(
          (m) => !m.archivedAt && m.repositoryIdentity?.locator.remoteUrl,
        );
        const identity = source?.repositoryIdentity;
        if (!source || !identity) continue;
        const remoteUrl = withoutRemoteUrlCredentials(
          identity.origin?.remoteUrl ?? identity.locator.remoteUrl,
        );
        if (!/^(https:\/\/|ssh:\/\/|git@)/i.test(remoteUrl)) continue;
        const destinationPath = getCloneDestinationPath(
          getAddProjectInitialQuery(settings.addProjectBaseDirectory),
          getCloneDirectoryPath(remoteUrl, settings.ghqCloneLayout === true),
        );
        const key = JSON.stringify([id, remoteUrl, destinationPath]);
        if (attempted.current.has(key)) continue;
        attempted.current.add(key);
        busy.current.add(id);
        void addProjectToMachine(
          {
            source: { environmentId: source.environmentId, cwd: source.workspaceRoot },
            target: { environmentId: id, label: target.label },
            projectId: newProjectId(),
            title: source.title,
            remoteUrl,
            destinationPath,
            subdirectory: projectSubdirectory(identity.rootPath, source.workspaceRoot),
            files: [],
            base64: false,
          },
          { waitUntilReady: true },
        )
          .catch(() =>
            toastManager.add({
              type: "error",
              title: gt`Could not start the clone.`,
              description: group.displayName + " · " + target.label,
            }),
          )
          .finally(() => {
            busy.current.delete(id);
            next();
          });
        break;
      }
    }
  }, [groups, policies, environments, connected, allowed, gt, revision]);
  return null;
}
