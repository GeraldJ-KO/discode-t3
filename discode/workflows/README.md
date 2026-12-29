# Discode workflows

Install on each T3 server that should run jobs. The scripts use stock T3 0.1.18 workflow globals, the project's default agent and Node built-ins. They target one registered Git project per server. Run an inbox on only one server to avoid duplicate jobs. No build, server patch or client extension is required.

## Install

1. In **Settings → Labs**, enable **Workflows** for this server. From this repository's root, copy the scripts into the server's workflows folder. Adjust `dest` for a custom T3 home. The copy commands leave existing files intact.

   ```sh
   dest="${T3CODE_WORKFLOWS:-$HOME/.t3/workflows}"
   mkdir -p "$dest/discode"
   cp -n discode/workflows/discode/*.ts "$dest/discode/"
   cp -n discode/workflows/discode-*.ts "$dest/"
   ```

   On Windows, use File Explorer to copy the three `discode-*.ts` files and their sibling `discode` folder to `%USERPROFILE%\.t3\workflows`. Use forward slashes for paths in the configuration file.

2. Edit **the installed** `$dest/discode/config.ts`. Set `project` to the absolute Git root on that server and `baseRef` to the implementation base, typically `origin/main`. This enables manual workplans. Leave the other settings unchanged to keep both integrations off.
3. For integrations, store each credential as a single line in a separate file under `~/.config/discode/` for the server OS user. Use a private folder (0700) and files (0600). Keep credentials out of workflow source, CLI inputs and tickets.

   | Source | Local configuration | Credential file |
   | --- | --- | --- |
   | GitHub.com | Set `github.repository` to `owner/repo`. Optional `reviewer` limits reviews to PRs directly requesting that login. | `github-token` with read access to pull requests and contents for that repository |
   | Wrike | Set `wrike.enabled` to `true` and use your API host in `wrike.host`. | `wrike-token` for your account with workspace read access |

   Enable only sources whose data you can share with this server and its agent provider. T3 persists workflow inputs, webhook deliveries, step results and agent threads. These workflows make read requests to GitHub and Wrike. Reviews and answers stay in T3. Approval requirements also depend on the provider.

## Start jobs

Run the relevant commands against the chosen server. Set a new `--key` for a new request and reuse it when retrying a request. Check **Workflows → Definitions** for loading errors.

```sh
t3 workflow start discode-workplan --key plan-1 --input '{"title":"Search filters","brief":"Keep filters when reopening search."}'
t3 workflow start discode-github-sync --key github-baseline
t3 workflow start discode-wrike-sync --key wrike-baseline
```

The first full sync records the current eligible items without launching backlog jobs. Run it before enabling hooks. Subsequent full syncs start jobs for new eligible items and changed PR heads. To include a specific existing item, use its PR number or Wrike API task ID. A workplan also accepts an optional `url` to group runs by subject.

```sh
t3 workflow start discode-github-sync --key review-1 --input '{"number":123}'
t3 workflow start discode-wrike-sync --key task-1 --input '{"taskId":"TASK_API_ID"}'
```

Repeated syncs deduplicate work. To replace a single job even for the same assignment or head, add `"force":true` to its input and use a fresh key. This cancels any active job for that item. For a paused step, use **Resume** to continue the existing run.

- GitHub reviews eligible open, non-draft PRs. The reviewer gets the pinned comparison, marked partial beyond 100,000 characters. A sync cancels obsolete reviews when a PR closes, becomes a draft, changes head or leaves the reviewer filter.
- Wrike uses the [current contact](https://developers.wrike.com/reference/getcontactsempty) and [active assignments](https://developers.wrike.com/reference/gettasksempty), including subtasks. A sync cancels work that leaves that set. Edits alone do not create new tickets. Changed task text detected before implementation requires a new plan.
- Wrike tickets and manual workplans go through triage, clarification when needed, planning and approval. Answer in **Workflows → Needs you**. **Implement** launches the builder in a new worktree and a separate reviewer there. Review the diff in that worktree before committing. Cancelling leaves local files intact.

## Automate

Set each desired `pollMinutes` to a positive integer, for example `10`. Set it back to `0` to stop polling. The server must stay online. Polling also catches changes missed by webhooks.

For optional push triggers, set the integration's `webhook` to `true`. Use `t3 workflow hooks` to find the secret paths. Append each to your server's reachable HTTPS origin. Keep those URLs private.

- Subscribe GitHub to **Pull requests** with JSON delivery. Put the same independently generated signing secret in GitHub and the server's `github-hook-secret` file.
- Use a [Wrike webhook](https://developers.wrike.com/docs/webhooks) for task creation, restoration, deletion, assignee and status changes. The secret T3 path authenticates the route. Events only request a fresh inbox sync. Stock T3 does not implement Wrike's optional signed challenge. Use polling if signed delivery is required.

To disable automation, remove the subscriptions, set `webhook` to `false` and `pollMinutes` to `0`. Finish or cancel active runs before changing projects, disabling integrations or removing the installed scripts.
