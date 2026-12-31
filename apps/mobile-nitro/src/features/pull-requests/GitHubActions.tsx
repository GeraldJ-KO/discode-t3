import { useState, useSyncExternalStore, type ReactNode } from "react";
import {
  actionLabels,
  actionsHost,
  actionsProjectKey,
  createActionsPanel,
  githubRepository,
  runCommand,
  runStatus,
  validInputs,
} from "@t3tools/client-runtime/github-actions";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { terminalEnvironment } from "../../state/terminal.ts";
import { Text, View, TextInput } from "nitro-ui-renderer";
import { msg } from "gt-i18n";
import { useMessages } from "../../i18n/messages.ts";
import { Button } from "../../ui/Button.tsx";
import { useTheme } from "../../ui/theme.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { readEnvironmentScope } from "../../state/server.ts";
const host = actionsHost(appAtomRegistry, terminalEnvironment, readEnvironmentScope);
function Stack({ children }: { children: ReactNode }) {
  return <View layout={{ gap: 8, padding: 8 }}>{children}</View>;
}
function Line({ children }: { children: string }) {
  const theme = useTheme();
  return (
    <Text fontSize={14} color={theme.foreground}>
      {children}
    </Text>
  );
}
function Runs({ project }: { project: EnvironmentProject }) {
  const m = useMessages();
  const [panel] = useState(() => createActionsPanel(host, project));
  const view = useSyncExternalStore(panel.subscribe, panel.snapshot);
  const [pick, setPick] = useState(false);
  const [limit, setLimit] = useState(6);
  const { selection, data, busy } = view;
  return (
    <Stack>
      <Line>{panel.repository + " · main"}</Line>
      {view.error && <Line>{m(view.error)}</Line>}
      {view.notice && <Line>{m(view.notice)}</Line>}
      {selection ? (
        <>
          <Line>
            {selection.action === "dispatch"
              ? selection.workflow.name
              : selection.run.name +
                " #" +
                selection.run.number +
                " · " +
                selection.run.sha.slice(0, 7) +
                " · " +
                selection.run.title}
          </Line>
          <Line>
            {selection.action === "dispatch"
              ? selection.fields === null
                ? m(msg("This workflow does not support manual runs on main."))
                : m(msg("Run this workflow on the latest commit on main?"))
              : selection.action === "cancel"
                ? m(msg("Cancel this run? Other runs will continue."))
                : m(msg("Re-run this workflow on the original commit?"))}
          </Line>
          {selection.action === "dispatch" &&
            selection.fields?.map((field) => (
              <Stack key={field.name}>
                <Line>{field.label + (field.required ? " *" : "")}</Line>
                {field.options.length ? (
                  field.options.map((option) => (
                    <Button
                      key={option}
                      label={option}
                      tone={view.values[field.name] === option ? "primary" : "secondary"}
                      onPress={() => panel.edit(field.name, option)}
                    />
                  ))
                ) : (
                  <TextInput
                    layout={{ minHeight: 44 }}
                    defaultValue={view.values[field.name] ?? ""}
                    onTextChanged={(event) => panel.edit(field.name, event.text)}
                  />
                )}
              </Stack>
            ))}
          <Button
            label={m(actionLabels[selection.action])}
            disabled={!validInputs(view)}
            tone={selection.action === "cancel" ? "danger" : "primary"}
            onPress={() => void panel.confirm()}
          />
          <Button label={m(msg("Back"))} disabled={!!busy} onPress={panel.back} />
        </>
      ) : pick ? (
        <>
          <Button label={m(msg("Back"))} disabled={!!busy} onPress={() => setPick(false)} />
          {data?.workflows.map((workflow) => (
            <Button
              key={workflow.id}
              label={workflow.name + " · " + workflow.path.split("/").pop()}
              disabled={!!busy}
              onPress={() => {
                setPick(false);
                void panel.selectWorkflow(workflow);
              }}
            />
          ))}
        </>
      ) : (
        <>
          <Button
            label={busy ? m(msg("Loading…")) : m(msg("Refresh"))}
            disabled={!!busy}
            onPress={() => void panel.refresh()}
          />
          <Button
            label={m(actionLabels.dispatch)}
            tone="primary"
            disabled={!!busy || !data?.workflows.length}
            onPress={() => setPick(true)}
          />
          {data && !data.runs.length && <Line>{m(msg("No workflow runs on main yet."))}</Line>}
          {data?.runs.slice(0, limit).map((run) => (
            <Stack key={run.id}>
              <Line>{run.name + " #" + run.number + " · " + m(runStatus(run))}</Line>
              <Line>
                {run.title +
                  " · " +
                  run.sha.slice(0, 7) +
                  " · " +
                  new Date(run.created).toLocaleString()}
              </Line>
              <Button
                label={m(actionLabels[runCommand(run)])}
                disabled={!!busy}
                onPress={() => panel.selectRun(run)}
              />
            </Stack>
          ))}
          {data && data.runs.length > limit && (
            <Button label={m(msg("Show more"))} onPress={() => setLimit(limit + 6)} />
          )}
        </>
      )}
    </Stack>
  );
}
export function GitHubActions({ projects }: { projects: readonly EnvironmentProject[] }) {
  const m = useMessages();
  const [choice, setChoice] = useState<string | null>(null);
  const available = projects.filter(
    (project) => githubRepository(project) && host.canOperate(project.environmentId),
  );
  const selected =
    available.length === 1 ? available[0] : available.find((p) => actionsProjectKey(p) === choice);
  if (!available.length) return null;
  return (
    <Stack>
      <Button
        compact
        tone="text"
        label={choice === null ? m(msg("GitHub Actions")) : m(msg("Close GitHub Actions"))}
        onPress={() => setChoice(choice === null ? "" : null)}
      />
      {choice !== null &&
        (selected ? (
          <Runs key={actionsProjectKey(selected)} project={selected} />
        ) : (
          available.map((p) => (
            <Button
              key={actionsProjectKey(p)}
              label={p.title + " · " + githubRepository(p)}
              onPress={() => setChoice(actionsProjectKey(p))}
            />
          ))
        ))}
    </Stack>
  );
}
