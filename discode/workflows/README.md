# Discode workflows

Install on each T3 server that should run jobs. The scripts use stock T3 0.1.18 workflow globals, the project's default agent or named models, and Node built-ins. Choose one automation host per GitHub repository and per Wrike folder or unfiltered inbox. Installing the same source on several hosts can duplicate jobs.

## Choose where work runs

Open the project menu and choose **Chat defaults and project sync**. Set a default machine for new chats and optionally override it for this project. Use the arrow beside **New chat** to pick a different machine once. Existing chats stay on their original machine. If it disconnects, its chats show as offline and you can continue using other machines.

Project sync is a per-machine preference on this client. **On demand** offers to add a missing checkout when you choose a chat host. **Automatic** clones missing repositories one at a time on that machine while Discode is open. It uses the destination machine’s Git access and leaves ignored files behind. **Manual** leaves project setup to you. Checkouts have independent branches, local changes and worktrees.

### Share channels between Discode clients

Connect each client to the same T3 environment to share its channels automatically. Tabs in the same browser notify each other when a channel changes. Other clients check the connected machine for updates. The connection can be local, remote or through T3 Connect.

To copy the directory between machines, open **Chat defaults and project sync → Channel sync**. Set trusted machines with matching projects to **Personal** or **Work**. Use the same assignments on each client. **This machine only** is the default. Changing this preference on one client does not change it on another, and leaving a group does not erase copies already made. Keep personal and work machines in separate groups.

Channel names, archive state, ordering and chat references can travel between machines. Messages, files, credentials and workflow definitions stay on their original host. People with access to the destination's scratch workspace can read the copied metadata. At least one open Discode client needs to connect to both machines for changes to cross between them. If the last client closes, synchronization resumes when one reconnects.

Discode combines independent edits. If two sessions change the same field on the same machine and a save fails, review the refreshed value before retrying. Concurrent edits to the same field on separate machines converge on a single version. Archiving and restoring a channel both synchronize.

### Automation hosts

Choose the **PR review host** in **Developer tools → Reviews** and save the settings there. Scheduled reviews keep running there when you switch chats or close Discode. If the host disconnects, Discode keeps that assignment. To switch machines, disable reviews on the original machine, save, then configure the new machine. Review history and credentials stay on the original host. Wrike can run on another machine through **Integrations & cleanup**.

## Set up GitHub reviews

**Developer tools → Pull requests** shows the open PR count for the project, including drafts. A plus sign means the host has more results. **Reviewing** appears while an agent is working.

Open the list to see the next scheduled check and each PR’s Discode review status. **Updated since review** means the current commit differs from the one reviewed. The next poll starts a follow-up if the PR matches the saved filters. Comments and label changes alone do not trigger another review. On older servers, the countdown appears after the client observes a scheduled poll, and detecting a changed commit may require opening the PR details.

**Ready for approval** means the agent recommends approving the current revision. Green counts on **Pull requests** and the project icon show how many open PRs have that recommendation and still need approval on GitHub. A new revision or a new review clears the recommendation. Review chats use titles like **#42 - Reviewing**, **#42 - Blocked**, and **#42 - Approved**. These titles describe the agent’s verdict. They do not grant GitHub approval.

Click **Review** beside an open GitHub PR to start a review or revisit one. Clicking during a review opens the running chat. Clicking again after it finishes requests another pass in the same chat, even at the same commit. Settled and archived chats reopen. Without a configured GitHub workflow, this is a local chat review and requires the agent to have access to the diff.

With a saved GitHub workflow, the button uses the same reviewer, history and publication policy as scheduled reviews. It bypasses automatic author, draft and requested-reviewer filters for that request. It needs a saved chat for command output and the host credentials described below. You can choose the command terminal in Reviews. The first assigned reviewer runs the conversation and checks every listed focus area. An existing conversation keeps its original model.

**Upgrading an existing setup** — Inspect the installed source and save review settings again to install the new workflow. Old runs and chats remain available. The new workflow starts tracking a PR on its first review after the upgrade. Unattended reopening of archived chats requires a T3 server with workflow thread reopening support. With an older server, click **Review** to reopen and run the review from Discode.

Scheduled and webhook reviews run with **Full access** so the agent can inspect the checkout without waiting for command approvals. Use a trusted automation host. **Ask before starting agents** and the GitHub publication settings still apply. Manually started reviews use command approval. Switching permissions in a reused review chat requires an updated T3 server. Older servers keep the mode the chat started with.

To pick the destination, save a **Review channel** in **Developer tools → Reviews → Reviewer setup**. The exact target branch takes priority over the blank rule. If no channel is assigned, Discode uses or creates **Reviews**. With no saved setup it uses the project default model. A missing or archived assigned channel must be fixed in setup.

### Scheduled reviews and workflow runs

1. Choose the project in the left rail and open **Developer tools → Reviews**. Select one trusted host for the repository and enable T3 Workflows if prompted. Confirm the project and GitHub.com repository (`owner/repo`).
2. In **Reviewer setup**, select **Use the host’s active GitHub CLI login for this repository** if the server user is signed in to GitHub.com with `gh`. For a container, check `gh auth status --hostname github.com` inside the runner. Switching the active account changes which account the workflow uses. To use a dedicated token instead, leave the option off and save a token in **Host credentials**. The file is shared across the host user’s projects. Either method needs read access to repository contents and pull requests. Posting or resolving discussions requires pull request write access.
3. In **Reviewer setup**, turn on **Automatic reviews** for a one-minute interval, or leave it off for manual reviews. Set **Ready for review** and **Draft PRs** separately. For example, choose **Everyone** for ready PRs and **Only me** for drafts. Enter a **Review prompt** and optionally select agents. Leave the requested reviewer and target branch blank unless you want additional restrictions. Keep **Ask before starting agents** unchecked for unattended reviews. Inspect the generated workflow and choose **Save review settings**.
4. The first poll starts reviews for matching open PRs, including existing drafts that pass your filters. The next poll also picks up PRs an older workflow recorded without starting a review. Later polls skip unchanged PRs that already have a review run. A new head, target branch change or draft status change triggers another review. A PR already picked up for your requested login stays tracked if GitHub clears the request. Author, draft and branch filters still apply. To stop polling, turn off **Automatic reviews** and save. Webhooks are independent.
5. To run the workflow for an existing matching PR, use **Reviews → Review now** and enter its number. Review now reruns a completed review. Select **Force review** to cancel an active review and start over. The workflow still applies author, draft, branch and requested-reviewer filters. Select a command terminal if prompted and submit. **Review history** shows the project’s jobs and pending decisions.

**Only me** means the account the automation host uses for GitHub. If the host uses a shared account, choose **Specific authors** and enter your own GitHub username. Separate multiple logins with commas. **No one** disables automatic reviews for that PR state. Broadening a filter can start reviews for existing PRs on the next poll.

## Set up in Discode

1. Choose a trusted host with at least one saved chat. In **Integrations & cleanup**, choose the environment, enable Workflows and select a registered Git project. Review the base branch, choose the integrations and inspect the generated source before installing. Leave polling, hooks and publishing off for the initial sync.
2. Use **Host credentials** for the keys listed below. Check each new terminal for success. The files belong to the host OS user and are shared across its projects. Removing workflows leaves credentials in place. Use **Remove** separately to revoke local access and revoke the token at the provider if needed.
3. From **Jobs**, select the matching host and automation project. Fetch matching PRs or active assignments to browse up to 500 items without starting reviews or implementations. Select an item to populate its ID or start a full sync with the ID empty. Review the server's **Workflows → Needs you** inbox for decisions.
4. Manual starts use Node.js and the matching `t3` CLI on the terminal PATH, plus PowerShell 7.3+ on Windows automation hosts. On Windows, GitHub reviews can also use the desktop launcher in the T3 home directory with Windows PowerShell. Use **Command terminal** in Jobs or Host credentials to choose the saved chat that displays command output. Host confirmation returns a run ID. If it times out, check the terminal and Jobs before retrying with the same key. Editing or reopening a manual request generates a new key. Scheduled polls run in T3 and need no open client.

Each managed installation is one workflow file per project. Each definition carries a project suffix. Use the command generated by Jobs for those installations. Only one managed project per host can claim a GitHub repository, a Wrike folder or the whole unfiltered Wrike inbox. Resolve conflicting manual installations before switching. Finish or cancel active jobs before replacement or removal.

## Route work to channels

Create any named agents you want to use, then open **Integrations** for that host and repository. Add a review team or ticket route. Pick a channel, select up to six members in order and enter shared rules or individual focus areas. Project-only rules can use locally named chats. Save after changing members or models. The saved rule copies the names and models, without chat history. Removing or archiving a channel does not stop its saved jobs. Remove the rule or disable its integration separately.

- GitHub matches the exact target branch. A blank rule covers remaining branches. Without a fallback, only matching branches are reviewed. A PR has one review chat per managed project and repository. Follow-ups check previous findings and look for new bugs using the current pinned comparison and, when available, the changes since the previous head.
- Wrike matches direct API folder IDs. To split the inbox across repositories, set distinct IDs for every project. Tasks without a direct folder, including some subtasks, and tasks with several direct folders are skipped in this mode. A single blank rule or no rules covers the entire inbox. The first member triages, plans and builds. Additional members review the worktree independently.
- The default GitHub reviewer starts automatically. Additional teams and ticket rules ask before starting agents. Turn that off for automatic intake. Implementation and outbound writes require separate approvals unless automatic review comments are enabled. Without any rules, the project default handles eligible items automatically.

**Jobs** shows recent runs, links to the channel and opens the native workflow decision inbox. Use **This channel only** to filter runs. Manual sync still checks all configured routes for the selected project. The first full Wrike sync after changing folder filters records newly included tasks without launching agents. Use a targeted start to include one immediately.

The following unsuffixed commands apply to a manual installation for one registered Git project per server.

## Manual installation

1. Enable **Settings → Labs → Workflows** on this server. Use a single installation method. If you already installed the combined definition in Discode, skip copying these files. To install by hand, from the repository root copy the scripts into the server's workflows folder. Adjust `dest` for a custom T3 home. The copy commands leave existing files intact.

   ```sh
   dest="${T3CODE_WORKFLOWS:-$HOME/.t3/workflows}"
   mkdir -p "$dest/discode"
   cp -n discode/workflows/discode/*.ts "$dest/discode/"
   cp -n discode/workflows/discode-*.ts "$dest/"
   ```

   On Windows, use File Explorer to copy the three `discode-*.ts` files and their sibling `discode` folder to `%USERPROFILE%\.t3\workflows`. Use forward slashes for paths in the configuration file.

2. Edit **the installed** `$dest/discode/config.ts`. Set `project` to the absolute Git root on that server and `baseRef` to the implementation base, typically `origin/main`. This enables manual workplans. Leave the other settings unchanged to keep both integrations off.
3. For integrations, store each credential as a single line in a separate file under `~/.config/discode/` for the server OS user. Use a private folder (0700) and files (0600). Keep credentials out of workflow source, CLI inputs and tickets.

   | Source     | Local configuration                                                                                                                                                                                                    | Credential file                                                                                                                                            |
   | ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | GitHub.com | Set `github.repository` to `owner/repo`. Set `readyAuthors` and `draftAuthors` to `"all"`, `"none"`, `"me"` or an array of GitHub usernames. Optional `reviewer` limits reviews to PRs directly requesting that login. | `github-token` or set `github.useGitHubCli` to `true` to use the active GitHub.com login on the host. Both need read access to pull requests and contents. |
   | Wrike      | Set `wrike.enabled` to `true` and use your API host in `wrike.host`.                                                                                                                                                   | `wrike-token` for your account with workspace read access                                                                                                  |

   Enable only sources whose data you can share with this server and its agent provider. T3 persists workflow inputs, webhook deliveries, step results and agent threads. External writes are disabled by default.

To define a team manually, set `github.routes` or `wrike.routes` to an array like this. For Wrike, replace `main` with a direct folder ID. Replace the example provider and model with values on this server. Leave `roomId` empty for a project-only rule.

```ts
[
  {
    match: "main",
    roomId: "",
    approveStart: true,
    rules: "Check migrations and rolling upgrades.",
    assignees: [
      { name: "reviewer", instanceId: "provider-id", model: "model-id", focus: "Rollback safety" },
    ],
  },
];
```

## Start jobs

Run the relevant commands against the chosen server. Set a new `--key` for a new request and reuse it when retrying a request. Check **Workflows → Definitions** for loading errors.

```sh
t3 workflow start discode-workplan --key plan-1 --input '{"title":"Search filters","brief":"Keep filters when reopening search."}'
t3 workflow start discode-github-sync --key github-sync-1
t3 workflow start discode-wrike-sync --key wrike-baseline
```

The first GitHub sync starts reviews for eligible open PRs. The first Wrike sync records the current eligible tasks without launching backlog jobs. Run the Wrike sync before enabling hooks. To target a specific item, use its PR number or Wrike API task ID. A workplan also accepts an optional `url` to group runs by subject and `roomId` to link a channel.

```sh
t3 workflow start discode-github-sync --key review-1 --input '{"number":123}'
t3 workflow start discode-wrike-sync --key task-1 --input '{"taskId":"TASK_API_ID"}'
```

Workplans optionally take an `assignees` array of one to six objects with `name`, `instanceId` and `model`. Use provider instance IDs and models available on this server. The first assignee builds. Each additional assignee independently reviews the same worktree. The project's default handles triage, planning and unassigned roles. Each role starts a workflow thread with that model, without the named chat's history.

Repeated syncs deduplicate work. To replace a single job even for the same assignment or head, add `"force":true` to its input and use a fresh key. This cancels any active job for that item. For a paused step, use **Resume** to continue the existing run. If its version is retired, restore the old definition first. Changing a team, publication setting or project can invalidate a pending run. Inspect the previous run for side effects before starting a replacement.

- By default GitHub reviews ready PRs from everyone and skips drafts. A change between draft and ready can trigger a review even without a new commit. Each PR gets a separate, detached Git worktree at its exact head commit. The project’s `origin` must match the GitHub repository and support non-interactive fetches. The reviewer compares the checkout with the merge base and checks changes since the last review. A new comparison waits for the current review to finish. A superseded comparison cannot be published.
- GitHub sync settles idle review chats after GitHub confirms a PR was closed or merged. Polls also remove clean review worktrees for settled or archived chats. Busy chats and failed checks are retried on later polls. Local edits or a checkout changed by hand prevent automatic removal. Reopening an eligible PR reuses its chat and review history and recreates the checkout as needed. The host needs the `t3` CLI connected to the same server.
- Wrike uses the [current contact](https://developers.wrike.com/reference/getcontactsempty) and [active assignments](https://developers.wrike.com/reference/gettasksempty), including subtasks. A sync cancels work that leaves that set. Edits alone do not create new tickets. Changed task text detected before implementation requires a new plan.
- Wrike tickets and manual workplans go through triage, clarification when needed, planning and approval. Answer in **Workflows → Needs you**. **Implement** launches the builder in a new worktree and a separate reviewer there. Cancelling leaves local files intact.

## Automatic review comments

Turn on **Always post a review comment** in **Reviewer setup** (or set `github.requireComment` to `true`) to authorize a GitHub comment after every completed review, including a clean review. The workflow posts the report directly. It never approves, requests changes or merges in this mode. This setting takes precedence over **Allow writes after approval** for reviews only.

Follow-ups check unresolved inline discussions created by this workflow. Verified fixes are resolved automatically in this mode. Partial comparisons, missing evidence and uncertain fixes leave discussions open. Other reviewers’ discussions are left alone. With only **Allow writes after approval** enabled, review the proposed resolutions alongside the comment before approving publication. With both options off, reports stay local.

## Publish with approval

Answer the implementation and publication prompts in **Workflows → Needs you** on a connected client. CLI and agent signals cannot approve these steps. Skipping publication keeps the work local. Review the proposed text and inspect the actual changes for secrets and unintended files before publishing.

- Set `github.publish` to `true` and grant the GitHub token pull-request write access to enable [review publication](https://docs.github.com/en/rest/pulls/reviews#create-a-review-for-a-pull-request). The preview includes inline comments. Findings outside the changed lines go in the body. The workflow rechecks the PR head and base. Choose **Post review** for a comment, **Request changes** or **Approve PR** for a decision. Partial comparisons allow comments only. None of these actions merges a PR.
- The same setting allows a separate **Open draft PR** or **Open ready PR** decision after a build. This authorizes one commit of all non-ignored changes in the worktree, a push of the new branch and a PR. Use a single GitHub.com HTTPS or SSH push URL for `origin` matching `github.repository`. Git needs a commit identity and its own non-interactive push credentials. The starting commit must be part of the GitHub base branch. Changes after the snapshot require another review.
- Set `wrike.publish` to `true` and grant workspace write access to create tasks assigned to you, edit tasks assigned to you, or post a PR link as a comment. The ticket workflow offers to add that comment after opening a PR. It leaves task status unchanged. Use an explicit update to change status or replace the description.

```sh
t3 workflow start discode-wrike-create --key create-1 --input '{"folderId":"FOLDER_API_ID","title":"Search filters","description":"Remember selected filters."}'
t3 workflow start discode-wrike-update --key edit-1 --input '{"taskId":"TASK_API_ID","status":"Completed"}'
t3 workflow start discode-wrike-link --key link-1 --input '{"taskId":"TASK_API_ID","prUrl":"https://github.com/owner/repo/pull/123"}'
```

[Wrike updates](https://developers.wrike.com/reference/puttaskssingle) accept `title`, `description` (Markdown) or `status` (`Active`, `Deferred`, `Completed`, `Cancelled`). A newly created active task may enter the next inbox sync.

GitHub posts include a hidden run marker. Wrike task writes include application metadata. On an uncertain response, resume to look for an existing result. If the write remains unconfirmed, inspect the external service before starting another request. Cancelling cannot undo a commit, push or remote write.

## Automate

Set each desired `pollMinutes` to a positive integer, for example `10`. Set it back to `0` to stop polling. The server must stay online. Polling also catches changes missed by webhooks.

For optional push triggers, set the integration's `webhook` to `true`. Use `t3 workflow hooks` to find the secret paths. Append each to your server's reachable HTTPS origin. Keep those URLs private.

- Subscribe GitHub to **Pull requests** with JSON delivery. Put the same independently generated signing secret in GitHub and the server's `github-hook-secret` file.
- Use a [Wrike webhook](https://developers.wrike.com/docs/webhooks) for task creation, restoration, deletion, assignee and status changes. The secret T3 path authenticates the route. Events only request a fresh inbox sync. Stock T3 does not implement Wrike's optional signed challenge. Use polling if signed delivery is required.

To disable automation, remove the subscriptions, set `webhook` to `false` and `pollMinutes` to `0`. Finish or cancel active runs before changing projects, disabling integrations or removing the installed scripts.
