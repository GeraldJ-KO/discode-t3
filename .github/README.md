# Discode

An unofficial project and automation frontend for T3 Code. Independent of T3 Tools, Inc. Use the compiled interface with the official desktop application and stock T3 servers. The fork adds project navigation, named agents, folder organization, job views and optional workflows.

**This is an engineering preview.** No compiled installer is published. Keep legacy Discode data in a separate location. Do not let an official T3 build start against a Discode database. The two applications assigned different migrations to IDs 59–61.

## Windows

Use [official T3 Code Desktop](https://t3.codes/download), Git for Windows and [Vite+](https://viteplus.dev/guide/). Vite+ supplies the workspace Node version. The old Discode 0.0.45 desktop client predates the required custom frontend support. If its data is in the default T3 profile, make an offline backup and use a separate Windows profile for the new client.

From PowerShell, for the official 0.1.18 release:

```powershell
git clone -c core.longpaths=true --branch discode-v0.1.18 https://github.com/GeraldJ-KO/discode-t3.git
Set-Location discode-t3
& '.\Build Discode.cmd'
```

For upstream development versions use the fork's main branch. Match the frontend to your installed desktop version. The script installs workspace dependencies, runs a one-off production build, and prints the folder to select. It does not start a development server or change an installed application.

In desktop, press **Alt** if needed and select **View → Use Custom Frontend…**. Choose the absolute path to **apps/web/dist** containing index.html. Review the checkout before trusting it. A custom frontend can access your projects and conversations. Select the original frontend again to revert. After updating this checkout with `git pull --ff-only`, rerun the build script.

## Remote access

The desktop build uses the official desktop bridge for the backend and the installed T3 Connect configuration, including an existing sign-in. Leave custom relay and auth environment overrides unset for this mode. On the remote host, link the correct T3 home to your account following the [remote access guide](https://t3.codes/docs/remote-access). Sign into that account in desktop and open Environments. Keep the remote server running. No Discode server or Hub is required.

The custom interface is chosen separately on each device. T3 Connect provides access to hosts. It does not install Discode, move databases or copy local agent names. For an independently served web build, pass `--web` to the Windows script to use the public production identifiers from .env.example when no deployment is configured. Use a supported origin and T3 authentication. This command only produces static files.

## Daily use

- Select a project icon and start a chat. The project menu lets you select a machine. Use the folder button to enable **Thread groups** for that host if necessary. A new folder is saved when you send its first message. The thread menu moves chats between folders, removes them, settles them and reopens them. Groups follow the server. Each thread belongs to at most one group.
- Open a saved chat, choose **Agents** and save a short name. The name points to this specific thread and its current provider and model. Type `@Astra: check the query` at the start of a normal text message, then press send. For another destination, confirm the host and chat and copy the text to its composer. Review it there before sending. The source draft stays put. Attachments stay in the original conversation. Forgetting a name leaves the thread intact.
- Use **Jobs** to choose a host, see recent runs, check approvals, prepare a manual command or open scheduled tasks and webhook settings. **Reviews** and **Wrike** filter the automation list. Install the [workflow files](../discode/workflows/README.md) once on each designated automation host. They are optional and disabled until configured. Closing the frontend leaves native jobs running.
- Open the [cleanup guide](../discode/cleanup/README.md) to reclaim generated files from settled worktrees while keeping branches. Always preview the paths before opting in.
- Select **Native sidebar** for T3's full navigation, then **Use Discode sidebar** to return. Switch to dark appearance for the coordinated chat palette.

## Existing history

Use the [offline migration guide](../discode/migration/README.md) with a separate backup. The tool creates a new T3 home for eligible native history and an offline archive for legacy channel posts. After checking the converted home, enable Thread groups and choose **Jobs → Restore legacy folders** on the correct host. Select the conversion manifest locally and review every proposed assignment before applying. Only ungrouped listed chats matching both IDs are eligible. Missing and ambiguous references remain in the archive.

## Maintaining the fork

Keep upstream changes separate. The Discode build uses [a separate Vite config](../apps/web/vite.discode.config.ts) with guarded integration points at the sidebar and composer. The custom UI lives under [apps/web/src/discode](../apps/web/src/discode). T3's server, contracts, desktop application, database schema and ordinary build path stay upstream. Running the stock web build alone produces the upstream interface.

For a Linux or macOS desktop build, run these commands from the root.

```sh
vp i
cd apps/web
vp build --config vite.discode.config.ts
```

For updates, fetch the next upstream tag, create a candidate branch from it and replay only the Discode commits. Review the integration points and APIs before updating the branch others use. See [the implementation handoff and acceptance criteria](https://github.com/GeraldJ-KO/discode-t3/issues/1), [upstream desktop integration](../docs/user/custom-frontends.md), [original project](../README.md) and [license](../LICENSE).
