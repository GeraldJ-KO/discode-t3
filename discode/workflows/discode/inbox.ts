import { workflowName } from "./config.ts";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

export async function secret(file: "github-token" | "github-hook-secret" | "wrike-token") {
  const value = (await readFile(join(homedir(), ".config", "discode", file), "utf8")).trim();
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

export const Ticket = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  url: Schema.String,
  revision: Schema.String,
  scope: Schema.String,
});

export type Ticket = typeof Ticket.Type;

const Snapshot = Schema.Struct({
  scan: Schema.String,
  initialized: Schema.Boolean,
  items: Schema.Record(
    Schema.String,
    Schema.Struct({ revision: Schema.String, runId: Schema.NullOr(Schema.String) }),
  ),
});

interface Inbox {
  provider: "github" | "wrike";
  pollMinutes: number;
  worker: Parameters<typeof T3.start<Ticket>>[0];
  list: (id?: string) => Promise<{ scope: string; tickets: Ticket[] }>;
}

// One writer per inbox. A webhook, a tick and a manual request all read fresh
// provider state inside the same serialized step, including after a retry.
export function inbox({ provider, pollMinutes, worker, list }: Inbox) {
  // Listing is a read-only manual request, so browsing the backlog does
  // not reset its baseline or start jobs. Keep detail out of the live feed.
  T3.workflow(
    workflowName(`discode-${provider}-list`),
    { version: 1, payload: Schema.Struct({}), concurrency: 1 },
    Effect.fn(function* () {
      yield* T3.title(provider === "github" ? "Ready pull requests" : "Active assignments");
      const rows = yield* T3.step("read-inbox", {
        returns: Schema.Struct({ total: Schema.Int, items: Schema.Array(Schema.Struct({
          id: Schema.String, title: Schema.String, runId: Schema.NullOr(Schema.String),
        })) }),
      }, Effect.gen(function* () {
        const { tickets, scope } = yield* Effect.tryPromise(() => list());
        const store = T3.store.entry(`${workflowName("discode")}/${provider}/${scope}`, Snapshot);
        const before = Option.getOrUndefined(yield* store.get);
        return { total: tickets.length, items: tickets.slice(0, 500).map(ticket => ({
          id: ticket.id, title: ticket.title.slice(0, 220),
          runId: before?.items[ticket.id]?.revision === ticket.revision ? before.items[ticket.id]?.runId ?? null : null,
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
      }),
      triggers: pollMinutes ? [T3.every(`${pollMinutes} minutes`)] : [],
    },
    Effect.fn(function* (input, run) {
      const target = provider === "github" ? input.number?.toString() : input.taskId;
      if ((provider === "github" ? input.taskId : input.number) !== undefined) {
        return yield* T3.stop("Wrong identifier for this inbox.");
      }
      if (input.force && !target) return yield* T3.stop("Force requires a single item.");
      const result = yield* T3.step(
        "sync",
        { returns: Schema.Struct({ eligible: Schema.Number, started: Schema.Array(Schema.String) }) },
        Effect.gen(function* () {
          const { scope, tickets } = yield* Effect.tryPromise(() => list(target));
          const store = T3.store.entry(`${workflowName("discode")}/${provider}/${scope}`, Snapshot);
          const prior = Option.getOrUndefined(yield* store.get);
          // A force request must not cancel its own replacement if the server
          // restarted between the snapshot write and the step checkpoint.
          if (prior?.scan === run.id) {
            const replacement = target && prior.items[target]?.runId;
            return { eligible: tickets.length, started: replacement ? [replacement] : [] };
          }
          const items = { ...prior?.items };
          const current = new Map(tickets.map((ticket) => [ticket.id, ticket]));
          const started: string[] = [];
          for (const [id, old] of Object.entries(items)) {
            if (target && id !== target) continue;
            const ticket = current.get(id);
            if (ticket?.revision === old.revision && !input.force) continue;
            if (old.runId) {
              yield* T3.cancel(old.runId, ticket ? "Replaced by a new run" : "No longer eligible");
            }
            delete items[id];
          }
          for (const ticket of current.values()) {
            const { id, revision, url } = ticket;
            if (items[id]?.runId || (items[id] && !target)) continue;
            if (!target && !prior?.initialized) {
              items[id] = { revision, runId: null };
              continue;
            }
            // A crash after start but before saving the snapshot repeats the
            // same key. A later reopening or reassignment gets a new one.
            const epoch = input.force ? `force-${run.id}` : (prior?.scan ?? "initial");
            const { runId } = yield* T3.start(worker, ticket, {
              key: `${scope}/${id}/${revision}/${epoch}`,
              subject: url,
            });
            items[id] = { revision, runId };
            started.push(runId);
          }
          yield* store.set({ scan: run.id, initialized: !target || !!prior?.initialized, items });
          return { eligible: current.size, started };
        }),
      );
      if ((input.scheduledAt || input.webhook) && !result.started.length) {
        return yield* T3.skip("No new work");
      }
      if (target && !result.eligible) return yield* T3.stop("Item is not eligible for this inbox.");
      return result;
    }),
  );
}
