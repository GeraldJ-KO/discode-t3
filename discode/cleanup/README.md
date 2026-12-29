# Reclaim worktree space on settlement

Use **Integrations & cleanup → Worktree cleanup** to preview space and configure one project on its own T3 host. A standard [T3 project action](../../docs/user/t3-json.md) runs independently of the client. No cleanup is installed by default.

The default policy keeps the checkout and branch. For time-based removal, see [T3’s worktree settings](../../docs/user/project-settings.md). Check the host’s existing deletion settings before enabling another policy. They can remove a checkout you intended to retain.

## Install or upgrade

1. Choose the host and project. In **Command terminal**, select a saved chat for the installation and preview output. The host needs Git with NUL-separated worktree listings, Node.js 22.13+ with `node:sqlite`, and the matching `t3` CLI available in project terminals. Use a trusted project and shell.
2. Expand **Install the cleanup helper on this host**, review the source and install. A new terminal creates `<T3 home>/discode-tools/settle.mjs`. Check its output. Installing requires terminal permission. Saving a project action requires settings permission.
3. For an upgrade, first disable the action. Move your previous helper to a private backup and install the reviewed version. The installer refuses to overwrite files. A manual installation at the same path works too. If using a different path, set `T3CODE_HOME` for that host and enter the full script path. The panel’s bulk preview always runs the installed helper under T3 home.

## Choose and preview

| Discovery mode | What can qualify |
| --- | --- |
| Across the repository | Ignored directories with the selected names at any Git-reported depth, including package installs and build folders in monorepos |
| Under one parent | Only the selected ignored names directly under a root or project-relative folder such as `apps/web` |
| Repository .gitignore | Ignored files and directories whose matching rule comes from a tracked repository `.gitignore`. Global ignore files and `.git/info/exclude` alone never qualify |

**Repository-wide ignored files can include personal data.** Use this mode only when all eligible paths are disposable, including files that future ignore rules might cover. Prefer named output directories. Back up anything you need and stop other writers first.

- Choose **Preview all worktrees** to inspect the registered checkouts of this project in a dedicated host terminal. This uses the draft policy without saving or applying it. The terminal lists eligible targets, partial folders, estimated size, skip reasons and a total. There is no bulk delete command.
- For one checkout, choose **Manual preview only**, save and run **Discode cleanup** from that linked thread’s project actions. Saving runs nothing. This also works for a manually installed helper.
- Size estimates count logical bytes of regular files with one hard link. Shared files and symbolic links contribute zero. Actual free space can differ. Preview checks Git and filesystem state. It never opens a database. The host performs the additional ownership and activity checks at deletion time.

## Enable or stop automatic cleanup

Choose **Apply on every settlement**, review the final command and type the requested confirmation. T3 allows one settle action. If another action has that role, resolve it in project settings first. Saving creates a project-specific override of the action list.

Each settlement processes **one eligible worktree**, including automatic settlements with the client closed. Manually invoking an apply action also requests deletion and requires an idle settled owner. There is no retroactive sweep of already settled threads. For ten independent branches, preview the project, leave **Keep checkout and branch** selected and settle the desired threads. A refused checkout retains its branch.

**Reload saved action** restores the current host configuration and discards unsaved choices. The panel also reloads the saved policy when reopened. If the action changed in another window, reload before editing again. If you move the host's worktree directory, review and resave the policy so its list of managed locations reflects the host settings.

To disable, replace the action with a manual preview or remove it and confirm. To restore inheritance use T3 project settings. Disabling does not undo a command already running.

## Safeguards and limitations

- The helper requires a linked Git checkout under the default or configured managed roots, matching project registration, branch, commit and worktree backlink. Main, locked, detached, dirty, untracked, ambiguous or mid-operation checkouts are skipped. Multi-repository layouts are unsupported.
- Apply verifies the current thread with the local CLI. A read-only query against that host’s `userdata/statev2.sqlite` checks worktree ownership, settlement, active and queued work, pending requests, background activity and schedules. It reads projection metadata without opening transcripts. Another non-deleted owner, even an archived chat or subagent, blocks cleanup. An unavailable database, incompatible schema or failed host check stops it. The helper rechecks during deletion.
- The tool protects nested repositories, linked roots, detected device changes, common credential and database filenames, and hidden configuration directories. It can retain protected entries while removing eligible siblings in the same ignored folder. Internal package links under selected `node_modules` can be unlinked. It never descends through a link. Filename checks cannot recognize every secret or personal file. Use trusted, idle directories without mounts. Bind mounts and aliases can evade path checks. No helper can lock out an external writer or a thread reopened between checks.
- Whole checkout removal requires a separate selection and refuses remaining local files, including ignored ones, protected entries, submodules, tracked symlinks or skipped files. Git removes the checkout without force. On Windows, open handles can keep it locked.
- Optional branch deletion also requires a dedicated disposable prefix, e.g. `t3/`, and the default base checked out in the main project. Known remote default refs must agree. If unknown, only `main` or `master` is accepted. The branch tip must be an ancestor of the local base and its configured upstream if present. Squash merges generally do not qualify. After successful checkout removal the helper rechecks the tip and uses only `git branch -d`. It never fetches or changes remote branches.

## Recovery

Inspect the project action terminal before retrying. A refusal or filesystem error can leave partial cleanup. If protected files remain, keep them or move them to a verified backup yourself. Never bypass a lock, ownership or active-work refusal. Close writers, resolve the cause and preview again. Retry by reopening and settling the intended thread when safe.

Reinstall dependencies and rebuild removed outputs. Deleted ignored files are outside Git and need a backup. If the checkout was removed, recreate it on the retained branch or use a fresh worktree. If the helper also deleted the local branch, use the printed original branch and full commit ID to recreate it in the main project with `git branch <branch> <commit>` after confirming both values. Restore the previous helper and action only after reviewing their paths and flags.

## Manual project configuration

Instead of the panel, add this object to the project's existing `t3.json` scripts array and import it. Adjust the path for your host.

```json
{
  "name": "Discode cleanup",
  "command": "node \"C:/Users/you/.t3/discode-tools/settle.mjs\" --recursive node_modules .next",
  "icon": "build",
  "runOnSettle": false
}
```

For one parent, replace `--recursive node_modules .next` with `apps/web/node_modules apps/web/.next`. For the broader mode use `--repo-ignored` alone instead of the selection. Add a quoted `"--managed-root=D:/T3 Worktrees"` only for a trusted custom T3 worktree location. To preview checkout removal append `--purge-worktree`. To include branch disposal add `--delete-merged-branch --base=main --prefix=t3/`. For automatic deletion after review, append `--apply` and set `runOnSettle` to `true`. The project-wide `--preview-project` flag always rejects `--apply`.
