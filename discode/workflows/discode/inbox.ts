import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { workflowName, project, baseRef, github, wrike } from "./config.ts";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

export async function secret(file: "github-token" | "github-hook-secret" | "wrike-token") {
  if (file === "github-token" && github.useGitHubCli) {
    const { stdout } = await promisify(execFile)(
      "gh", ["auth", "token", "--hostname", "github.com"], { timeout: 10_000, windowsHide: true },
    ).catch(() => ({ stdout: "" }));
    const token = stdout.trim();
    if (!token) throw new Error("Sign in to GitHub.com with gh on the automation host or select a dedicated token in Reviewer setup.");
    return token;
  }
  const value = await readFile(join(homedir(), ".config", "discode", file), "utf8")
    .then(text => text.trim())
    .catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
      if (file === "github-token") throw new Error("Save a GitHub token in Host credentials or enable the host’s GitHub CLI login in Reviewer setup.");
      throw new Error(`Save ${file} in Host credentials on the automation host.`);
    });
  if (!value) throw new Error(`Empty Discode credential file: ${file}`);
  return value;
}

async function request(
  url: string,
  provider: "github" | "wrike",
  accept: string,
  method = "GET",
  body?: URLSearchParams | string,
) {
  const response = await fetch(url, {
    method,
    body,
    headers: {
      Accept: accept,
      Authorization: `Bearer ${await secret(`${provider}-token`)}`,
      ...(typeof body === "string" ? { "Content-Type": "application/json" } : {}),
    },
    redirect: "error",
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`${provider} returned HTTP ${response.status}. Check access and rate limits.`);
  }
  return response;
}

export function get(url: string, provider: "github" | "wrike", accept = "application/json") {
  return request(url, provider, accept);
}

export async function write(
  url: string,
  provider: "github" | "wrike",
  body: URLSearchParams | Record<string, unknown>,
  method: "POST" | "PUT" = "POST",
): Promise<unknown> {
  const data = body instanceof URLSearchParams ? body : JSON.stringify(body);
  return (await request(url, provider, "application/json", method, data)).json();
}

// Only answers from the T3 client carry the server's session stamp. Signals
// from agent tools and CLI scripts cannot authorize an external write.
export const approved = Effect.fn(function* (
  name: string, title: string, body: string, actions: readonly string[],
) {
  // The inbox renders Markdown. Show outbound content literally, including
  // links, HTML comments and any markup supplied by the agent.
  const length = (body.match(/`+/g) ?? []).reduce((n, run) => Math.max(n, run.length + 1), 3);
  const fence = "`".repeat(length);
  const answer = yield* T3.ask(name, {
    kind: "publish",
    title,
    choices: ["Skip", ...actions],
    data: { body: [fence, body, fence].join("\n") },
  });
  if (Option.isNone(answer) || answer.value.choice === "Skip") return null;
  if (!answer.value.answeredBySession) return yield* T3.stop("Publication requires approval in T3.");
  if (!actions.includes(answer.value.choice)) return yield* T3.stop("Invalid publication choice.");
  return answer.value.choice;
});

// A POST may have succeeded even when no response was journaled. Reconcile
// against the remote resource and never repeat an ambiguous request blindly.
export function publishOnce(
  runId: string,
  name: string,
  recover: () => Promise<string | undefined>,
  send: () => Promise<string>,
) {
  return T3.step(name, { returns: Schema.String }, Effect.gen(function* () {
    const receipt = T3.store.entry(`discode/writes/${runId}/${name}`, Schema.String);
    const prior = Option.getOrUndefined(yield* receipt.get);
    if (prior) return prior;
    const existing = yield* Effect.tryPromise(recover);
    if (existing) return existing;
    if (prior === "") {
      return yield* Effect.fail(new Error(
        "Previous write unconfirmed. Inspect the remote result before starting a new request.",
      ));
    }
    yield* receipt.set("");
    const result = yield* Effect.tryPromise(send);
    yield* receipt.set(result);
    return result;
  }));
}

const TextField = Schema.String.check(Schema.isPattern(/\S/));
const Route = Schema.Struct({
  match: Schema.String,
  roomId: Schema.String,
  rules: Schema.String,
  approveStart: Schema.Boolean,
  assignees: Schema.Array(Schema.Struct({
    name: TextField,
    instanceId: TextField,
    model: TextField,
    focus: Schema.String,
  })).check(Schema.isMaxLength(6)),
});
export type Route = typeof Route.Type;

export function routing(provider: "github" | "wrike", input: unknown) {
  const routes = Schema.decodeUnknownSync(Schema.Array(Route))(input ?? []);
  if (new Set(routes.map((r) => r.match)).size !== routes.length ||
      (provider === "wrike" && routes.length > 1 && routes.some((r) => !r.match))) {
    throw new Error("Each routing rule needs a unique branch or Wrike folder ID.");
  }
  for (const route of routes) {
    const names = route.assignees.map(member => member.name.toLowerCase());
    if (new Set(names).size !== names.length) throw new Error("Use distinct names for each role.");
  }
  const fallback: Route = { match: "", roomId: "", rules: "", approveStart: false, assignees: [] };
  const pick = (value: string) => routes.length === 0 ? fallback :
    routes.find((r) => r.match === value) ?? routes.find((r) => !r.match);
  // A replay must not silently hand a pending approval to a changed team,
  // project or publication target. Rule edits alone do not enqueue a backlog.
  const fingerprint = (route: Route) => createHash("sha256").update(JSON.stringify([
    project, baseRef, github.repository, github.publish, provider, route,
    ...(provider === "wrike" ? [wrike.host, wrike.publish] : [github.reviewer, ...(github.requireComment ? ["require-comment"] : [])]),
  ])).digest("hex");
  return {
    pick,
    scoped: routes.some((r) => !!r.match),
    selectors: JSON.stringify(routes.length ? routes.map(r => r.match).sort() : [""]),
    describe: (route: Route) => ({ route: route.match, roomId: route.roomId, policy: fingerprint(route) }),
    resolve: (ticket: Ticket) => {
      const route = pick(ticket.route ?? "");
      if (!route || route.match !== (ticket.route ?? "")) return undefined;
      if (!ticket.policy) return routes.length === 0 ? fallback : undefined;
      return ticket.policy === fingerprint(route) ? route : undefined;
    },
  };
}

export const intake = Effect.fn(function* (route: Route, ticket: Ticket) {
  if (!route.approveStart) return;
  const models = route.assignees.map(a => a.name + " · " + a.instanceId + " / " + a.model);
  const answer = yield* T3.ask("approve-start", {
    kind: "intake", title: "Start agents for " + ticket.title + "?",
    choices: ["Skip", "Start agents"],
    data: { body: [ticket.url, models.join("\n") || "Project default", route.rules].join("\n\n") },
  });
  if (Option.isNone(answer) || answer.value.choice !== "Start agents" || !answer.value.answeredBySession) {
    return yield* T3.stop("Agent start declined or not confirmed in T3.");
  }
});

export const roomTags = (roomId?: string) => roomId ? ["room-" + roomId] : [];

export const Ticket = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  url: Schema.String,
  revision: Schema.String,
  draft: Schema.optional(Schema.Boolean),
  manual: Schema.optional(Schema.Boolean),
  automated: Schema.optional(Schema.Boolean),
  followUp: Schema.optional(Schema.Boolean),
  baseRef: Schema.optional(Schema.String),
  scope: Schema.String,
  route: Schema.optional(Schema.String),
  roomId: Schema.optional(Schema.String),
  policy: Schema.optional(Schema.String),
});

export type Ticket = typeof Ticket.Type;

const Snapshot = Schema.Struct({
  scan: Schema.String,
  selectors: Schema.optional(Schema.String),
  initialized: Schema.Boolean,
  items: Schema.Record(
    Schema.String,
    Schema.Struct({
      revision: Schema.String, baseRef: Schema.optional(Schema.String), route: Schema.optional(Schema.String),
      draft: Schema.optional(Schema.Boolean), manual: Schema.optional(Schema.Boolean), runId: Schema.NullOr(Schema.String),
    }),
  ),
});

function sameRevision(ticket: Ticket, item: typeof Snapshot.Type.items[string] | undefined) {
  return item?.revision === ticket.revision && (!item.baseRef || item.baseRef === ticket.baseRef) && !!item.draft === !!ticket.draft &&
    (item.route ?? "") === (ticket.route ?? "");
}

interface Inbox {
  provider: "github" | "wrike";
  pollMinutes: number;
  selectors: string;
  worker: Parameters<typeof T3.start<Ticket>>[0];
  list: (id?: string, manual?: boolean, includeFollowUps?: boolean) => Promise<{ scope: string; tickets: Ticket[]; openIds?: ReadonlySet<string> }>;
  settleClosed?: (openIds: ReadonlySet<string>, target?: string) => Parameters<typeof T3.step<number, number, unknown>>[2];
}

// One writer per inbox. A webhook, a tick and a manual request all read fresh
// provider state inside the same serialized step, including after a retry.
export function inbox({ provider, pollMinutes, selectors, worker, list, settleClosed }: Inbox) {
  // Listing is a read-only manual request, so browsing the backlog does
  // not reset its baseline or start jobs. Keep detail out of the live feed.
  T3.workflow(
    workflowName(`discode-${provider}-list`),
    { version: 1, payload: Schema.Struct({}), concurrency: 1 },
    Effect.fn(function* () {
      yield* T3.title(provider === "github" ? "Eligible pull requests" : "Active assignments");
      const rows = yield* T3.step("read-inbox", {
        returns: Schema.Struct({ total: Schema.Int, items: Schema.Array(Schema.Struct({
          id: Schema.String, title: Schema.String, roomId: Schema.optional(Schema.String), runId: Schema.NullOr(Schema.String),
        })) }),
      }, Effect.gen(function* () {
        const { tickets, scope } = yield* Effect.tryPromise(() => list());
        const store = T3.store.entry(`${workflowName("discode")}/${provider}/${scope}`, Snapshot);
        const before = Option.getOrUndefined(yield* store.get);
        return { total: tickets.length, items: tickets.slice(0, 500).map(ticket => ({
          id: ticket.id, title: ticket.title.slice(0, 220), roomId: ticket.roomId ?? "",
          runId: sameRevision(ticket, before?.items[ticket.id]) ? before?.items[ticket.id]?.runId ?? null : null,
        })) };
      }));
      return rows;
    }),
  );
  return T3.workflow(
    workflowName(`discode-${provider}-sync`),
    {
      version: 1,
      concurrency: 1,
      payload: Schema.Struct({
        scheduledAt: Schema.optional(Schema.String),
        webhook: Schema.optional(Schema.Boolean),
        number: Schema.optional(Schema.Int.check(Schema.isGreaterThan(0))),
        taskId: Schema.optional(Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]+$/))),
        force: Schema.optional(Schema.Boolean),
        manual: Schema.optional(Schema.Boolean),
        rerun: Schema.optional(Schema.Boolean),
      }),
      triggers: pollMinutes ? [T3.every(`${pollMinutes} minutes`)] : [],
    },
    Effect.fn(function* (input, run) {
      const target = provider === "github" ? input.number?.toString() : input.taskId;
      if ((provider === "github" ? input.taskId : input.number) !== undefined) {
        return yield* T3.stop("Wrong identifier for this inbox.");
      }
      const repeat = input.manual || input.rerun;
      if (repeat && (provider !== "github" || !target || input.webhook || input.scheduledAt)) {
        return yield* T3.stop("Manual review requires a single pull request.");
      }
      if (input.force && !target) return yield* T3.stop("Force requires a single item.");
      // Older hosts omit skipped runs and don't expose the scheduler's next deadline.
      if (provider === "github" && input.scheduledAt && pollMinutes && !target && !input.webhook) {
        const due = Date.parse(input.scheduledAt);
        if (Number.isFinite(due)) yield* T3.tags(["next-poll-" + (due + pollMinutes * 60_000)]);
      }
      const result = yield* T3.step(
        "sync",
        { returns: Schema.Struct({
          eligible: Schema.Number, started: Schema.Array(Schema.String), settled: Schema.optional(Schema.Int),
        }) },
        Effect.gen(function* () {
          const { scope, tickets: candidates, openIds } = yield* Effect.tryPromise(() => list(target, input.manual, true));
          const store = T3.store.entry(`${workflowName("discode")}/${provider}/${scope}`, Snapshot);
          const prior = Option.getOrUndefined(yield* store.get);
          const tickets = candidates.filter(t => !t.followUp || prior?.items[t.id]?.runId);
          // A force request must not cancel its own replacement if the server
          // restarted between the snapshot write and the step checkpoint.
          if (prior?.scan === run.id) {
            const replacement = target && prior.items[target]?.runId;
            return { eligible: tickets.length, started: replacement ? [replacement] : [] };
          }
          const previousSelectors = prior?.selectors ?? '[""]';
          const rebaseline = previousSelectors !== selectors;
          const items = { ...prior?.items };
          const current = new Map(tickets.map((ticket) => [ticket.id, ticket]));
          const started: string[] = [];
          for (const [id, old] of Object.entries(items)) {
            if (target && id !== target) continue;
            const ticket = current.get(id);
            const missing = openIds && !openIds.has(id);
            if (old.runId && provider === "github" &&
                (missing || (ticket && !input.force && (repeat || !sameRevision(ticket, old))))) {
              const runs = yield* T3.runs({ workflow: worker, keyPrefix: `${scope}/${id}/` });
              const active = runs.find(r => r.id === old.runId && (r.status === "running" || r.status === "waiting"));
              if (ticket && active && sameRevision(ticket, old)) {
                started.push(old.runId);
                continue;
              }
              // The first turn owns the chat ID until it returns. Let it finish under
              // the PR lock. Its stale comparison cannot pass the publication check.
              if (active?.tags.includes("reviewing")) {
                delete items[id];
                continue;
              }
            }
            if (ticket && sameRevision(ticket, old) && !input.force && !repeat) {
              if (ticket.baseRef && !old.baseRef) items[id] = { ...old, baseRef: ticket.baseRef };
              continue;
            }
            // A one-click review can be outside the automatic author/draft filters.
            if (old.manual && !ticket && openIds?.has(id)) continue;
            if (old.runId) {
              yield* T3.cancel(old.runId, ticket ? "Replaced by a new run" : "No longer eligible");
            }
            delete items[id];
          }
          for (const ticket of current.values()) {
            const { id, revision, url } = ticket;
            const route = ticket.route ?? "";
            const snapshot = { revision, route, baseRef: ticket.baseRef, manual: ticket.manual, ...(ticket.draft ? { draft: true } : {}) };
            if (items[id]?.runId) continue;
            // Older GitHub polls recorded matching PRs with no review run. Only
            // Wrike should leave an existing backlog untouched until it changes.
            if (provider === "wrike" && !target) {
              if (items[id]) continue;
              const known = prior?.items[id];
              if (!known?.runId && (!prior?.initialized ||
                  (rebaseline && (!known || (known.route ?? "") !== route)))) {
                items[id] = { ...snapshot, runId: null };
                continue;
              }
            }
            // A crash after start but before saving the snapshot repeats the
            // same key. A later reopening or reassignment gets a new one.
            const epoch = input.force || repeat ? `force-${run.id}` : (prior?.scan ?? "initial");
            const automated = provider === "github" && (input.scheduledAt || input.webhook);
            const { runId } = yield* T3.start(worker, automated ? { ...ticket, automated: true } : ticket, {
              key: `${scope}/${id}/${revision}/${epoch}`,
              subject: url,
            });
            items[id] = { ...snapshot, runId };
            started.push(runId);
          }
          const settled = openIds && settleClosed ? yield* settleClosed(openIds, target) : 0;
          yield* store.set({
            scan: run.id, initialized: !target || !!prior?.initialized, items,
            selectors: target ? previousSelectors : selectors,
          });
          return { eligible: current.size, started, ...(settled ? { settled } : {}) };
        }),
      );
      if (result.settled) return result;
      if ((input.scheduledAt || input.webhook) && !result.started.length) {
        return yield* T3.skip("No new work");
      }
      if (target && !result.eligible) return yield* T3.stop("Item is not eligible for this inbox.");
      return result;
    }),
  );
}
