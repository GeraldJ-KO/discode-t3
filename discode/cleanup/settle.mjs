// Install on the checkout's host. See README.md before enabling --apply.
import { execFileSync } from "node:child_process";
import {
  lstatSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmdirSync,
  unlinkSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// The settings installer places this script directly under the active T3 home.
// A manually installed copy inherits the caller's normal CLI selection.
const toolDir = path.dirname(fileURLToPath(import.meta.url));
const home = path.basename(toolDir) === "discode-tools" ? path.dirname(toolDir) : null;

const generated = new Set(["node_modules", ".next", ".nuxt", ".turbo", ".vite", ".parcel-cache", ".nextjs", ".svelte-kit", ".angular", ".gradle", ".pytest_cache", "__pycache__", "dist", "build", "target", "coverage"]);
const protectedName =
  /^(?:\.git|\.hg|\.svn|\.ssh|\.aws|\.gnupg|\.env(?:\..*)?|\.npmrc|\.netrc|\.pypirc|id_(?:rsa|ecdsa|ed25519)|\.?(?:credentials|secrets?)(?:\.(?:json|ya?ml|toml|txt|env))?|.*\.(?:pem|key|pfx|p12|kdbx|sqlite3?|db))$/i;

function requireSafe(condition, message) {
  if (!condition) throw new Error(message);
}

function git(root, ...args) {
  return execFileSync("git", ["--no-optional-locks", "--no-replace-objects", "-c", "core.fsmonitor=false", ...args], {
    cwd: root,
    encoding: "utf8",
    windowsHide: true,
    maxBuffer: 32 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  }).replace(/\r?\n$/, "");
}

function checkWorktree(root) {
  const { T3CODE_PROJECT_ROOT: main, T3CODE_WORKTREE_PATH: worktree } = process.env;
  requireSafe(main && worktree, "Run as a T3 project action in a linked worktree.");
  requireSafe(
    !Object.keys(process.env).some((name) => /^GIT_(DIR|WORK_TREE|COMMON_DIR|INDEX_FILE)$/i.test(name)),
    "Remove Git path overrides first.",
  );
  const project = realpathSync(main);
  requireSafe(
    project !== root && realpathSync(worktree) === root &&
      realpathSync(git(root, "rev-parse", "--show-toplevel")) === root &&
      realpathSync(git(project, "rev-parse", "--show-toplevel")) === project,
    "This action requires a single repository rooted at the project and its own linked worktree.",
  );
  const common = realpathSync(git(project, "rev-parse", "--absolute-git-dir"));
  const admin = realpathSync(git(root, "rev-parse", "--absolute-git-dir"));
  requireSafe(
    path.dirname(admin) === path.join(common, "worktrees") &&
      lstatSync(path.join(root, ".git")).isFile() &&
      path.resolve(admin, readFileSync(path.join(admin, "gitdir"), "utf8").replace(/\r?\n$/, "")) ===
        path.join(root, ".git") &&
      !lstatSync(path.join(admin, "locked"), { throwIfNoEntry: false }),
    "The worktree is locked or does not belong to this project.",
  );
  requireSafe(
    !git(root, "status", "--porcelain=v1", "-z", "--untracked-files=normal", "--ignore-submodules=none"),
    "Commit or save outstanding changes and untracked files first.",
  );
  return project;
}

// The native settle queue defers shared worktrees. Also check the owning thread
// at execution time, since saved project actions can be launched manually.
function threads(project, ...args) {
  requireSafe(args.every((arg) => /^[a-zA-Z0-9_:.-]+$/.test(arg)), "Unsupported thread or project ID.");
  const windows = process.platform === "win32";
  const command = windows ? path.join(process.env.SystemRoot, "System32", "cmd.exe") : "t3";
  const flags = ["thread", ...args, "--json"];
  const options = windows ? ["/d", "/c", "t3", ...flags] : flags;
  const output = execFileSync(command, options, {
    cwd: project,
    env: { ...process.env, ...(home ? { T3CODE_HOME: home } : {}), NoDefaultCurrentDirectoryInExePath: "1" },
    encoding: "utf8",
    windowsHide: true,
    timeout: 15000,
    maxBuffer: 16 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });
  return JSON.parse(output);
}

function idle(thread) {
  return thread.settled === true && !thread.waitingForInput && !thread.pendingBackgroundTasks?.length &&
    ["idle", "completed", "interrupted", "cancelled", "failed", "rolled_back"].includes(thread.status);
}

function checkSettlement(root, project) {
  const id = process.env.T3CODE_THREAD_ID;
  requireSafe(id && !id.startsWith("-"), "Missing T3 thread ID.");
  const show = (key) => threads(project, "show", key, "--messages", "0").thread;
  const current = show(id);
  requireSafe(current.threadId === id && current.worktreePath && realpathSync(current.worktreePath) === root &&
    idle(current) && current.activeRunId === null && current.pendingRequestCount === 0 &&
    !current.archived && !current.movedTo, "The owning thread must be idle and settled in this checkout.");
  const listed = threads(project, "list", "--project", current.projectId);
  requireSafe(listed.some((t) => t.threadId === id && idle(t)), "Could not verify the host project.");
  const deadline = Date.now() + 45000;
  for (const other of listed) {
    if (other.threadId === id || idle(other)) continue;
    requireSafe(Date.now() < deadline, "Too many open threads to verify safely.");
    const detail = show(other.threadId);
    requireSafe(detail.worktreePath === null || realpathSync(detail.worktreePath) !== root,
      "Another open thread is using this worktree.");
  }
  // The other host lookups may have taken time. A new settlement is a
  // different cleanup request, even if it points at the same directory.
  const latest = show(id);
  requireSafe(latest.threadId === id && latest.settledAt && latest.settledAt === current.settledAt &&
    latest.projectId === current.projectId && latest.branch === current.branch &&
    latest.worktreePath === current.worktreePath && idle(latest) && latest.activeRunId === null &&
    latest.pendingRequestCount === 0 && !latest.archived && !latest.movedTo,
    "Thread changed during cleanup.");
  return latest;
}

function directoryInfo(folder, device) {
  const info = lstatSync(folder);
  requireSafe(
    info.isDirectory() && info.dev === device && realpathSync(folder) === folder,
    "Linked directory or filesystem boundary.",
  );
  return info;
}

function inventory(folder, root, device, packages) {
  const { ino } = directoryInfo(folder, device);
  const children = [];
  let bytes = 0;
  const entries = readdirSync(folder);
  requireSafe(!(entries.includes("HEAD") && entries.includes("objects")), "Possible bare repository.");
  for (const name of entries) {
    requireSafe(!name.includes("\uFFFD") && !protectedName.test(name), "Protected file or nested repository.");
    const file = path.join(folder, name);
    const info = lstatSync(file);
    requireSafe(info.dev === device, "Filesystem boundary.");
    if (info.isDirectory()) {
      const next = inventory(file, root, device, packages);
      bytes += next.bytes;
      children.push(next);
    } else {
      // Package managers link executables and workspace packages. Never walk the link.
      if (info.isSymbolicLink()) {
        requireSafe(packages && realpathSync(file).startsWith(root + path.sep), "External or unsafe link.");
      } else {
        requireSafe(info.isFile(), "Special file.");
        if (info.nlink === 1) bytes += info.size;
      }
      children.push({ file, ino: info.ino, mtime: info.mtimeMs });
    }
  }
  return { folder, ino, children, bytes };
}

// Only unlink reviewed entries. A new file makes rmdir fail and stays in place.
function removeInventory(tree, device) {
  const { folder, ino, children } = tree;
  requireSafe(directoryInfo(folder, device).ino === ino, "Directory changed during cleanup.");
  for (const entry of children) {
    if (entry.children) {
      removeInventory(entry, device);
    } else {
      const info = lstatSync(entry.file);
      requireSafe(
        info.dev === device && info.ino === entry.ino && info.mtimeMs === entry.mtime,
        "File changed during cleanup.",
      );
      unlinkSync(entry.file);
    }
  }
  rmdirSync(folder);
}

function plan(root, relative, device) {
  const segments = relative.split("/");
  const name = segments.pop();
  requireSafe(
    generated.has(name) && segments.every((part) => /^[a-zA-Z0-9_@-][a-zA-Z0-9_.@-]*$/.test(part)
      && !part.endsWith(".") && !generated.has(part)),
    "Use explicit project-relative output paths with forward slashes.",
  );
  let parent = root;
  for (const part of segments) {
    parent = path.join(parent, part);
    directoryInfo(parent, device);
    requireSafe(!lstatSync(path.join(parent, ".git"), { throwIfNoEntry: false }), "Nested repository.");
  }
  const folder = path.join(parent, name);
  if (!lstatSync(folder, { throwIfNoEntry: false })) return;
  requireSafe(
    !git(root, "ls-files", "-z", "--with-tree=HEAD", "--", relative) &&
      git(root, "check-ignore", "--", relative) === relative,
    "Tracked files present or directory itself is not ignored.",
  );
  return inventory(folder, root, device, name === "node_modules");
}

function checkCheckout(root, outputs) {
  // Deliberately omit --exclude-standard. Git worktree remove can otherwise
  // discard ignored files such as .env, databases or local configuration.
  const others = git(root, "ls-files", "-z", "--others", "--directory").split("\0");
  requireSafe(others.every((entry) => !entry ||
    outputs.some((dir) => entry === dir + "/" || entry.startsWith(dir + "/"))),
    "The worktree contains extra files outside the selected outputs, including ignored files.");
  const index = git(root, "ls-files", "-z", "-v", "--stage").split("\0");
  requireSafe(index.every((entry) => !entry || /^H 100(?:644|755) [0-9a-f]+ 0\t/.test(entry)),
    "Keep checkouts with submodules, symlinks, skipped files or unresolved entries.");
  const admin = git(root, "rev-parse", "--absolute-git-dir");
  for (const file of ["MERGE_HEAD", "REBASE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD",
    "BISECT_LOG", "rebase-merge", "rebase-apply", "sequencer", "index.lock"]) {
    requireSafe(!lstatSync(path.join(admin, file), { throwIfNoEntry: false }), "Git operation in progress.");
  }
  const branch = git(root, "symbolic-ref", "--quiet", "--short", "HEAD");
  const tip = git(root, "rev-parse", "--verify", "HEAD");
  requireSafe(branch && git(root, "rev-parse", "--verify", "refs/heads/" + branch) === tip,
    "Keep detached or ambiguous branches.");
  return { branch, tip };
}

function checkMerged(project, { branch, tip }, base, prefix) {
  requireSafe(/^[A-Za-z0-9_][A-Za-z0-9_-]*\/$/.test(prefix) && branch.startsWith(prefix) &&
    !/^(main|master|production|develop|release|stable|trunk)\//i.test(branch),
    "Use a dedicated disposable branch prefix such as t3/.");
  requireSafe(/^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(base) &&
    git(project, "symbolic-ref", "--quiet", "HEAD") === "refs/heads/" + base,
    "The selected base branch must be checked out in the primary project.");
  const ref = "refs/heads/" + branch;
  requireSafe(git(project, "rev-parse", "--verify", ref) === tip, "Branch changed during cleanup.");
  git(project, "merge-base", "--is-ancestor", tip, "refs/heads/" + base);
  const upstream = git(project, "for-each-ref", "--format=%(upstream)", ref);
  if (upstream) git(project, "merge-base", "--is-ancestor", tip, upstream);
}

function main() {
  const args = process.argv.slice(2);
  const apply = args.includes("--apply");
  const purge = args.includes("--purge-worktree");
  const drop = args.includes("--delete-merged-branch");
  const base = args.find((arg) => arg.startsWith("--base="))?.slice(7);
  const prefix = args.find((arg) => arg.startsWith("--prefix="))?.slice(9);
  const flags = new Set(["--apply", "--purge-worktree", "--delete-merged-branch"]);
  if (base) flags.add("--base=" + base);
  if (prefix) flags.add("--prefix=" + prefix);
  const requested = new Set(args.filter((arg) => !flags.has(arg)));
  requireSafe(drop ? purge && base && prefix : !base && !prefix,
    "Deleting a merged branch requires --purge-worktree, --base and --prefix.");
  requireSafe(!apply || purge || requested.size, "--apply requires an explicit list of disposable directories.");
  const root = realpathSync(process.cwd());
  const project = checkWorktree(root);
  const device = lstatSync(root).dev;
  console.log(apply ? "Cleaning" : "Preview only", root);
  const plans = [];
  for (const relative of requested.size || purge ? requested : generated) {
    const tree = plan(root, relative, device);
    if (!tree) continue;
    console.log("Eligible", relative, (tree.bytes / (1024 * 1024)).toFixed(1), "MiB, excluding shared files");
    plans.push(tree);
  }
  if (!plans.length) console.log("No generated directories found.");
  const checkout = purge ? checkCheckout(root, [...requested]) : null;
  if (checkout) {
    console.log("Remove linked checkout", root, "at", checkout.tip);
    if (drop) checkMerged(project, checkout, base, prefix);
    console.log(drop ? "Delete merged local branch" : "Keep local branch", checkout.branch);
  }
  if (!apply || (!plans.length && !checkout)) return;
  const owner = checkSettlement(root, project);
  checkWorktree(root);
  if (checkout) requireSafe(owner.branch === checkout.branch, "Thread branch mismatch.");
  for (const tree of plans) {
    removeInventory(tree, device);
    console.log("Removed", path.relative(root, tree.folder));
  }
  if (checkout) {
    if (plans.length) {
      const latestOwner = checkSettlement(root, project);
      requireSafe(latestOwner.settledAt === owner.settledAt && latestOwner.branch === owner.branch,
        "Thread changed while removing outputs.");
    }
    checkWorktree(root);
    const latest = checkCheckout(root, []);
    requireSafe(latest.branch === checkout.branch && latest.tip === checkout.tip, "Checkout changed.");
    if (drop) checkMerged(project, checkout, base, prefix);
    process.chdir(project);
    git(project, "worktree", "remove", "--", root);
    console.log("Removed linked checkout", root);
    if (drop) {
      checkMerged(project, checkout, base, prefix);
      git(project, "branch", "-d", "--", checkout.branch);
      console.log("Deleted merged local branch", checkout.branch);
    }
  }
}

try {
  main();
} catch (error) {
  console.error("Cleanup stopped.", error.message);
  process.exitCode = 1;
}
