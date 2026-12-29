import { project } from "./discode/config.ts";
import { asks, implement } from "./discode/implementation.ts";

if (project) {
  T3.workflow(
    "discode-workplan",
    {
      version: 1,
      asks,
      payload: Schema.Struct({
        title: Schema.String.check(Schema.isPattern(/\S/)),
        brief: Schema.String.check(Schema.isPattern(/\S/)),
        url: Schema.optional(Schema.String.check(Schema.isPattern(/^https?:\/\//))),
      }),
    },
    Effect.fn(function* (input, run) {
      if (input.url) {
        if (!URL.canParse(input.url)) return yield* T3.stop("Invalid workplan URL.");
        yield* T3.subject(input.url);
      }
      return yield* implement({ ...input, source: "workplan", runId: run.id });
    }),
  );
}
