# Discode

Discode is an unofficial, Discord-style organizer for [T3 Code](../README.md). Choose a project, collect chats into channels, address agents by name, and run reviews and ticket work on your own T3 hosts. The official desktop application supplies the account, T3 Connect and local server. Discode is independent of T3 Tools, Inc.

**Source preview.** No compiled installer has been published. Windows startup, live connections and automation still need runtime verification. Keep legacy Discode data separate. **Do not point stock T3 at an old Discode database.** Migration IDs 59–61 have different meanings.

## Windows setup

Use Git for Windows, [Vite+](https://viteplus.dev/guide/) with the project's Node version and [official T3 Code Desktop](https://t3.codes/download) **0.1.18** for the release branch. Installing or opening T3 directly may start it against the default profile. If that profile holds old Discode data, first take an offline backup and use a separate Windows account for the new host. The old 0.0.45 desktop lacks the custom frontend support.

In PowerShell run

```powershell
git clone -c core.longpaths=true --branch discode-v0.1.18 https://github.com/GeraldJ-KO/discode-t3.git
Set-Location discode-t3
& '.\discode\windows\Install.cmd'
```

Review the paths and approve only a trusted build. A custom frontend can read conversations and run commands on connected hosts. The script builds once, installs the frontend in an isolated profile and creates **Discode (isolated)**. Use that shortcut for future launches. It starts with an empty local database and WSL disabled. To update, quit Discode, run `git pull --ff-only` on the matching branch and repeat the install command.

See the [Windows guide](../discode/windows/README.md) for profile locations, rollback and packaging a frontend ZIP. For an existing compatible profile, `Build Discode.cmd` builds just the frontend. Select `apps\web\dist` in **View → Use Custom Frontend**. The View menu also restores the built-in interface.

## Connect a server

Use T3's [remote access guide](https://t3.codes/docs/remote-access) to link the intended home on each stock host. Sign into the same account in the desktop app and open Environments. Leave custom authentication and relay overrides unset. Keep the host online. Each machine retains its own threads, working directories and provider sessions. T3 Connect gives clients access to those machines without copying their databases.

Choose the frontend separately on each device. For a standalone web deployment, `Build Discode.cmd --web` produces static files using the public production identifiers from .env.example when no deployment is configured. Use a supported origin and T3 authentication.

## Organize work

Choose a project on the left, then select the machine and checkout. Use **Channels → +** to create a shared channel with or without a working chat. Enter a path such as `Engineering / Releases` for a subchannel. Open the directory to restore archived channels. Archiving keeps the history and leaves any automation running.

**Shared channels** use the selected host’s **No project** workspace. People with access to that workspace can read the channel directory, posts, imported timelines and workplans. The active channel refreshes on focus and periodically while visible. If another device changed a file, reload before editing again. Simultaneous first saves can leave two entries to reconcile.

**Native folders** use T3’s **Thread groups** setting on each host. A folder persists when you save its first chat. Use the thread and folder menus to move, rename, pin, settle or reopen chats. Folder operations cover loaded, unarchived members. Use **Native sidebar** to return to the upstream navigation.

### Talk to agents

- In a channel, name up to six working chats on this checkout. Select recipients or type `@Astra @Reviewer: compare these options`. Review any quoted text and optional context, then send. **Post note** saves text without starting an agent.
- The channel shows its posts alongside the working chats’ messages. Load earlier messages or open an agent’s chat for its full transcript, tools, attachments and approvals. The channel records the intended recipients before sending. If the connection drops, open **Review delivery** on the original post. Check the individual chats before retrying. Discode reuses T3’s command ID for each unconfirmed recipient, even on a different client. Posts from older builds without these IDs cannot be retried this way.
- **Agents** also supports device-local names. Start a normal chat message with `@Astra: check the query` to address a saved chat. Review the destination before sending. Existing drafts and attachments stay in their own chats.

### Plan and automate

- Use **Workplans** to assign a builder and reviewers, start a job, inspect approvals, retry, cancel, settle or reopen an item. Agents start new workflow threads using the selected models. The host saves a receipt for a workplan launch. After reconnecting, open the board to recover it. If a launch is still unconfirmed, use **Check host receipt** and inspect Jobs before retrying with the original key.
- In **Integrations & cleanup**, install [GitHub and Wrike workflows](../discode/workflows/README.md) on the host for this repository. Configure review teams, folder routing and approval rules. Roles capture the selected models when saved. Review and save the rules again if the roster changes.
- Use **Jobs** to inspect runs, the approval queue, manual requests and schedules. Choose a saved working chat in the same project for command output. Host-side polls and webhooks run even when the client closes. Review the host prerequisites before launching a job.

### Settle work

Open **Settle** in a channel. Link extra chats or include native subfolders to review multiple branches together. Check the selected chats, worktree count and configured project action before confirming. Discode checks the project action again before each settlement and stops the batch if the client detects a change. Settlement and file deletion have separate outcomes. Check the action output on the host.

For [worktree cleanup](../discode/cleanup/README.md), preview the project first. Choose named ignored outputs at any depth or carefully review the broader repository `.gitignore` policy. Keep checkout and branch selected to reclaim build space while retaining local work. Removal of clean checkouts and merged local branches requires separate opt-ins. Reopening a chat cannot restore deleted files.

## Recover history

Follow the [offline conversion guide](../discode/migration/README.md) on a separate backup. Check counts and attachments before switching to a converted home. **History** imports the manifest and entities file into this device’s browser profile for searching and opening matching native chats. **Continue in channel** copies the selected channel’s undeleted posts to a host after you review the destination, chat links and agent names. Search these posts and quote them in new messages. Keep the offline files for attachments. To recover folders on the converted host, enable Thread groups and use **Jobs → Restore legacy folders**. Review every proposed assignment.

## Maintain the fork

The [Discode Vite config](../apps/web/vite.discode.config.ts) attaches the [custom UI](../apps/web/src/discode) at the sidebar and composer. The regular T3 build still produces the upstream interface. The server, desktop, contracts and database schema stay upstream.

For Linux or macOS build the frontend from the checkout root with

```sh
vp i
cd apps/web
vp build --config vite.discode.config.ts
```

Use `main` for the upstream development snapshot. To update, create a candidate from the target upstream tag and replay only the Discode commits. Inspect the integration points, permissions and API compatibility before adopting it. See the [handoff and acceptance criteria](https://github.com/GeraldJ-KO/discode-t3/issues/2), [desktop integration](../docs/user/custom-frontends.md) and [license](../LICENSE).
