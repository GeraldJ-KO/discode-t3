# Move history from legacy Discode

`convert.py` prepares **one new T3 home per idle server backup** and a separate, searchable channel archive. It never starts T3 or contacts a provider. It cannot merge databases. Treat this as an unverified migration until you have checked a disposable copy with your T3 build.

**Keep the original installation and a complete offline backup.** The archive includes the text of soft-deleted messages, private prompts and agent instructions. Native events can contain secrets, local paths, scripts and provider session identifiers. Store inputs and outputs on private local storage outside this repository. Never publish them.

## Prepare a backup

1. Finish or cancel open work, including queues, background commands and approvals. Stop the legacy server, desktop app and anything that can restart them. Back up each environment separately, including WSL and remote hosts. For shared channels, the hub operator must also back up the hub.
2. Preserve the entire old home, including SQLite sidecars, attachments, settings and secrets, for rollback. Back up projects, worktrees, Git refs and provider data separately. Keep this master backup untouched.
3. In a **separate, new directory**, put a standalone copy of `userdata/statev2.sqlite` from the backup and a copy of the flat `userdata/attachments/` directory. Those must be the only two entries. Use an empty `attachments/` only if there are no files. Use regular files. Links, subdirectories inside attachments, and live directory names such as `userdata` are rejected.
4. If a WAL, SHM or journal exists, **never omit or delete it** to meet the input format. Make a working duplicate of the full stopped backup with the matching sidecars. From that duplicate, use SQLite's backup facility to create a fresh standalone snapshot in the new directory. For example, from the duplicate's `userdata` folder, with a new empty sibling folder named `offline`, run `sqlite3 statev2.sqlite ".backup ../offline/statev2.sqlite"`. Copy the attachments folder there too. If a consistent snapshot cannot be obtained, stop and retain the files for recovery.

Only supply a trusted, offline copy that cannot change. The reader uses SQLite read-only immutable mode. It cannot detect a WAL omitted during copying. Leave room for several copies of the database and attachments, plus T3's own migrations.

## Convert

Use Python 3.10+ with the standard `sqlite3` module, FTS5 and JSON support. Run from the repository root. The output parent must exist and the output directory must be new.

```sh
python3 discode/migration/convert.py --offline-backup "$HOME/discode-offline" --output "$HOME/t3-converted"
```

On Windows, double-click **Convert.cmd** with the Python launcher and Tk installed. Select the prepared offline folder, then enter a new directory name in the second dialog. The picker recognizes `hub.sqlite` automatically. Alternatively use PowerShell.

```powershell
py -3 discode/migration/convert.py --offline-backup "$HOME\discode-offline" --output "$HOME\t3-converted"
```

For a separate **hub archive**, prepare `hub.sqlite` from the stopped hub's data directory and its `userdata/attachments/` as a sibling named `attachments/` in a separate offline directory. Apply the same snapshot precautions. Add `--hub` and use a different output.

```sh
python3 discode/migration/convert.py --hub --offline-backup "$HOME/hub-offline" --output "$HOME/hub-archive"
```

A hub has no native execution history. Its archive preserves thread IDs that may refer to other machines. No hub identities, invitations or memberships are activated. A local mirror can contain only part of a shared conversation. Export the authoritative hub and each worker separately.

## Read the archive in Discode

Open **Conversation history** in the Discode frontend. Name the archive and select `manifest.json` and `archive/entities.jsonl` from the same completed conversion. The reader checks totals per channel. New exports include a SHA-256 digest to detect mixed files. The desktop and browser clients both verify this digest when provided. The reader supports manifests up to 32 MB and entities files up to 128 MB. For larger exports use the offline HTML.

Search all posts by author, channel, attachment name, text or message ID. Deleted text stays hidden until you choose **Show deleted**. Select a channel to see its working chats. Choose the host containing the converted threads. Server exports require matching thread and project IDs. Hub exports have no local project ID, so verify the selected host and thread title before opening. Only loaded threads on a connected host can open. This mapping changes no native threads or groups.

Imports are stored in this device’s browser profile for the current origin. They include deleted text, attachment names and thread references. Attachment files stay in the offline export. Keep the original backup and archive even after import. To remove an import, select it and choose **Clear**, then confirm. Close any other windows showing the old copy. The cleared archive can be reimported from the files.

## Continue a channel on a connected host

1. Open History and select a single channel in a saved archive. Choose **Continue in channel**.
2. Select the destination host and project. If prompted, enable shared rooms to create the host’s “No project” workspace. Check its location before continuing.
3. Review the new channel name, original agents and linked chat IDs. Discode preselects available native chats only when the saved project and thread IDs both match the chosen destination. Hub links without project IDs require manual selection. Select another project chat to bind it, or leave the list empty and add agents later. Use up to six unique agent names. Blank names keep a chat linked without assigning an agent. Reimport older saved archives from the original files to recover missing agent names.
4. Review who can access the destination. Confirm the copy and choose **Copy history and open channel**. This shares all undeleted posts in the selected channel, including posts hidden by search filters. Search the imported timeline, follow replies, or quote text into a draft for review. Importing does not run agents or send prompts.

History pages are saved under `.discode/legacy/` in the host’s scratch workspace. A new channel references them after the upload finishes. Anyone with access to this workspace may read them. The device’s **Clear** action only removes its local archive. Keep the offline export for deleted posts, attachment contents and recovery. If the connection drops during a copy, unlinked pages may remain on that host. Check the directory before starting another copy. Each attempt uses a new location and channel key. Individual serialized posts over 900 KB and timelines exceeding 10,000 pages need the offline viewer.

## Check the result

- Require a complete `manifest.json`. An error or missing manifest means the output is unusable. Leave any partial directory alone and retry from the offline copy into a **new** path.
- Check `homeCreated`, `nativeCounts`, `chat.messages`, `chat.deletedMessages`, per-channel totals, `attachmentFiles` and missing ID lists. The V1 and V2 counts may overlap. They include archived and deleted rows, so counts in the sidebar can differ. Missing attachment IDs are warnings. Restore missing files from backup and rerun before relying on the result. The check matches file stems to message attachment IDs and does not validate contents or every tool artifact.
- If `activeWork` contains counts, the channel archive is available but the utility exits with code 2 without creating a home. Resolve the unfinished work in legacy Discode and take a fresh stopped backup. Do not edit status rows. The hub mode always produces only an archive.
- Open `archive/index.html` locally and use Find to search all channels. Each group shows the server, parent channel, channel, working thread IDs and available titles. Use `manifest.json` for work item, agent and project links, including unresolved thread IDs. `archive/entities.jsonl` contains the latest stored entities. Chat attachment filenames are shown as plain text. Treat attachments as untrusted files.
- The archive preserves current message bodies, replies and soft deletions. Earlier revisions, removed entities, avatar images and the chat event log remain in the original backup. The converted home contains native threads. Continuing a channel is a separate, opt-in step in Discode. It leaves the original native conversations and agent runs intact.

## First start and rollback

Only proceed if `homeCreated` is true. Keep the old instance stopped. Make a disposable copy of the output's **`home`** folder. Select that copy explicitly with the T3 server's `--base-dir` option. It must contain `userdata/statev2.sqlite`. Never point T3 at the old home, the backup, `userdata` itself, or the parent containing the archive.

First use an isolated environment without provider credentials, access to live workspaces or network access to other machines. T3 can perform background recovery or cleanup. Project and worktree paths are preserved verbatim. Changing machines does not relocate files. Let T3 finish its own migrations, then inspect several projects, active and archived threads, long transcripts, replies and attachments. Check a known working thread ID from the archive. Verify paths, provider availability and permissions before continuing any thread. Session resumption depends on the provider and its local data.

The prepared home contains a database and attachment files only. Pairing links, auth sessions, schedules, webhook secrets and webhook deliveries are removed from the new database. Settings, environment identity, secrets, remote connections and provider homes are left behind. Reconfigure providers and pair clients again. Recreate desired schedules only once the old instance is retired.

To roll back, stop the new instance and switch back to the untouched old installation and home. Never open the upgraded database in legacy Discode or copy it back. New work in the two homes does not sync. Database rollback cannot undo external changes to repositories or provider sessions.

## Supported migration histories

The server converter requires the exact ordered names and IDs in `convert.py` through Discode migration 61. It checks SQLite integrity, foreign keys, table names and triggers. Preview, mixed, older and newer ledgers fail closed. Hub mode accepts its separate six-step ledger only.

| ID | Legacy Discode | Upstream T3 |
| --- | --- | --- |
| 59 | ChatChannels | McpAppModelContext |
| 60 | ChatAvatars | ThreadSnapshotWindowIndexes |
| 61 | ChatMessageSearch | PullRequestReviewGuides |

On a new SQLite backup only, the converter removes the independent chat tables, their search index and exactly these three ledger rows. It compacts the copy, verifies the common ledger through 58 and compares native history counts. Upstream then runs its own steps starting at 59. Changing migration names in place would skip required schema changes. The checks cannot prove every persisted provider payload is compatible with a particular T3 build.
