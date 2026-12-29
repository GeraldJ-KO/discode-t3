import { workflowName, project } from "./discode/config.ts";
import { asks, implement } from "./discode/implementation.ts";

const Text = Schema.String.check(Schema.isPattern(/\S/));
const Plan = {
  title: Text,
  brief: Text,
  url: Schema.optional(Schema.String.check(Schema.isPattern(/^https?:\/\//))),
};

if (project) {
  for (const version of [1, 2]) {
    const payload = Schema.Struct({
      ...Plan,
      ...(version === 1 ? {} : {
        roomId: Schema.optional(Text),
        assignees: Schema.optional(
          Schema.Array(Schema.Struct({ name: Text, instanceId: Text, model: Text }))
            .check(Schema.isMinLength(1), Schema.isMaxLength(6)),
        ),
      }),
    });
    T3.workflow(
      workflowName("discode-workplan"),
      { version, asks, payload },
      Effect.fn(function* (input, run) {
        if (input.url) {
          if (!URL.canParse(input.url)) return yield* T3.stop("Invalid workplan URL.");
          yield* T3.subject(input.url);
        }
        return yield* implement({ ...input, source: "workplan", runId: run.id, legacy: version === 1 });
      }),
    );
  }
}
