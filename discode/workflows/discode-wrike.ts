import { workflowName, project, wrike } from "./discode/config.ts";
import { asks, implement } from "./discode/implementation.ts";
import { approved, get, inbox, intake, publishOnce, roomTags, routing, Ticket, write } from "./discode/inbox.ts";

const channels = routing("wrike", wrike.routes);
const Task = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  permalink: Schema.String,
  status: Schema.String,
  parentIds: Schema.optional(Schema.Array(Schema.String)),
  responsibleIds: Schema.Array(Schema.String),
  description: Schema.optional(Schema.String),
  updatedDate: Schema.optional(Schema.String),
  metadata: Schema.optional(Schema.Array(Schema.Struct({ key: Schema.String, value: Schema.NullOr(Schema.String) }))),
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

// The same task can belong to several Wrike projects. Scoped inboxes
// only claim an unambiguous direct parent, even on separate T3 hosts.
function routeFor(task: typeof Task.Type) {
  if (!channels.scoped) return channels.pick("");
  if (!task.parentIds) throw new Error("Wrike did not return direct folder IDs.");
  if (task.parentIds.length !== 1) return undefined;
  return channels.pick(task.parentIds[0]!);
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
    const route = routeFor(task);
    if (!route || !assigned(task, user)) return;
    // Edits and comments on a continuous assignment do not create more tickets.
    tickets.push({ ...channels.describe(route), id: task.id, title: task.title, url: task.permalink, revision: "assigned", scope });
  }
  if (id) {
    const task = await detail(id);
    if (task) include(task);
  } else {
    let token: string | undefined;
    do {
      const page = Schema.decodeUnknownSync(Page)(await read("tasks", {
        fields: JSON.stringify(channels.scoped ? ["responsibleIds", "parentIds"] : ["responsibleIds"]),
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
  const route = channels.resolve(ticket);
  if (!task || !route || routeFor(task) !== route || !assigned(task, user) || task.permalink !== ticket.url) return null;
  return { title: task.title, brief: task.description ?? "" };
}

const work = Effect.fn(function* (ticket: Ticket, run: { id: string }, legacy = false) {
  const route = channels.resolve(ticket);
  if (!route) return yield* T3.stop("Wrike routing changed. Restart this item from Jobs.");
  yield* T3.subject(ticket.url);
  const task = yield* T3.step(
    "read-task",
    { returns: Schema.NullOr(Schema.Struct({ title: Schema.String, brief: Schema.String })) },
    Effect.tryPromise(() => assignment(ticket)),
  );
  if (!task) return yield* T3.stop("Task is no longer active and assigned to this account.");
  const stillAssigned = async () => {
    const latest = await assignment(ticket);
    return latest?.title === task.title && latest.brief === task.brief;
  };
  if (route.approveStart) {
    yield* T3.title(task.title);
    yield* T3.tags(["discode", "wrike", "intake", ...roomTags(route.roomId)]);
    yield* intake(route, ticket);
    const ready = yield* T3.step("approved-task", { returns: Schema.Boolean }, Effect.tryPromise(stillAssigned));
    if (!ready) return yield* T3.stop("The approved task changed. Start a new request.");
  }
  const result = yield* implement({
    assignees: route.assignees, rules: route.rules, roomId: route.roomId,
    source: "wrike",
    legacy,
    runId: run.id,
    ...task,
    stillAssigned,
  });
  if (!legacy && wrike.publish && "prUrl" in result && typeof result.prUrl === "string") {
    const linked = yield* linkPullRequest(run.id, ticket.id, result.prUrl, ticket.scope);
    return { ...result, linked };
  }
  return result;
});

function relevant(body: string) {
  try {
    const events = JSON.parse(body);
    const actions = [
      "TaskCreated", "TaskDeleted", "TaskRestored", "TaskStatusChanged",
      "TaskResponsiblesAdded", "TaskResponsiblesRemoved", "TaskParentsAdded", "TaskParentsRemoved",
    ];
    return Array.isArray(events) && events.some((event) => actions.includes(event?.eventType));
  } catch {
    return false;
  }
}

if (project && wrike.enabled) {
  if (!/^[a-z0-9-]+\.wrike\.com$/i.test(wrike.host)) throw new Error("Invalid Wrike API host.");
  T3.workflow(workflowName("discode-wrike-task"), { version: 1, payload: Ticket, asks },
    (ticket, run) => work(ticket, run, true));
  const worker = T3.workflow(workflowName("discode-wrike-task"), { version: 2, payload: Ticket, asks },
    (ticket, run) => work(ticket, run));
  const sync = inbox({ selectors: channels.selectors, provider: "wrike", pollMinutes: wrike.pollMinutes, worker, list });
  if (wrike.webhook) {
    T3.workflow(
      workflowName("discode-wrike-webhook"),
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

const TaskId = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]+$/));
const Title = Schema.String.check(Schema.isPattern(/\S/));
const PullUrl = Schema.String.check(Schema.isPattern(/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/[1-9]\d*$/i));
const Create = Schema.Struct({ folderId: TaskId, title: Title, description: Schema.optional(Schema.String) });
const Update = Schema.Struct({
  taskId: TaskId,
  title: Schema.optional(Title),
  description: Schema.optional(Schema.String),
  status: Schema.optional(Schema.Literals(["Active", "Deferred", "Completed", "Cancelled"])),
});
const Identity = Schema.Struct({ user: Schema.String, host: Schema.String });
const Target = Schema.Struct({ ...Identity.fields, task: Task });

async function target(id: string) {
  const user = await me();
  const task = await detail(id);
  return task?.responsibleIds.includes(user) && routeFor(task) ? { user, host: wrike.host, task } : null;
}

// External task edits are possible during an approval wait. Compare against
// the exact task approved by the user, including assignment and account.
async function verifyTarget(before: typeof Target.Type) {
  const now = await target(before.task.id);
  if (!now || now.user !== before.user || now.host !== before.host ||
      now.task.permalink !== before.task.permalink ||
      now.task.updatedDate !== before.task.updatedDate ||
      now.task.status !== before.task.status || now.task.title !== before.task.title ||
      now.task.description !== before.task.description) {
    throw new Error("The Wrike task or account changed. Review a new request.");
  }
}

async function mutate(path: string, form: Record<string, string>, method: "POST" | "PUT") {
  if (!wrike.publish) throw new Error("Wrike publication is disabled.");
  return write(`https://${wrike.host}/api/v4/${path}`, "wrike", new URLSearchParams(form), method);
}

function savedTask(value: unknown) {
  const response = Schema.Struct({
    data: Schema.Array(Schema.Struct({ id: TaskId, permalink: Schema.String })),
  });
  const saved = Schema.decodeUnknownSync(response)(value).data[0];
  if (!saved) throw new Error("Wrike did not return a task.");
  return saved;
}

const createTask = Effect.fn(function* (input: typeof Create.Type, run: { id: string }) {
  const route = channels.pick(input.folderId);
  if (!route) return yield* T3.stop("This folder is outside the configured project routes.");
  yield* T3.title(`Create · ${input.title}`);
  yield* T3.tags(["discode", "wrike", "create", ...roomTags(route.roomId)]);
  const owner = yield* T3.step("account", { returns: Identity },
    Effect.tryPromise(async () => ({ user: await me(), host: wrike.host })));
  const choice = yield* approved(
    "approve-create",
    `Create a Wrike task in ${input.folderId} and assign it to ${owner.user}?`,
    `${input.title}\n\n${input.description ?? ""}`,
    ["Create task"],
  );
  if (!choice) return yield* T3.stop("Creation declined.");
  const marker = { key: "discodeCreate", value: run.id };
  const taskId = yield* publishOnce(
    run.id,
    "create",
    async () => {
      if (owner.host !== wrike.host || owner.user !== await me()) throw new Error("Wrike account changed.");
      const existing = await read("tasks", {
        metadata: JSON.stringify(marker),
        fields: JSON.stringify(["metadata"]),
      });
      const matches = Schema.Struct({
        data: Schema.Array(Schema.Struct({ id: TaskId, metadata: Task.fields.metadata })),
      });
      return Schema.decodeUnknownSync(matches)(existing).data.find((task) => task.metadata?.some(
        (m) => m.key === marker.key && m.value === marker.value,
      ))?.id;
    },
    async () => savedTask(await mutate(`folders/${input.folderId}/tasks`, {
      title: input.title,
      description: input.description ?? "",
      descriptionFormat: "Markdown",
      responsibles: JSON.stringify([owner.user]),
      metadata: JSON.stringify([marker]),
    }, "POST")).id,
  );
  const url = yield* T3.step("created-task", { returns: Schema.String }, Effect.tryPromise(async () => {
    const created = await detail(taskId);
    if (!created) throw new Error("Cannot read the newly created Wrike task.");
    return created.permalink;
  }));
  yield* T3.subject(url);
  return { taskId, url };
});

const updateTask = Effect.fn(function* (input: typeof Update.Type, run: { id: string }) {
  const fields = (["title", "description", "status"] as const).filter((key) => input[key] !== undefined);
  if (!fields.length) return yield* T3.stop("Specify a title, description or status.");
  const changes = Object.fromEntries(fields.map((key) => [key, input[key]!]));
  const before = yield* T3.step("before", { returns: Schema.NullOr(Target) },
    Effect.tryPromise(() => target(input.taskId)));
  if (!before) return yield* T3.stop("Task not assigned to the current account.");
  const { task } = before;
  yield* T3.subject(task.permalink);
  yield* T3.title(`Update · ${task.title}`);
  yield* T3.tags(["discode", "wrike", "update", ...roomTags(routeFor(task)?.roomId)]);
  const choice = yield* approved(
    "approve-update",
    `Update Wrike task ${task.id} · ${task.title}?`,
    fields.map((field) =>
      `${field}\n\nBefore\n\n${task[field] ?? ""}\n\nAfter\n\n${changes[field] || "(clear)"}`,
    ).join("\n\n---\n\n"),
    ["Update task"],
  );
  if (!choice) return yield* T3.stop("Update declined.");
  const marker = { key: "discodeUpdate", value: run.id };
  const url = yield* publishOnce(
    run.id,
    "update",
    async () => {
      const latest = await target(task.id);
      return latest?.task.metadata?.some((m) => m.key === marker.key && m.value === marker.value)
        ? latest.task.permalink : undefined;
    },
    async () => {
      await verifyTarget(before);
      return savedTask(await mutate(`tasks/${task.id}`, {
        ...changes,
        ...(input.description !== undefined ? { descriptionFormat: "Markdown" } : {}),
        metadata: JSON.stringify([marker]),
      }, "PUT")).permalink;
    },
  );
  return { url };
});

const linkPullRequest = Effect.fn(function* (
  runId: string, taskId: string, prUrl: string, scope?: string,
) {
  if (!Schema.is(PullUrl)(prUrl)) return yield* T3.stop("Expected a GitHub pull request URL.");
  const before = yield* T3.step("link-target", { returns: Schema.NullOr(Target) },
    Effect.tryPromise(() => target(taskId)));
  if (!before || (scope && scope !== `${before.host}/${before.user}`)) {
    return yield* T3.stop("Task not assigned to the current account.");
  }
  const { task } = before;
  yield* T3.subject(task.permalink);
  if (!scope) yield* T3.title(`Link PR · ${task.title}`);
  yield* T3.tags(["discode", "wrike", "link", ...roomTags(routeFor(task)?.roomId)]);
  const text = `Pull request: ${prUrl}`;
  const choice = yield* approved(
    "approve-link", `Add this comment to Wrike task ${task.id} · ${task.title}?`, text, ["Link PR"],
  );
  if (!choice) return false;
  const path = `tasks/${task.id}/comments`;
  yield* T3.within(`discode-link-${task.id}`, { limit: 1 }, publishOnce(
    runId,
    "link",
    async () => {
      const comments = await read(path, { plainText: "true" });
      const list = Schema.Struct({ data: Schema.Array(Schema.Struct({ text: Schema.String })) });
      const existing = Schema.decodeUnknownSync(list)(comments).data;
      return existing.some((comment) => comment.text.trim() === text) ? task.permalink : undefined;
    },
    async () => {
      await verifyTarget(before);
      await mutate(path, { text, plainText: "true" }, "POST");
      return task.permalink;
    },
  ));
  return true;
});

if (project && wrike.enabled && wrike.publish) {
  T3.workflow(workflowName("discode-wrike-create"), { version: 1, asks, payload: Create }, createTask);
  T3.workflow(workflowName("discode-wrike-update"), { version: 1, asks, payload: Update }, updateTask);
  T3.workflow(
    workflowName("discode-wrike-link"),
    { version: 1, asks, payload: Schema.Struct({ taskId: TaskId, prUrl: PullUrl }) },
    Effect.fn(function* (input, run) {
      const linked = yield* linkPullRequest(run.id, input.taskId, input.prUrl);
      return { linked, ...input };
    }),
  );
}
