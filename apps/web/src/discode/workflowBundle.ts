import * as Schema from "effect/Schema";
import inboxSource from "../../../../discode/workflows/discode/inbox.ts?raw";
import implementation from "../../../../discode/workflows/discode/implementation.ts?raw";
import githubSource from "../../../../discode/workflows/discode-github.ts?raw";
import wrikeSource from "../../../../discode/workflows/discode-wrike.ts?raw";
import planSource from "../../../../discode/workflows/discode-workplan.ts?raw";

const Routing = Schema.Struct({
  match: Schema.String, roomId: Schema.String, rules: Schema.String, approveStart: Schema.Boolean,
  assignees: Schema.Array(Schema.Struct({
    name: Schema.String, instanceId: Schema.String, model: Schema.String, focus: Schema.String,
  })).check(Schema.isMaxLength(6)),
});
export type ChannelRoute = typeof Routing.Type;
const trigger = {
  routes: Schema.optional(Schema.Array(Routing)),
  webhook: Schema.Boolean, publish: Schema.Boolean, pollMinutes: Schema.Int,
};
const AuthorFilter = Schema.Union([Schema.Literals(["all", "me", "none"]), Schema.Array(Schema.String)]);
export type AuthorFilter = typeof AuthorFilter.Type;

const Config = Schema.Struct({
  project: Schema.String,
  baseRef: Schema.String,
  github: Schema.Struct({
    useGitHubCli: Schema.optional(Schema.Boolean),
    requireComment: Schema.optional(Schema.Boolean),
    ...trigger, repository: Schema.String, reviewer: Schema.String,
    readyAuthors: Schema.optional(AuthorFilter), draftAuthors: Schema.optional(AuthorFilter),
  }),
  wrike: Schema.Struct({ ...trigger, enabled: Schema.Boolean, host: Schema.String }),
});
export type IntegrationConfig = typeof Config.Type;
export const defaults: IntegrationConfig = {
  project: "", baseRef: "origin/main",
  github: { requireComment: false, routes: [], repository: "", reviewer: "", readyAuthors: "all", draftAuthors: "none", webhook: false, publish: false, pollMinutes: 0 },
  wrike: { routes: [], enabled: false, host: "www.wrike.com", webhook: false, publish: false, pollMinutes: 0 },
};
export { projectSuffix } from "@t3tools/client-runtime/discode";
export const workflowFile = (suffix: string) => "discode-managed" + suffix + ".ts";
const marker = "// Managed by Discode v1 ";
const decodeConfig = Schema.decodeSync(Schema.fromJsonString(Config));
export function configFrom(source: string) {
  const header = source.split("\n", 1)[0];
  if (!header?.startsWith(marker)) return null;
  try { return decodeConfig(header.slice(marker.length)); }
  catch { return null; }
}

// The stock editor writes one file at a time. Keep all helpers in this module,
// with one lexical scope per entrypoint, so a refresh never sees mixed versions.
export function assemble(config: IntegrationConfig, suffix: string) {
  const imports = new Set<string>();
  const sources = [inboxSource, implementation, githubSource, wrikeSource, planSource];
  const body = sources.map((text, index) => {
    const code = text.replace(/\r\n/g, "\n")
      .replace(/^import\s+\{[^}]+\}\s+from\s+"([^"]+)";/gm, (line, path: string) => {
        if (path.startsWith("node:")) imports.add(line);
        else if (!path.startsWith("./")) throw new Error("Unknown workflow import.");
        return "";
      }).replace(/^export /gm, "");
    if (/^import /m.test(code)) throw new Error("Unrecognized workflow import.");
    return index < 2 ? code : "\n;(() => {\n" + code + "\n})();";
  });
  // Keep the generated file byte-identical after a round trip through Schema.
  const github = { requireComment: false, readyAuthors: "all", draftAuthors: "none", ...config.github };
  const literal = JSON.stringify({ ...config, github }, (_, value: unknown) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))
      : value).replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
  return [marker + literal, ...imports,
    "const workflowName = (name: string) => name + " + JSON.stringify(suffix) + ";", "const { project, baseRef, github, wrike } = " + literal + ";", ...body].join("\n");
}
