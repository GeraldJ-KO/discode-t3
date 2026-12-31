import { executeAtomQuery, runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { AuthFilesystemReadScope } from "@t3tools/contracts/auth";
import { useEnvironmentScope } from "../state/session";
import { useEffect } from "react";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { randomUUID } from "../lib/utils";
import { projectEnvironment } from "../state/projects";

const marker = ".discode/directory-change-v1";
const storageKey = "discode.directoryChange.v1";

export function notifyDirectory(environmentId: EnvironmentId, cwd: string) {
  const contents = randomUUID();
  try {
    window.localStorage.setItem(storageKey, JSON.stringify({ environmentId, contents }));
  } catch {
    // Other clients still discover the remote marker.
  }
  // This is only an invalidation hint. Concurrent writers may safely replace it.
  void runAtomCommand(
    appAtomRegistry,
    projectEnvironment.writeFile,
    {
      environmentId,
      input: { cwd, relativePath: marker, contents },
    },
    { label: "Notify Discode sessions", reportFailure: false },
  );
}

export function DirectoryWatch({
  environmentId,
  cwd,
}: {
  environmentId: EnvironmentId;
  cwd: string;
}) {
  const readable = useEnvironmentScope(environmentId, AuthFilesystemReadScope);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- One lightweight change probe per connected scratch workspace.
  useEffect(() => {
    if (!readable) return;
    let stopped = false;
    let running = false;
    let timer: number | undefined;
    let scheduled: number | undefined;
    let last: string | undefined;
    let checked = 0;
    let failures = 0;
    const refresh = () => {
      if (scheduled !== undefined || stopped) return;
      scheduled = window.setTimeout(() => {
        scheduled = undefined;
        checked = Date.now();
        const query = (directoryPath: string) =>
          projectEnvironment.listEntries({ environmentId, input: { cwd, directoryPath } });
        const root = query("");
        const list = query(".discode");
        const entries = appAtomRegistry.get(list);
        appAtomRegistry.refresh(root);
        if (entries._tag === "Success" || last) appAtomRegistry.refresh(list);
        if (entries._tag === "Success") {
          for (const { path } of entries.value.entries) {
            if (/^\.discode\/(book-|rooms-).+\.json$/.test(path))
              appAtomRegistry.refresh(
                projectEnvironment.readFile({ environmentId, input: { cwd, relativePath: path } }),
              );
          }
        }
      }, 60);
    };
    const poll = async () => {
      if (running || stopped) return;
      running = true;
      window.clearTimeout(timer);
      try {
        const result = await executeAtomQuery(
          appAtomRegistry,
          projectEnvironment.readFile({
            environmentId,
            input: { cwd, relativePath: marker, allowMissing: true },
          }),
          { refresh: true, label: "Check Discode directory", reportFailure: false },
        );
        if (stopped) return;
        if (result._tag === "Success" && !result.value.truncated) {
          failures = 0;
          const value = result.value.contents;
          if (value !== last) refresh();
          last = value;
        } else failures++;
        // Recover a writer that closed between the book commit and its notification.
        if (Date.now() - checked > 90000) refresh();
      } finally {
        running = false;
        if (!stopped)
          timer = window.setTimeout(
            poll,
            document.hidden ? 15000 : Math.min(15000, 1500 * 2 ** failures),
          );
      }
    };
    const wake = () => {
      if (!document.hidden) void poll();
    };
    const tab = (event: StorageEvent) => {
      if (event.key !== storageKey || !event.newValue) return;
      try {
        if (JSON.parse(event.newValue)?.environmentId === environmentId) refresh();
      } catch {
        return;
      }
    };
    void poll();
    window.addEventListener("storage", tab);
    window.addEventListener("focus", wake);
    document.addEventListener("visibilitychange", wake);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      window.clearTimeout(scheduled);
      window.removeEventListener("storage", tab);
      window.removeEventListener("focus", wake);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [environmentId, cwd, readable]);
  return null;
}
