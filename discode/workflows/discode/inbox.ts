import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

export async function secret(file: "github-token" | "github-hook-secret" | "wrike-token") {
  const value = (await readFile(join(homedir(), ".config", "discode", file), "utf8")).trim();
  if (!value) throw new Error(`Empty Discode credential file: ${file}`);
  return value;
}

export async function get(url: string, provider: "github" | "wrike", accept = "application/json") {
  const response = await fetch(url, {
    headers: { Accept: accept, Authorization: `Bearer ${await secret(`${provider}-token`)}` },
    redirect: "error",
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`${provider} returned HTTP ${response.status}. Check access and rate limits.`);
  }
  return response;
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
  return T3.workflow(
    `discode-${provider}-sync`,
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
          const store = T3.store.entry(`discode/${provider}/${scope}`, Snapshot);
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
