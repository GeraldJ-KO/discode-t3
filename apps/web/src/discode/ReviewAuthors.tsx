import { useGT } from "gt-react";
import type { AuthorFilter, IntegrationConfig } from "./workflowBundle";

type GitHub = IntegrationConfig["github"];

export function validAuthors(filter: AuthorFilter | undefined) {
  return (
    filter === undefined ||
    typeof filter === "string" ||
    (filter.length > 0 &&
      filter.every((login) => /^@?[a-z0-9][a-z0-9_-]*(?:\[bot\])?$/i.test(login.trim())))
  );
}

export function ReviewAuthors({
  github,
  update,
}: {
  github: GitHub;
  update: (value: GitHub) => void;
}) {
  const gt = useGT();
  const ready = github.readyAuthors ?? "all";
  const draft = github.draftAuthors ?? "none";
  return (
    <fieldset className="dc-box">
      <legend>{gt`Automatic reviews by author`}</legend>
      <div className="dc-columns">
        {(["readyAuthors", "draftAuthors"] as const).map((key) => {
          const label = key === "readyAuthors" ? gt`Ready for review` : gt`Draft PRs`;
          const value = key === "readyAuthors" ? ready : draft;
          const change = (filter: AuthorFilter) => update({ ...github, [key]: filter });
          return (
            <div key={key}>
              <label>
                {label}
                <select
                  value={typeof value === "string" ? value : "selected"}
                  onChange={(event) => {
                    const choice = event.target.value;
                    if (choice === "all" || choice === "none" || choice === "me") change(choice);
                    else change([]);
                  }}
                >
                  <option value="all">{gt`Everyone`}</option>
                  <option value="me">{gt`Only me`}</option>
                  <option value="selected">{gt`Specific authors`}</option>
                  <option value="none">{gt`No one`}</option>
                </select>
              </label>
              {typeof value !== "string" && (
                <label>
                  {gt`GitHub usernames, separated by commas`}
                  <input
                    value={value.join(",")}
                    placeholder="alex, sam"
                    autoCapitalize="none"
                    spellCheck={false}
                    aria-invalid={!validAuthors(value)}
                    onChange={(event) => change(event.target.value.split(","))}
                  />
                </label>
              )}
            </div>
          );
        })}
      </div>
      {(ready === "me" || draft === "me") && (
        <small>{gt`Only me uses the GitHub account that owns the token saved on this host.`}</small>
      )}
      <small>{gt`The Review button still works on any open PR, including drafts by other authors.`}</small>
    </fieldset>
  );
}
