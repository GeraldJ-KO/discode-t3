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

- Select a project icon and choose a machine. Enable **Thread groups** for that host to create folders. Use a path like `Design / Search` for nesting. A new folder persists with its first message. Move, rename, pin, settle or reopen chats from the tree. Group edits apply to loaded, unarchived members. Use **Native sidebar** for the full upstream navigation.
- Open **Agents** in a saved chat to assign a device-local alias. Start a normal text message with `@Astra: check the query` to address that chat. For another destination, verify the host and send from its composer. Drafts and attachments stay in their original chats.
- Open a **Channel room** for a folder or standalone chat. Name up to six working chats in the same project on one host. Select recipients or use `@Astra @Reviewer: compare these options`. Review recipients and any shared context before sending. The feed combines recent replies. Each agent keeps its own native history, model and tools. Open the individual chat for the full transcript.
- Room membership and workplans live under `.discode` in the host's **No project** folder. People with access to those files can read them. Use **Refresh from host** after another client edits the room. Initialize a project on one device before editing it elsewhere.
- Use **Workplans** to assign a builder and reviewers, start work, inspect the run, retry or cancel it and settle completed items. Install workflows on that project first. Agents start new workflow threads using the selected models. Approve implementation and publication separately in **Workflows → Needs you**.
- In **Integrations & cleanup**, configure [GitHub and Wrike](../discode/workflows/README.md) on the host that should run jobs. **Jobs** shows runs, starts manual requests and links to approvals. Automatic polls and webhook processing run on the host even after closing the client. Review the host prerequisites before starting a job.
- Use [worktree cleanup](../discode/cleanup/README.md) to preview disk savings on settlement. Generated files, linked checkouts and fully merged local branches have separate choices. Deletion requires explicit opt-in.

## Recover history

Follow the [offline conversion guide](../discode/migration/README.md) against a separate backup. Check counts and attachments before switching to a converted home. **Conversation history** imports the manifest and entities file into this device's browser profile for searching old posts and opening matching native chats. Keep the offline files for attachments. To recover folders on the converted host, enable Thread groups and use **Jobs → Restore legacy folders**. Review every proposed assignment.

## Maintain the fork

The [Discode Vite config](../apps/web/vite.discode.config.ts) attaches the [custom UI](../apps/web/src/discode) at the sidebar and composer. The regular T3 build still produces the upstream interface. The server, desktop, contracts and database schema stay upstream.

For Linux or macOS build the frontend from the checkout root with

```sh
vp i
cd apps/web
vp build --config vite.discode.config.ts
```

Use `main` for the upstream development snapshot. To update, create a candidate from the target upstream tag and replay only the Discode commits. Inspect the integration points, permissions and API compatibility before adopting it. See the [handoff and acceptance criteria](https://github.com/GeraldJ-KO/discode-t3/issues/2), [desktop integration](../docs/user/custom-frontends.md) and [license](../LICENSE).
