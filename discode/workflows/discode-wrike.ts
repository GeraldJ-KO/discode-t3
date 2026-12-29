import { project, wrike } from "./discode/config.ts";
import { asks, implement } from "./discode/implementation.ts";
import { get, inbox, Ticket } from "./discode/inbox.ts";

const Task = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  permalink: Schema.String,
  status: Schema.String,
  responsibleIds: Schema.Array(Schema.String),
  description: Schema.optional(Schema.String),
});
const Page = Schema.Struct({
  data: Schema.Array(Task),
  nextPageToken: Schema.optional(Schema.String),
});

async function read(path: string, params: Record<string, string>) {
  const url = `https://${wrike.host}/api/v4/${path}?${new URLSearchParams(params)}`;
  return (await get(url, "wrike")).json();
}

async function me() {
  const contacts = Schema.Struct({ data: Schema.Array(Schema.Struct({ id: Schema.String })) });
  const { data } = Schema.decodeUnknownSync(contacts)(await read("contacts", { me: "true" }));
  if (data.length !== 1 || !data[0]?.id) throw new Error("Could not identify the Wrike user.");
  return data[0].id;
}

function assigned(task: typeof Task.Type, user: string) {
  return task.status === "Active" && task.responsibleIds.includes(user);
}

async function detail(id: string) {
  if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new Error("Invalid Wrike task ID.");
  const page = await read(`tasks/${id}`, { descriptionFormat: "Markdown" });
  return Schema.decodeUnknownSync(Page)(page).data.find((task) => task.id === id);
}

async function list(id?: string) {
  const user = await me();
  const scope = `${wrike.host}/${user}`;
  const tickets: Ticket[] = [];
  function include(task: typeof Task.Type) {
    if (!assigned(task, user)) return;
    // Edits and comments on a continuous assignment do not create more tickets.
    tickets.push({ id: task.id, title: task.title, url: task.permalink, revision: "assigned", scope });
  }
  if (id) {
    const task = await detail(id);
    if (task) include(task);
  } else {
    let token: string | undefined;
    do {
      const page = Schema.decodeUnknownSync(Page)(await read("tasks", {
        fields: JSON.stringify(["responsibleIds"]),
        ...(token ? { nextPageToken: token } : {
          responsibles: JSON.stringify([user]),
          status: JSON.stringify(["Active"]),
          subTasks: "true",
          pageSize: "500",
        }),
      }));
      page.data.forEach(include);
      token = page.nextPageToken;
    } while (token);
  }
  return { scope, tickets };
}

async function assignment(ticket: Ticket) {
  const user = await me();
  if (`${wrike.host}/${user}` !== ticket.scope) return null;
  const task = await detail(ticket.id);
  if (!task || !assigned(task, user) || task.permalink !== ticket.url) return null;
  return { title: task.title, brief: task.description ?? "" };
}

const work = Effect.fn(function* (ticket: Ticket, run: { id: string }) {
  yield* T3.subject(ticket.url);
  const task = yield* T3.step(
    "read-task",
    { returns: Schema.NullOr(Schema.Struct({ title: Schema.String, brief: Schema.String })) },
    Effect.tryPromise(() => assignment(ticket)),
  );
  if (!task) return yield* T3.stop("Task is no longer active and assigned to this account.");
  return yield* implement({
    source: "wrike",
    runId: run.id,
    ...task,
    stillAssigned: async () => {
      const latest = await assignment(ticket);
      return latest?.title === task.title && latest.brief === task.brief;
    },
  });
});

function relevant(body: string) {
  try {
    const events = JSON.parse(body);
    const actions = [
      "TaskCreated", "TaskDeleted", "TaskRestored", "TaskStatusChanged",
      "TaskResponsiblesAdded", "TaskResponsiblesRemoved",
    ];
    return Array.isArray(events) && events.some((event) => actions.includes(event?.eventType));
  } catch {
    return false;
  }
}

if (project && wrike.enabled) {
  if (!/^[a-z0-9-]+\.wrike\.com$/i.test(wrike.host)) throw new Error("Invalid Wrike API host.");
  const worker = T3.workflow("discode-wrike-task", { version: 1, payload: Ticket, asks }, work);
  const sync = inbox({ provider: "wrike", pollMinutes: wrike.pollMinutes, worker, list });
  if (wrike.webhook) {
    T3.workflow(
      "discode-wrike-webhook",
      { version: 1, payload: T3.WebhookRequest, triggers: [T3.webhook("wrike")] },
      Effect.fn(function* (request, run) {
        // Treat a delivery only as a hint to reread the authenticated user's inbox.
        if (request.method !== "POST" || !relevant(request.body)) {
          return yield* T3.skip("Unrelated event");
        }
        yield* T3.step(
          "sync",
          { returns: Schema.Void },
          Effect.asVoid(T3.start(sync, { webhook: true }, { key: `wrike-hook/${run.id}` })),
        );
        return yield* T3.skip("Sent to Wrike inbox");
      }),
    );
  }
}
