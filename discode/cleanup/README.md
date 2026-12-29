# Reclaim worktree space on settlement

For time-based retention, use [T3’s worktree settings](../../docs/user/project-settings.md). Choose one cleanup policy per project. If you want to retain a checkout or its branch, also check the project’s automatic deletion settings.

The optional Discode helper works through a standard [T3 project action](../../docs/user/t3-json.md) on the host that owns the checkout. No helper or action is installed by default. There are three choices.

| Mode | Result after checks pass |
| --- | --- |
| Generated outputs | Remove only the selected ignored output directories. Keep the checkout and branch. |
| Remove clean linked checkout | Also remove the linked worktree through Git. Keep the local branch. |
| Delete fully merged disposable branches | After checkout removal, also delete the matching local branch if fully merged. Remote branches stay untouched. |

## Install and preview

1. Open a saved chat on the project host. Under **Integrations & cleanup → Worktree cleanup**, expand **Install the cleanup helper on this host**. Review the script and install it in the selected T3 home. Check the result in the new terminal. This requires terminal access and Node.js and refuses to overwrite an existing helper. To install or update manually, put a reviewed copy of `settle.mjs` outside the repository, e.g. `C:/Tools/discode/settle.mjs` on Windows or `/opt/discode/settle.mjs` on Linux. Use a trusted path, Node.js and Git. Apply mode also needs the local `t3` CLI on the terminal’s PATH, connected to the same running environment with permission to read thread state. A different installation or T3 home may prevent verification.
2. In **Integrations & cleanup → Worktree cleanup**, choose the host and project. Enter the helper path and select disposable folders. The parent field can target one subdirectory such as `apps/web`. For a whole checkout, select that option separately. Deleting branches also requires a base branch and a dedicated disposable prefix such as `t3/`.
3. Save **Manual preview only**. This writes a project action and runs nothing. Open a disposable linked worktree and run **Discode cleanup** from its project actions. Inspect the exact paths, estimated size and branch decision in the terminal. Git checks run on the host. The panel’s overview covers only loaded chats.
4. Only approve folders that always contain exclusively disposable output. Stop writers, including dev servers, and back up anything you need. To opt in, select **Apply on every settlement**, review the final command, type the displayed confirmation and save. T3 allows one settle action. Resolve any existing one explicitly first.

The apply flag authorizes every invocation, including automatic settlements. Turn it off by replacing the action with a manual preview or removing the action in the same panel. Saving a project action creates a project-specific override of the current action list. To restore inheritance, use T3 project settings.

## Optional configuration in t3.json

Instead of the panel, add this object to the existing `scripts` array and import the action. It starts as a manual preview.

```json
{
  "name": "Discode cleanup",
  "command": "node \"C:/Tools/discode/settle.mjs\" node_modules .next",
  "icon": "build",
  "runOnSettle": false
}
```

Use forward slashes. With no arguments, the script previews supported root outputs. For a checkout preview append `--purge-worktree`. For a branch preview also append `--delete-merged-branch --base=main --prefix=t3/`. To enable automatic deletion after review, append `--apply` and set `runOnSettle` to `true`.

## What can block cleanup

- The helper requires T3’s project and worktree paths, a clean, unlocked linked Git checkout, and matching Git registration. It refuses main checkouts and multi-repository layouts. T3 defers a settle action while another open top-level thread uses the worktree. Apply also checks the current thread and other open threads reported by the local CLI. Ambiguous ownership, an unavailable CLI, failed reads or a timeout stop removal.
- Only specified Git-ignored folders called `node_modules`, `.next`, `.nextjs`, `.nuxt`, `.turbo`, `.vite`, `.parcel-cache`, `.svelte-kit`, `.angular`, `.gradle`, `.pytest_cache`, `__pycache__`, `dist`, `build`, `target` or `coverage` qualify. Tracked entries, nested repositories, linked directory roots, detected filesystem boundaries, special files and common credential filenames block output cleanup. Internal package links can be unlinked. The helper never recursively walks their targets.
- Checkout removal refuses additional local files, including ignored ones such as `.env`, and checkouts with submodules, tracked symlinks, skipped files, unfinished Git operations or detached HEAD. The helper does not force removal. An open terminal can prevent checkout removal, particularly on Windows.
- Branch deletion requires the selected base to be checked out in the main project and the branch tip to be an ancestor of that base and its own configured upstream, if any. It uses local refs without fetching. Squash merges generally do not qualify. It rechecks the tip after checkout removal and uses only `git branch -d`. A refusal can leave the checkout gone but the branch intact.
- Use trusted, idle checkouts without mounts inside eligible paths. No filename filter can identify all secrets or personal files. Thread checks cannot lock out external processes, excluded subagents or edits after inspection. Cleanup is permanent and can be partial on errors or concurrent changes. Inspect the terminal on failure. To resume work you may need to recreate the workspace on a new branch, reinstall dependencies and rebuild.
