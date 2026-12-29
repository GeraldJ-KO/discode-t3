"""Export an offline Discode backup and stage native history for T3 migrations."""

import argparse
import hashlib
import json
import os
import shutil
import sqlite3
import stat
import tempfile
from collections import Counter, defaultdict
from contextlib import closing
from html import escape
from pathlib import Path

# IDs are positional. Refuse preview histories, missing steps and mixed ledgers.
COMMON = """
OrchestrationEvents OrchestrationCommandReceipts CheckpointDiffBlobs ProviderSessionRuntime
Projections ProjectionThreadSessionRuntimeModeColumns ProjectionThreadMessageAttachments
ProjectionThreadActivitySequence ProviderSessionRuntimeMode ProjectionThreadsRuntimeMode
OrchestrationThreadCreatedRuntimeMode ProjectionThreadsInteractionMode ProjectionThreadProposedPlans
ProjectionThreadProposedPlanImplementation ProjectionTurnsSourceProposedPlan
CanonicalizeModelSelections ProjectionThreadsArchivedAt ProjectionThreadsArchivedAtIndex
ProjectionSnapshotLookupIndexes AuthAccessManagement AuthSessionClientMetadata
AuthSessionLastConnectedAt ProjectionThreadShellSummary BackfillProjectionThreadShellSummary
CleanupInvalidProjectionPendingApprovals CanonicalizeModelSelectionOptions
ProviderSessionRuntimeInstanceId ProjectionThreadSessionInstanceId ProjectionThreadDetailOrderingIndexes
ProjectionThreadShellArchiveIndexes AuthAuthorizationScopes AuthPairingProofKeyThumbprint
ProjectionThreadsSettled ProjectionThreadsSnoozed ProjectionThreadTitleRegeneration
ProjectionThreadsPinned ProjectionTurnsKeysetIndex ProjectionThreadsPinOrderKey
ProjectionProjectsDefaultThreadEnvMode ProjectionProjectFaviconPath AuthSessionClientConnection
ProjectionThreadLinkedPullRequest ProjectionThreadsUnsettledAt ClearAutomaticProjectModelDefaults
ProjectionProjectsAutoPull RepairAutomaticSettlementTimestamps ProjectionProjectIcon
ProjectionThreadBranchPullRequest ProjectionThreadsActiveOrderKey ProjectionThreadPullRequests
ProjectionThreadMessageContext ProjectionThreadTitleState PullRequestFilesViewed
ProjectionThreadsAutoSettleDisabledAt OrchestrationV2 RemoveRedundantProjectionIndexes
ScheduledTaskWebhooks WebhookRelayDeliveries
""".split()
DISCODE = COMMON + ["ChatChannels", "ChatAvatars", "ChatMessageSearch"]
HUB = ["ChatChannels", "ChatAvatars", "HubMembers", "HubAgents", "HubInvites", "HubAgentPlatform"]

# Keep this list closed. An unknown table could contain credentials or indicate
# that another distribution has already migrated the backup.
NATIVE_TABLES = set("""
effect_sql_migrations orchestration_events orchestration_command_receipts
checkpoint_diff_blobs provider_session_runtime projection_projects projection_threads
projection_thread_messages projection_thread_activities projection_thread_sessions
projection_thread_proposed_plans projection_thread_pull_requests projection_turns
projection_pending_approvals projection_state pull_request_files_viewed
auth_pairing_links auth_sessions scheduled_tasks scheduled_task_webhook_deliveries
scheduled_task_webhook_relay_deliveries orchestration_v2_events orchestration_v2_command_receipts
orchestration_v2_effect_outbox orchestration_v2_turn_item_positions orchestration_v2_legacy_imports
orchestration_v2_thread_launch_workflows
""".split())
NATIVE_TABLES.update("orchestration_v2_projection_" + name for name in """
threads runs run_attempts nodes provider_sessions provider_threads provider_turns
runtime_requests messages plans turn_items checkpoint_scopes checkpoints context_handoffs
context_transfers metadata subagents provider_session_bindings
""".split())
CHAT_TABLES = {"chat_events", "chat_entities", "chat_avatars"}
HUB_TABLES = {"effect_sql_migrations", "hub_members", "hub_memberships", "hub_agents", "hub_invites"}
SEARCH_TABLES = {"chat_message_search" + suffix for suffix in
                 ("", "_data", "_idx", "_content", "_docsize", "_config")}
CLEAR = ("auth_sessions", "auth_pairing_links", "scheduled_task_webhook_deliveries",
         "scheduled_task_webhook_relay_deliveries", "scheduled_tasks")

# Never turn unfinished work into fake completions or let a new server resume it.
ACTIVE = {
    "orchestration_v2_effect_outbox": "status IN ('pending','running')",
    "orchestration_v2_projection_runs":
        "status NOT IN ('completed','interrupted','failed','cancelled','rolled_back')",
    "orchestration_v2_projection_runtime_requests": "status = 'pending'",
    "orchestration_v2_projection_turn_items":
        "type IN ('command_execution','dynamic_tool','subagent') "
        "AND status IN ('pending','running','waiting') "
        "AND NOT EXISTS (SELECT 1 FROM orchestration_v2_projection_runs AS run "
        "WHERE run.run_id = item.run_id AND run.status = 'rolled_back')",
    "orchestration_v2_projection_subagents":
        "status IN ('pending','running','waiting') "
        "AND NOT EXISTS (SELECT 1 FROM orchestration_v2_projection_runs AS run "
        "WHERE run.run_id = item.run_id AND run.status = 'rolled_back')",
    "orchestration_v2_projection_provider_threads":
        "status = 'active' OR json_array_length(payload_json, '$.pendingBackgroundTasks') > 0",
}


def check_schema(db, names, expected, triggers=()):
    if db.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
        raise ValueError("SQLite integrity check failed")
    if db.execute("PRAGMA foreign_key_check").fetchone():
        raise ValueError("SQLite foreign key check failed")
    ledger = db.execute(
        "SELECT migration_id, name FROM effect_sql_migrations ORDER BY migration_id"
    ).fetchall()
    if ledger != list(enumerate(names, 1)):
        raise ValueError("Unexpected migration names or IDs. See the supported ledgers in README.md")
    tables = {name for name, in db.execute(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT GLOB 'sqlite_*'"
    )}
    if tables != expected:
        raise ValueError(f"Unexpected schema. Check these tables: {sorted(tables ^ expected)}")
    extra = {name for name, in db.execute(
        "SELECT name FROM sqlite_master WHERE type IN ('trigger','view')"
    )}
    if extra != set(triggers):
        raise ValueError("Unexpected triggers or views")
    # The other two upstream collisions create tables covered by the allowlist.
    # Step 60 only creates indexes and would silently accept an existing name.
    if db.execute(
        "SELECT 1 FROM sqlite_master WHERE name IN ("
        "'orchestration_v2_projection_turn_items_user_message_idx',"
        "'orchestration_v2_projection_nodes_live_idx')"
    ).fetchone():
        raise ValueError("Unexpected upstream migration 60 indexes in legacy schema")
    return ledger


def history_counts(db):
    counts = {}
    for table in ("projection_projects", "projection_threads", "projection_thread_messages",
                  "orchestration_events", "orchestration_v2_projection_threads",
                  "orchestration_v2_projection_messages", "orchestration_v2_projection_turn_items"):
        counts[table] = db.execute(f"SELECT count(*) FROM {table}").fetchone()[0]
    return counts


def stage_home(db, home, counts):
    data = home / "userdata"
    data.mkdir(parents=True)
    with closing(sqlite3.connect(data / "statev2.sqlite")) as out:
        db.backup(out)
        out.execute("PRAGMA journal_mode=DELETE")
        out.execute("PRAGMA secure_delete=ON")
        with out:
            out.execute("BEGIN IMMEDIATE")
            # Dropping the FTS table also drops its SQLite-owned shadow tables.
            out.execute("DROP TABLE chat_message_search")
            for table in CHAT_TABLES:
                out.execute(f"DROP TABLE {table}")
            for table in CLEAR:
                out.execute(f"DELETE FROM {table}")
            out.execute("DELETE FROM effect_sql_migrations WHERE migration_id BETWEEN 59 AND 61")
        # Compact away discarded content before exposing the database to T3.
        out.execute("VACUUM")
        check_schema(out, COMMON, NATIVE_TABLES)
        if history_counts(out) != counts:
            raise ValueError("Native history counts changed during conversion")


def plain_entry(path, directory=False):
    info = path.lstat()
    valid = stat.S_ISDIR(info.st_mode) if directory else (
        stat.S_ISREG(info.st_mode) and info.st_nlink == 1
    )
    if not valid or getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT:
        raise ValueError(f"Expected a plain {'directory' if directory else 'file'}: {path}")


def input_paths(backup, output, hub):
    plain_entry(backup, directory=True)
    backup = backup.resolve(strict=True)
    if backup.name.lower() in {"userdata", "dev", ".discode-hub"} or backup in output.resolve().parents:
        raise ValueError("Use a separate backup directory and an unrelated new output directory")
    name = "hub.sqlite" if hub else "statev2.sqlite"
    if {entry.name for entry in backup.iterdir()} != {name, "attachments"}:
        raise ValueError(
            f"Backup must contain only {name} and attachments/. Never discard SQLite sidecars "
            "to pass this check. Make a fresh, standalone offline snapshot."
        )
    plain_entry(backup / name)
    plain_entry(backup / "attachments", directory=True)
    return backup / name, backup / "attachments"


def copy_files(source, target):
    target.mkdir()
    files = defaultdict(list)
    for path in source.iterdir():
        plain_entry(path)
        with path.open("rb") as src, (target / path.name).open("xb") as dst:
            shutil.copyfileobj(src, dst)
        files[path.stem].append(path.name)
    return files


def archive_chat(db, archive, files, hub):
    # Keep unbounded message bodies on disk. Only names and relationships
    # are needed to render groups and resolve work across environments.
    groups = defaultdict(dict)
    links = defaultdict(set)
    counts = Counter()
    missing = set()
    referenced = set()
    with (archive / "entities.jsonl").open("x", encoding="utf-8") as entities:
        for kind, key, parent, seq, payload in db.execute(
            "SELECT kind,id,parent_id,sequence,payload FROM chat_entities ORDER BY kind,parent_id,sequence,id"
        ):
            entity = json.loads(payload)
            value = entity["value"]
            if entity["kind"] != kind or value.get("id", key) != key:
                raise ValueError("Chat entity key mismatch")
            entities.write(json.dumps(dict(id=key, parentId=parent, sequence=seq, **entity)) + "\n")
            counts[kind] += 1
            if kind in ("server", "channel", "agent", "work"):
                groups[kind][key] = value
            if kind == "message" and value["channelId"] != parent:
                raise ValueError("Message channel mismatch")
            if kind in ("binding", "assignment", "work"):
                thread = value.get("threadId") or value.get("preparationThreadId")
                if thread:
                    work = key if kind == "work" else value.get("workItemId")
                    links[value["channelId"]].add((work or "", value.get("agentId") or "", thread))
            for attachment in value.get("attachments", []):
                attachment_id = attachment["id"]
                referenced.update(files.get(attachment_id, []))
                if attachment_id not in files:
                    missing.add(attachment_id)

    channel_ids = set(groups["channel"]) | set(links)
    channel_ids.update(key for key, in db.execute(
        "SELECT DISTINCT parent_id FROM chat_entities WHERE kind='message'"
    ))
    channels = []
    with (archive / "index.html").open("x", encoding="utf-8") as html:
        html.write("""<!doctype html><html lang="en"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>Discode history</title><style>body{font:16px/1.5 system-ui;max-width:60rem;margin:auto;
padding:2rem;overflow-wrap:anywhere}article{border-top:1px solid #aaa;padding:1rem 0}
pre{white-space:pre-wrap;font:inherit}small{display:block}</style><body>
<h1>Discode history</h1><p>Use Find to search all channels. Includes deleted messages.</p>""")
        for index, key in enumerate(sorted(channel_ids)):
            channel = groups["channel"].get(key, {})
            server = groups["server"].get(channel.get("serverId"), {})
            parent = groups["channel"].get(channel.get("parentChannelId"), {})
            label = " / ".join(filter(None, [server.get("name"), parent.get("name"),
                                             channel.get("name", key)]))
            html.write(f'<div><a href="#c{index}">{escape(label)}</a></div>')
            channels.append(dict(channelId=key, label=label, messages=0, deleted=0, threads=[]))
        for index, channel in enumerate(channels):
            key = channel["channelId"]
            html.write(f'<h2 id="c{index}">{escape(channel["label"])}</h2><small>{escape(key)}</small>')
            for work, agent, thread in sorted(links[key]):
                row = None if hub else db.execute(
                    "SELECT title,project_id FROM orchestration_v2_projection_threads WHERE thread_id=?",
                    (thread,),
                ).fetchone()
                title = row[0] if row else "No local thread in this backup"
                name = groups["agent"].get(agent, {}).get("name", agent)
                task = groups["work"].get(work, {}).get("title", work)
                channel["threads"].append(dict(threadId=thread, workItemId=work or None,
                                               agentId=agent or None,
                                               agentName=groups["agent"].get(agent, {}).get("name") or None,
                                               title=row[0] if row else None,
                                               projectId=row[1] if row else None))
                line = " / ".join(filter(None, (task, name, title, thread)))
                html.write(f"<p>{escape(line)}</p>")
            for payload, in db.execute(
                "SELECT payload FROM chat_entities WHERE kind='message' AND parent_id=? "
                "ORDER BY sequence,id", (key,),
            ):
                msg = json.loads(payload)["value"]
                channel["messages"] += 1
                meta = [msg["createdAt"], msg["id"]]
                if msg.get("deletedAt"):
                    channel["deleted"] += 1
                    meta.append("Deleted " + msg["deletedAt"])
                if msg.get("replyToMessageId"):
                    meta.append("Reply to " + msg["replyToMessageId"])
                html.write(f'<article><b>{escape(msg["authorName"])}</b>'
                           f'<small>{escape(" · ".join(meta))}</small><pre>{escape(msg["content"])}</pre>')
                for item in msg.get("attachments", []):
                    paths = files.get(item["id"], [])
                    location = ", ".join("attachments/" + name for name in paths) or "Missing"
                    html.write(f'<small>{escape(item["name"])} — {escape(location)}</small>')
                html.write("</article>")
        html.write("</body></html>")
    if sum(channel["messages"] for channel in channels) != counts["message"]:
        raise ValueError("Message totals do not match")
    return dict(entityCounts=counts, channels=channels, messages=counts["message"],
                deletedMessages=sum(c["deleted"] for c in channels),
                missingChatAttachmentIds=sorted(missing)), referenced


def missing_message_files(db, files):
    missing = set()
    for query in (
        "SELECT attachments_json FROM projection_thread_messages WHERE attachments_json IS NOT NULL",
        "SELECT json_extract(payload_json,'$.attachments') FROM orchestration_v2_projection_messages",
    ):
        for payload, in db.execute(query):
            if payload:
                for item in json.loads(payload) or []:
                    if item["id"] not in files:
                        missing.add(item["id"])
    return sorted(missing)


def convert(backup, output, hub):
    database, attachments = input_paths(backup, output, hub)
    output.mkdir(mode=0o700)  # Exclusive, including on reruns. Never clean a user directory.
    with tempfile.TemporaryDirectory(dir=output) as scratch, closing(
        sqlite3.connect(database.as_uri() + "?mode=ro&immutable=1", uri=True)
    ) as db:
        stage = Path(scratch)
        archive = stage / "archive"
        archive.mkdir()
        if hub:
            ledger = check_schema(db, HUB, HUB_TABLES | CHAT_TABLES)
        else:
            ledger = check_schema(
                db, DISCODE, NATIVE_TABLES | CHAT_TABLES | SEARCH_TABLES,
                ["chat_message_search_insert", "chat_message_search_update", "chat_message_search_delete"],
            )
        report = dict(sourceLedger=ledger, source=database.name)
        busy = {}
        if not hub:
            report["nativeCounts"] = history_counts(db)
            for table, condition in ACTIVE.items():
                count = db.execute(f"SELECT count(*) FROM {table} AS item WHERE {condition}").fetchone()[0]
                if count:
                    busy[table] = count
            report["activeWork"] = busy

        home = stage / "home"
        make_home = not hub and not busy
        if make_home:
            stage_home(db, home, report["nativeCounts"])
            report["homeLedgerHead"] = len(COMMON)
            report["clearedRows"] = {
                table: db.execute(f"SELECT count(*) FROM {table}").fetchone()[0] for table in CLEAR
            }

        # In archive-only mode keep all backed-up files. Otherwise keep an independent
        # copy of chat attachments so T3 cleanup cannot invalidate the offline archive.
        directory = (home / "userdata" if make_home else archive) / "attachments"
        files = copy_files(attachments, directory)
        report["attachmentFiles"] = sum(map(len, files.values()))
        if not hub:
            report["missingNativeMessageAttachmentIds"] = missing_message_files(db, files)
        report["chat"], referenced = archive_chat(db, archive, files, hub)
        # Bind the two files users select in the desktop archive reader.
        digest = hashlib.sha256()
        with (archive / "entities.jsonl").open("rb") as stream:
            for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                digest.update(chunk)
        report["entitiesSha256"] = digest.hexdigest()
        if make_home:
            (archive / "attachments").mkdir()
            for name in referenced:
                shutil.copyfile(directory / name, archive / "attachments" / name)
        report["homeCreated"] = make_home
        manifest = stage / "manifest.json"
        manifest.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
        archive.rename(output / "archive")
        if make_home:
            home.rename(output / "home")
        manifest.rename(output / "manifest.json")
    return report


def choose_backup():
    from tkinter import Tk, filedialog, messagebox

    root = Tk()
    root.withdraw()
    if not messagebox.askokcancel(
        "Discode offline conversion",
        "Use a standalone offline backup folder with just statev2.sqlite or hub.sqlite "
        "and attachments. Never use a running installation or omit a WAL file. "
        "The export includes deleted posts. Keep it private.",
    ):
        raise SystemExit("Cancelled")
    backup = filedialog.askdirectory(title="Choose the prepared offline backup", mustexist=True)
    if not backup:
        raise SystemExit("Cancelled")
    output = filedialog.asksaveasfilename(title="Name a NEW output directory", initialfile="discode-export")
    if not output:
        raise SystemExit("Cancelled")
    root.destroy()
    return Path(backup), Path(output), (Path(backup) / "hub.sqlite").is_file()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--offline-backup", type=Path,
                        help="Dedicated copy with standalone SQLite file and attachments/ only")
    parser.add_argument("--output", type=Path, help="New private directory")
    parser.add_argument("--choose", action="store_true", help="Pick a backup and output using Tk dialogs")
    parser.add_argument("--hub", action="store_true", help="Export a separate hub.sqlite archive only")
    args = parser.parse_args()
    os.umask(0o077)
    if args.choose:
        if args.offline_backup or args.output or args.hub:
            parser.error("Use --choose by itself")
        args.offline_backup, args.output, args.hub = choose_backup()
    if not args.offline_backup or not args.output:
        parser.error("Provide --offline-backup and --output, or use --choose")
    try:
        report = convert(args.offline_backup, args.output.absolute(), args.hub)
    except (OSError, sqlite3.Error, ValueError, TypeError, KeyError) as error:
        parser.exit(1, f"Conversion stopped. Do not use partial output. {error}\n")
    print(f"Archived {report['chat']['messages']} channel messages in {args.output}.")
    print("Review manifest.json. In History, select it and archive/entities.jsonl to view posts.")
    if report.get("activeWork"):
        parser.exit(2, "Archive only. Found unfinished work. No T3 home was created.\n")
    if report["chat"]["missingChatAttachmentIds"] or report.get("missingNativeMessageAttachmentIds"):
        print("Warning: some attachment IDs have no matching file. See manifest.json.")
    if report["homeCreated"]:
        print("Staged home at migration 58. T3 still needs to run its own migrations.")


if __name__ == "__main__":
    main()
