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

const generated = new Set(["node_modules", ".next", ".nuxt", ".turbo", ".vite", ".parcel-cache"]);
const protectedName =
  /^(?:\.git|\.hg|\.svn|\.ssh|\.aws|\.gnupg|\.env(?:\..*)?|\.npmrc|\.netrc|\.pypirc|id_(?:rsa|ecdsa|ed25519)|\.?(?:credentials|secrets?)(?:\.(?:json|ya?ml|toml|txt|env))?|.*\.(?:pem|key|pfx|p12|kdbx|sqlite3?|db))$/i;

function requireSafe(condition, message) {
  if (!condition) throw new Error(message);
}

function git(root, ...args) {
  return execFileSync("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", ...args], {
    cwd: root,
    encoding: "utf8",
    windowsHide: true,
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
  const entries = readdirSync(folder);
  requireSafe(!(entries.includes("HEAD") && entries.includes("objects")), "Possible bare repository.");
  for (const name of entries) {
    requireSafe(!name.includes("\uFFFD") && !protectedName.test(name), "Protected file or nested repository.");
    const file = path.join(folder, name);
    const info = lstatSync(file);
    requireSafe(info.dev === device, "Filesystem boundary.");
    if (info.isDirectory()) {
      children.push(inventory(file, root, device, packages));
    } else {
      // Package managers link executables and workspace packages. Never walk the link.
      if (info.isSymbolicLink()) {
        requireSafe(packages && realpathSync(file).startsWith(root + path.sep), "External or unsafe link.");
      } else {
        requireSafe(info.isFile(), "Special file.");
      }
      children.push({ file, ino: info.ino, mtime: info.mtimeMs });
    }
  }
  return { folder, ino, children };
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

function main() {
  const args = process.argv.slice(2);
  const apply = args.includes("--apply");
  const requested = new Set(args.filter((arg) => arg !== "--apply"));
  requireSafe(!apply || requested.size, "--apply requires an explicit list of disposable directories.");
  const root = realpathSync(process.cwd());
  checkWorktree(root);
  const device = lstatSync(root).dev;
  console.log(apply ? "Cleaning" : "Preview only", root);
  const plans = [];
  for (const relative of requested.size ? requested : generated) {
    const tree = plan(root, relative, device);
    if (!tree) continue;
    console.log("Eligible", relative);
    plans.push(tree);
  }
  if (!plans.length) console.log("No generated directories found.");
  if (apply && plans.length) {
    checkWorktree(root);
    for (const tree of plans) {
      removeInventory(tree, device);
      console.log("Removed", path.relative(root, tree.folder));
    }
  }
}

try {
  main();
} catch (error) {
  console.error("Cleanup stopped.", error.message);
  process.exitCode = 1;
}
