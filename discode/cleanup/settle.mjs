// Single-file host tool. The frontend installs this source in <T3 home>/discode-tools.
import { execFileSync } from "node:child_process";
import {
  lstatSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmdirSync, unlinkSync,
} from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const tools = path.dirname(fileURLToPath(import.meta.url));
const home = path.basename(tools) === "discode-tools" ? path.dirname(tools)
  : process.env.T3CODE_HOME || path.join(homedir(), ".t3");
const generated = new Set(["node_modules", ".next", ".nuxt", ".turbo", ".vite", ".parcel-cache",
  ".nextjs", ".svelte-kit", ".angular", ".gradle", ".pytest_cache", "__pycache__", "dist", "build",
  "target", "coverage"]);
const privateNames = new Set([
  ".git", ".gitignore", ".gitattributes", ".gitmodules", ".hg", ".svn", ".jj", ".t3", ".discode",
  ".discode-posts", ".discode-receipts", ".codex", ".claude", ".cursor", ".opencode", ".vscode", ".idea",
  ".ssh", ".aws", ".gnupg", ".kube", ".docker", ".azure", ".config", ".npmrc", ".netrc", ".pypirc",
  ".yarnrc", ".yarnrc.yml", "auth.json", ".git-credentials", ".htpasswd", ".terraform", ".vault",
  "userdata", "backups", "uploads", ".venv", "venv", ".local", ".yarn", ".pnpm-store",
  ".npm", ".cargo", ".certs", ".auth", "wallet.dat", ".gitconfig",
]);

function protectedName(name) {
  return privateNames.has(name.toLowerCase()) || /[\u0000-\u001f\u007f\uFFFD]/.test(name) ||
    /^(?:\.env|id_(?:rsa|dsa|ecdsa|ed25519))/i.test(name) ||
    /(?:^|[._-])(?:secrets?|credentials?|tokens?|passwords?|private[-_]?key|api[-_]?key)(?:$|[._-])/i.test(name) ||
    /\.(?:pem|key|ppk|p12|pfx|jks|keystore|kdbx|sqlite3?|db|db3|sql|dump|bak|tfstate|ovpn|gpg|age|mdb|accdb|rdb|keychain|der|crt|cer)(?:$|[-.])/i.test(name);
}
function privateData(name) {
  return /^(?:data|documents|archives|downloads|photos|personal|private|local)$/i.test(name) ||
    /\.(?:csv|parquet|xlsx?|docx?|pdf|tar|tgz|zip|7z|rar|pst|mbox)$/i.test(name);
}

function ensure(condition, message) {
  if (!condition) throw new Error(message);
}
function inside(parent, child) {
  const rel = path.relative(parent, child);
  return rel !== "" && rel !== ".." && !rel.startsWith(".." + path.sep) && !path.isAbsolute(rel);
}
function plainDirectory(dir) {
  return lstatSync(dir).isDirectory() && realpathSync(dir) === dir;
}
function size(bytes) {
  return (bytes / 1048576).toFixed(2) + " MiB";
}
function git(root, args, input) {
  let result;
  try {
    result = execFileSync("git", [
      "--no-optional-locks", "--no-replace-objects", "-c", "core.fsmonitor=false", ...args,
    ], {
      cwd: root, encoding: "utf8", windowsHide: true, timeout: 60000,
      maxBuffer: 32 * 1024 * 1024, input, stdio: ["pipe", "pipe", "pipe"],
    });
  } catch (error) {
    if (args[0] === "check-ignore" && error.status === 1) return "";
    if (args[0] === "merge-base") throw new Error("Cannot verify a full merge. Keeping branch.");
    throw new Error("Git " + args[0] + " failed. Check status, file locks and Git configuration.");
  }
  ensure(!result.includes("\uFFFD"), "Git returned an ambiguous filename.");
  return result.replace(/\r?\n$/, "");
}

function parse(args) {
  const options = new Set(args);
  const take = (name) => options.delete("--" + name);
  const bulk = take("preview-project");
  const apply = take("apply");
  const recursive = take("recursive");
  const broad = take("repo-ignored");
  const purge = take("purge-worktree");
  const drop = take("delete-merged-branch");
  const roots = [path.join(home, "worktrees")];
  let base, prefix;
  for (const arg of options) {
    if (arg.startsWith("--managed-root=")) roots.push(arg.slice(15));
    else if (arg.startsWith("--base=")) base = arg.slice(7);
    else if (arg.startsWith("--prefix=")) prefix = arg.slice(9);
    else continue;
    options.delete(arg);
  }
  ensure(!bulk || !apply, "Project-wide previews cannot delete files.");
  ensure(!broad || (!recursive && !options.size), "Choose ignored paths or generated folders.");
  ensure(drop ? purge && base && prefix : base === undefined && prefix === undefined,
    "Branch removal requires --purge-worktree, --base and --prefix.");
  ensure(!apply || purge || broad || options.size, "Name the disposable directories explicitly.");
  for (const relative of options) {
    const parts = relative.split("/");
    ensure(generated.has(parts.pop()) && (!recursive || !parts.length) &&
      parts.every((s) => /^[a-zA-Z0-9_@-][a-zA-Z0-9_.@-]*$/.test(s) &&
        !s.endsWith(".") && !generated.has(s) && !protectedName(s)), "Invalid output selection.");
  }
  const managed = roots.map((dir) => dir.startsWith("~/") ? path.join(homedir(), dir.slice(2)) : dir)
    .filter((dir) => path.isAbsolute(dir) && lstatSync(dir, { throwIfNoEntry: false }))
    .map((dir) => realpathSync(dir)).filter((dir) => path.dirname(dir) !== dir && dir !== homedir());
  ensure(managed.length, "No managed worktree root found. Check T3's worktree location.");
  return { bulk, apply, recursive, broad, purge, drop, base, prefix, managed,
    requested: options.size || purge || broad ? options : generated };
}

function registrations(project) {
  return git(project, ["worktree", "list", "--porcelain", "-z"]).split("\0\0").slice(1)
    .filter(Boolean).map((record) => {
      const [location, ...fields] = record.split("\0");
      ensure(location.startsWith("worktree "), "Unknown Git worktree record.");
      return { root: path.resolve(location.slice(9)), fields };
    });
}
function checkGit(project, root, config, expected) {
  ensure(config.managed.some((dir) => inside(dir, root)) && plainDirectory(root) &&
    !inside(root, project) && project !== root, "Not a managed linked worktree.");
  const registered = registrations(project);
  const fields = registered.find((entry) => entry.root === root)?.fields;
  ensure(fields && !fields.some((s) => /^(locked|prunable)( |$)/.test(s)), "Locked or unknown worktree.");
  const branch = git(root, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
  const tip = git(root, ["rev-parse", "--verify", "HEAD"]);
  ensure(registered.filter((entry) => entry.fields.includes("branch refs/heads/" + branch)).length === 1 &&
    fields.includes("branch refs/heads/" + branch) && fields.includes("HEAD " + tip) &&
    (!expected || (branch === expected.branch && tip === expected.tip)), "Branch or commit changed.");
  const common = realpathSync(git(project, ["rev-parse", "--absolute-git-dir"]));
  const admin = realpathSync(git(root, ["rev-parse", "--absolute-git-dir"]));
  ensure(path.dirname(admin) === path.join(common, "worktrees") &&
    lstatSync(path.join(root, ".git")).isFile() &&
    path.resolve(admin, readFileSync(path.join(admin, "gitdir"), "utf8").replace(/\r?\n$/, "")) ===
      path.join(root, ".git") &&
    realpathSync(git(root, ["rev-parse", "--show-toplevel"])) === root, "Repository ownership mismatch.");
  for (const file of ["MERGE_HEAD", "REBASE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD",
    "BISECT_LOG", "rebase-merge", "rebase-apply", "sequencer", "index.lock", "locked"]) {
    ensure(!lstatSync(path.join(admin, file), { throwIfNoEntry: false }), "Git operation in progress.");
  }
  ensure(!git(root, ["status", "--porcelain=v1", "-z", "--untracked-files=normal",
    "--ignore-submodules=none"]), "Save tracked changes and untracked files first.");
  return { branch, tip };
}

// The CLI confirms the selected running host. Its project list omits local
// subagents, so independently require exclusive ownership in the live projection.
function owner(project, root, branch) {
  const id = process.env.T3CODE_THREAD_ID;
  ensure(id && /^[a-zA-Z0-9_][a-zA-Z0-9_:.-]*$/.test(id), "Missing or unsupported T3 thread ID.");
  const windows = process.platform === "win32";
  const args = ["thread", "show", id, "--messages", "0", "--json"];
  let thread;
  try {
    const command = windows ? path.join(process.env.SystemRoot, "System32", "cmd.exe") : "t3";
    const output = execFileSync(command, windows ? ["/d", "/c", "t3", ...args] : args, {
      cwd: project, encoding: "utf8", windowsHide: true, timeout: 15000,
      env: { ...process.env, T3CODE_HOME: home, NoDefaultCurrentDirectoryInExePath: "1" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    thread = JSON.parse(output).thread;
  } catch { throw new Error("Check t3 CLI access to the selected host."); }
  ensure(thread?.threadId === id && thread.worktreePath && realpathSync(thread.worktreePath) === root &&
    thread.branch === branch && thread.settled && thread.settledAt && !thread.archived && !thread.movedTo &&
    thread.activeRunId === null && !thread.blockedOnThreadWait && !thread.pendingBackgroundTasks?.length &&
    thread.pendingRequestCount === 0 &&
    ["idle", "completed", "interrupted", "cancelled", "failed", "rolled_back"].includes(thread.status),
    "The owning thread must be settled, idle and on the same branch.");
  return thread;
}

function guard(db, project, root, branch, thread) {
  // Match T3's indexed worktree key. Query only ownership and activity metadata.
  const owners = db.prepare([
    "SELECT t.thread_id AS id, t.project_id AS project, t.archived_at AS archived,",
    "p.workspace_root AS workspace, json_extract(t.payload_json,'$.branch') AS branch,",
    "json_extract(t.payload_json,'$.settledAt') AS stamp,",
    "json_extract(t.payload_json,'$.settledOverride') AS state",
    "FROM orchestration_v2_projection_threads t LEFT JOIN projection_projects p ON t.project_id=p.project_id AND p.deleted_at IS NULL",
    "WHERE t.deleted_at IS NULL AND CASE WHEN json_valid(t.payload_json)",
    "THEN lower(rtrim(replace(trim(json_extract(t.payload_json,'$.worktreePath')), '\\', '/'), '/')) END",
    "= lower(?) LIMIT 2",
  ].join(" "));
  const busy = db.prepare([
    "SELECT",
    "EXISTS (SELECT 1 FROM orchestration_v2_effect_outbox WHERE thread_id=$id AND status IN ('pending','running'))",
    "OR EXISTS (SELECT 1 FROM orchestration_v2_projection_runs WHERE thread_id=$id",
    "AND status NOT IN ('completed','interrupted','failed','cancelled','rolled_back'))",
    "OR EXISTS (SELECT 1 FROM orchestration_v2_projection_runtime_requests WHERE thread_id=$id AND status='pending')",
    "OR EXISTS (SELECT 1 FROM orchestration_v2_projection_provider_threads WHERE thread_id=$id",
    "AND (status='active' OR json_array_length(payload_json,'$.pendingBackgroundTasks')>0))",
    "OR EXISTS (SELECT 1 FROM orchestration_v2_projection_subagents WHERE thread_id=$id",
    "AND status IN ('pending','running','waiting'))",
    "OR EXISTS (SELECT 1 FROM orchestration_v2_projection_turn_items WHERE thread_id=$id",
    "AND type IN ('command_execution','dynamic_tool','subagent') AND status IN ('pending','running','waiting'))",
    "OR EXISTS (SELECT 1 FROM projection_projects WHERE deleted_at IS NULL AND",
    "instr(lower(replace(workspace_root, '\\','/')) || '/', lower($root) || '/')=1)",
    "OR EXISTS (SELECT 1 FROM scheduled_tasks WHERE enabled=1 AND (thread_id=$id OR",
    "lower(replace(json_extract(workspace_strategy_json,'$.worktreePath'), '\\','/'))=lower($root))) AS busy",
  ].join(" "));
  const key = root.replaceAll("\\", "/");
  return () => {
    const rows = owners.all(key);
    const row = rows[0];
    ensure(rows.length === 1 && row.workspace && row.id === thread.threadId && row.project === thread.projectId &&
      !row.archived && row.state === "settled" && Date.parse(row.stamp) === Date.parse(thread.settledAt) &&
      row.branch === branch && realpathSync(row.workspace) === project,
      "Shared, reopened or mismatched worktree. No further cleanup.");
    ensure(busy.get({ $id: row.id, $root: key }).busy === 0, "Pending work or enabled schedule.");
  };
}

// Ask Git for compact ignored paths at every package depth. A directory
// reported solely because its contents are ignored still needs its own rule.
function ignored(root, config) {
  const list = git(root, ["ls-files", "-z", "--others", "--ignored", "--directory",
    config.broad ? "--exclude-per-directory=.gitignore" : "--exclude-standard"]);
  const candidates = new Set();
  for (const item of list.split("\0")) {
    if (!item) continue;
    const dir = item.endsWith("/");
    const relative = dir ? item.slice(0, -1) : item;
    const parts = relative.split("/");
    if (!config.broad && (!dir || !config.requested.has(config.recursive ? parts.at(-1) : relative))) continue;
    if (parts.some((part) => !part || part === "." || part === ".." || /[\\:]/.test(part) ||
      protectedName(part) || (config.broad && privateData(part)))) continue;
    candidates.add(relative);
  }
  if (!candidates.size) return [];
  const matches = git(root, ["check-ignore", "-z", "--verbose", "--stdin"],
    [...candidates].join("\0") + "\0").split("\0");
  const tracked = new Set(git(root, ["ls-files", "-z", "--cached"]).split("\0"));
  const reserved = new Set(tracked);
  for (const file of tracked) {
    for (let i = file.indexOf("/"); i > 0; i = file.indexOf("/", i + 1)) reserved.add(file.slice(0, i));
  }
  const result = [];
  for (let i = 0; i + 3 < matches.length; i += 4) {
    const source = matches[i], pattern = matches[i + 2], relative = matches[i + 3];
    if (!candidates.has(relative) || pattern.startsWith("!") || reserved.has(relative)) continue;
    if (config.broad && (path.basename(source) !== ".gitignore" || !tracked.has(source) ||
      !lstatSync(path.join(root, source)).isFile())) continue;
    const file = path.resolve(root, relative);
    ensure(inside(root, file), "Output escaped the worktree.");
    let parent = path.dirname(file);
    while (parent !== root) {
      ensure(plainDirectory(parent) && lstatSync(parent).dev === lstatSync(root).dev &&
        !lstatSync(path.join(parent, ".git"), { throwIfNoEntry: false }),
        "Linked directory or repository boundary.");
      parent = path.dirname(parent);
    }
    const info = lstatSync(file);
    if (info.isSymbolicLink() || (!config.broad && !info.isDirectory())) continue;
    result.push({ relative, file });
  }
  return result;
}

function inspect(file, device, packages, stats) {
  const name = path.basename(file);
  if (protectedName(name)) return null;
  if (stats.broad && privateData(name)) return null;
  const info = lstatSync(file);
  if (info.dev !== device) return null;
  const item = { file, ino: info.ino, mtime: info.mtimeMs, bytes: 0, whole: true };
  if (info.isSymbolicLink()) {
    // Only unlink package-manager links that resolve within this checkout.
    // Never descend through one, including a Windows junction.
    if (!packages || !inside(packages, path.resolve(path.dirname(file), readlinkSync(file)))) return null;
    try {
      if (!inside(packages, realpathSync(file))) return null;
    } catch { return null; }
    return item;
  }
  if (info.isFile()) {
    if (info.nlink === 1) item.bytes = info.size;
    return item;
  }
  if (!info.isDirectory() || !plainDirectory(file)) return null;
  const entries = readdirSync(file);
  if (entries.some((entry) => /^(\.git|\.hg|\.svn|\.jj)$/i.test(entry)) ||
    (entries.includes("HEAD") && entries.includes("objects"))) return null;
  item.children = [];
  for (const entry of entries) {
    const child = inspect(path.join(file, entry), device, packages, stats);
    if (!child) stats.kept++;
    if (!child?.whole) item.whole = false;
    if (child) {
      if (stats.apply) item.children.push(child);
      item.bytes += child.bytes;
    }
  }
  return item;
}

function scan(root, config) {
  const device = lstatSync(root).dev;
  const stats = { bytes: 0, kept: 0, apply: config.apply, broad: config.broad };
  const targets = [];
  for (const { relative, file } of ignored(root, config)) {
    const packages = !config.broad && path.basename(file) === "node_modules" ? root : null;
    const item = inspect(file, device, packages, stats);
    if (!item) {
      stats.kept++;
      continue;
    }
    stats.bytes += item.bytes;
    targets.push({ relative, item });
  }
  return { device, targets, ...stats };
}

function remove(item, device, check) {
  check();
  const { file, children, whole } = item;
  const info = lstatSync(file);
  ensure(info.dev === device && info.ino === item.ino && info.mtimeMs === item.mtime,
    "Entry changed after inspection.");
  if (!children) {
    ensure(!info.isDirectory(), "Unexpected replacement directory.");
    unlinkSync(file);
    return;
  }
  ensure(plainDirectory(file), "Linked directory during cleanup.");
  for (const child of children) remove(child, device, check);
  if (whole) rmdirSync(file);
}

function checkCheckout(root, plan) {
  // Include ignored paths too. Git worktree remove can discard ignored files.
  ensure(!plan.kept, "Protected files must stay in this checkout.");
  const permitted = new Set(plan.targets.map(({ relative }) => relative));
  const others = git(root, ["ls-files", "-z", "--others", "--directory"]).split("\0");
  ensure(others.every((entry) => !entry || permitted.has(entry.replace(/\/$/, ""))),
    "Other local or ignored files must stay in this checkout.");
  const index = git(root, ["ls-files", "-z", "-v", "--stage"]).split("\0");
  ensure(index.every((entry) => !entry || /^H 100(?:644|755) [0-9a-f]+ 0\t/.test(entry)),
    "Keep checkouts with submodules, symlinks, skipped files or unresolved entries.");
}

function checkMerged(project, { branch, tip }, { base, prefix }) {
  ensure(/^[A-Za-z0-9_][A-Za-z0-9_-]*\/$/.test(prefix) && branch.startsWith(prefix) &&
    !/^(main|master|production|develop|release|stable|trunk)\//i.test(branch),
    "Use a dedicated disposable branch prefix such as t3/.");
  ensure(/^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(base) &&
    git(project, ["symbolic-ref", "--quiet", "HEAD"]) === "refs/heads/" + base,
    "The base branch must be checked out in the main project.");
  const defaults = git(project, ["for-each-ref", "--format=%(symref)", "refs/remotes"])
    .split("\n").filter(Boolean).map((ref) => ref.split("/").slice(3).join("/"));
  ensure(!defaults.includes(branch) && (defaults.length ? defaults.every((name) => name === base) : /^(main|master)$/.test(base)),
    "Cannot verify the default base branch.");
  const ref = "refs/heads/" + branch;
  ensure(git(project, ["rev-parse", "--verify", ref]) === tip, "Branch changed during cleanup.");
  git(project, ["merge-base", "--is-ancestor", tip, "refs/heads/" + base]);
  const upstream = git(project, ["for-each-ref", "--format=%(upstream)", ref]);
  if (upstream) git(project, ["merge-base", "--is-ancestor", tip, upstream]);
}

async function apply(project, root, checkout, config, plan) {
  const thread = owner(project, root, checkout.branch);
  const database = path.join(home, "userdata", "statev2.sqlite");
  ensure(lstatSync(database).isFile(), "Cannot verify host database.");
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(database, { readOnly: true, allowExtension: false });
  try {
    db.exec("PRAGMA query_only=ON");
    const verify = guard(db, project, root, checkout.branch, thread);
    const refresh = () => {
      checkGit(project, root, config, checkout);
      verify();
    };
    refresh();
    // The CLI call may have taken seconds. Verify ignore rules and ownership
    // again before removing only the exact entries in the inventory.
    const allowed = new Set(ignored(root, config).map((entry) => entry.relative));
    ensure(plan.targets.every(({ relative }) => allowed.has(relative)), "Ignore rules changed.");
    if (config.drop) checkMerged(project, checkout, config);
    let count = 0, last = 0, lastGit = Date.now();
    const check = () => {
      if (Date.now() - lastGit > 15000) {
        refresh();
        lastGit = Date.now();
      }
      if (++count % 1024 === 0 || Date.now() - last > 500) {
        verify();
        last = Date.now();
      }
    };
    for (const { item } of plan.targets) {
      ensure(plainDirectory(path.dirname(item.file)), "Output parent changed.");
      remove(item, plan.device, check);
    }
    if (!config.purge) return;
    refresh();
    checkCheckout(root, { kept: 0, targets: [] });
    if (config.drop) checkMerged(project, checkout, config);
    verify();
    process.chdir(project);
    git(project, ["worktree", "remove", "--", root]);
    console.log("Removed linked checkout. Local branch still exists.", checkout.branch);
    if (config.drop) {
      checkMerged(project, checkout, config);
      verify();
      git(project, ["branch", "-d", "--", checkout.branch]);
      console.log("Deleted merged local branch", checkout.branch, "at", checkout.tip);
    }
  } finally {
    db.close();
  }
}

async function processTree(project, root, config) {
  const checkout = checkGit(project, root, config);
  const plan = scan(root, config);
  for (const { relative, item } of plan.targets) {
    console.log(" ", JSON.stringify(relative), size(item.bytes), item.whole ? "" : "(partial)");
  }
  console.log(plan.targets.length, "targets,", size(plan.bytes), "excluding shared files.",
    plan.kept, "protected entries retained inside selected outputs.");
  if (config.purge) {
    checkCheckout(root, plan);
    if (config.drop) checkMerged(project, checkout, config);
    console.log("Remove checkout at", checkout.tip, config.drop ? "and delete" : "and keep", checkout.branch);
  }
  if (config.apply && (plan.targets.length || config.purge)) {
    await apply(project, root, checkout, config, plan);
    console.log("Cleanup completed.");
  }
  return plan.bytes;
}

async function main() {
  ensure(!Object.keys(process.env).some((name) => /^GIT_(DIR|WORK_TREE|COMMON_DIR|INDEX_FILE)$/i.test(name)),
    "Remove Git path overrides first.");
  const config = parse(process.argv.slice(2));
  ensure(process.env.T3CODE_PROJECT_ROOT, "Missing T3 project context.");
  const project = realpathSync(process.env.T3CODE_PROJECT_ROOT);
  ensure(realpathSync(git(project, ["rev-parse", "--show-toplevel"])) === project,
    "Run in a single-repository T3 project.");
  if (config.bulk) {
    let bytes = 0, skipped = 0, inspected = 0;
    for (const { root } of registrations(project)) {
      console.log("Preview", JSON.stringify(root));
      try {
        bytes += await processTree(project, root, config);
        inspected++;
      } catch (error) {
        skipped++;
        console.log("Skipped", error.message);
      }
    }
    console.log("Preview only.", inspected, "inspected,", skipped, "skipped.", size(bytes),
      "of eligible output before host idle checks.");
    return;
  }
  const root = realpathSync(process.cwd());
  const worktree = process.env.T3CODE_WORKTREE_PATH;
  ensure(worktree && path.resolve(worktree) === root, "Open a T3 linked worktree.");
  console.log(config.apply ? "Checking before cleanup" : "Preview only", root);
  await processTree(project, root, config);
}

try {
  await main();
} catch (error) {
  console.error("Cleanup stopped.", error.message);
  process.exitCode = 1;
}
