# Reclaim generated files when a thread settles

For ordinary retention rules, start with [T3’s worktree settings](../../docs/user/project-settings.md). Those rules can remove the entire checkout. To **keep the worktree and its branch**, turn off automatic worktree deletion for the project and use this optional [project action](../../docs/user/t3-json.md) instead. No action is installed by default.

1. On each machine running the project, put a reviewed copy of `settle.mjs` outside the repository, for example `C:/Tools/discode/settle.mjs` on Windows or `/opt/discode/settle.mjs` on Linux. Use that host’s Node.js and Git. Keep the script outside the branch being cleaned.
2. In **Settings → Projects → Actions**, create a manual preview action with the command below. Use your host’s path. Run it in a disposable linked worktree. Without arguments it previews supported folders at the root. Use forward slashes to name individual nested outputs, e.g. `apps/web/.next`.

   ```sh
   node "C:/Tools/discode/settle.mjs" node_modules .next
   ```

3. Inspect the reported paths. Only opt in for folders that **always contain exclusively disposable generated files**. Stop all writers, including dev servers, before cleanup. Back up anything you need. If a folder also stores personal files, local databases or credentials, leave it out.
4. To opt in, append `--apply` to the reviewed command and enable **Run in the thread’s worktree when the thread settles**. You can alternatively add this object to the project’s existing `t3.json` scripts array and import the action. T3 allows one settle action per project. Preserve any existing action.

   ```json
   {
     "name": "Clean generated outputs",
     "command": "node \"C:/Tools/discode/settle.mjs\" node_modules .next --apply",
     "icon": "build",
     "runOnSettle": true
   }
   ```

The apply flag authorizes **every** invocation, including automatic settlement and manual runs. Clear the settle option and remove `--apply` or remove the action to disable it. Reopening a thread cannot restore deleted files. Reinstall dependencies and rebuild as needed.

## Scope and limits

- The helper requires a clean, unlocked, linked Git worktree with T3’s project and worktree environment variables. It checks the checkout’s Git registration against the project. It refuses main checkouts and multi-repository layouts.
- Only explicitly named, Git-ignored directories called `node_modules`, `.next`, `.nuxt`, `.turbo`, `.vite` or `.parcel-cache` are eligible for removal. No wildcards, branch changes, repository-wide cleanup or arbitrary directories.
- Tracked files, nested repositories, linked directory roots, detected filesystem boundaries, special files and common credential filenames block cleanup. Internal package links under `node_modules` can be unlinked. Their targets are never recursively traversed through the link.
- Filename checks cannot identify all secrets or distinguish a personal file from generated output. Use only trusted, idle checkouts without mounted folders inside the listed paths. Deletion is permanent and can be partial on errors, concurrent writes or locked files. A failed action leaves its terminal open for inspection.
