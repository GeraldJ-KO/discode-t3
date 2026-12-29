# Discode on Windows

Discode is an unofficial custom frontend for T3 Code. These scripts install it for the current Windows user. The desktop application, its server and its updates come from T3 Code separately.

Use an installed Windows desktop host matching the frontend's T3 revision. The installer requires at least **0.1.18** with a packaged server. Newer versions may change the frontend API. Keep older installations and their data backed up. Installing, updating or opening the official desktop app directly can start it with its own default profile. If that would put a legacy installation at risk, use a separate Windows account for the new host.

**Only run an installer and frontend you trust.** A frontend can read your conversations, control agents and run commands in connected environments. The launcher asks for confirmation before installing it. Review scripts before running them, including before unblocking a downloaded archive.

## Install and launch

1. From a frontend ZIP, extract **all** files to a local folder, then double-click **Install.cmd**. The extracted build needs Windows PowerShell 5.1 and the desktop host. No development tools are needed.
2. If prompted for the host, select the installed T3 Code executable. Choose the app itself inside its installation directory, alongside the resources folder.
3. Review the paths and approve the installation. Use **Discode (isolated)** on your desktop for subsequent launches. Sign in and add projects or remote connections as needed.

To build from a trusted checkout instead, install the project's Node.js and Vite+ prerequisites, then double-click **discode\windows\Install.cmd**. It installs workspace dependencies and compiles the frontend before prompting. The equivalent command from the checkout root in Command Prompt follows.

    "Build Discode.cmd" --install

To create a frontend ZIP for a Windows PC with a matching desktop host, run this command.

    "Build Discode.cmd" --package

The ZIP appears under the checkout's release folder as **Discode-Frontend-Windows-&lt;timestamp&gt;.zip**. It contains the compiled frontend, installer, guide and license files. Review your build configuration before distributing a bundle. Values embedded in a frontend are visible to its recipients.

## Where your data goes

The shortcut starts the host with its own process environment. It keeps these folders under **%LOCALAPPDATA%\Discode-T3**.

| Folder | Contents |
| --- | --- |
| home\userdata | Local database, logs and settings under the shortcut's T3CODE_HOME |
| roaming | Desktop browser profile under the shortcut's APPDATA |
| frontend | Installed build, replaced when updating Discode |

The installer leaves the default .t3 folder and Windows environment settings alone. It starts a fresh profile in local-only mode with WSL off. It does not migrate history. Programs started by the host can inherit the separate APPDATA, so some tools may require setup again.

**Profile separation has limits.** Files in your workspaces, provider credentials, remote hosts, the Windows account and system integrations can still be shared. Keep WSL off unless you have separately configured an isolated T3CODE_HOME inside the Linux distribution. Desktop shortcuts supplied by T3 Code, pinned executable icons, startup items and external protocol links may use the default profile. Use the Discode shortcut each time. The launcher disables automatic desktop updates for this process. Keep the host and Discode frontend up to date together.

## Update, recover or remove

- Save your work, quit Discode completely, then run the new Install.cmd. It replaces the frontend and launcher and preserves your profile and selected frontend.
- To switch back, press Alt and use the View menu to restore the built-in frontend. To re-enable Discode or if the built-in UI appears on startup, choose **View > Use Custom Frontend** and select **%LOCALAPPDATA%\Discode-T3\frontend**.
- If Windows blocks a downloaded script, inspect the source and publisher first. Build from a trusted checkout or follow your organization's script policy. Never run the installer as administrator.
- If a previous interrupted installation left an unrecognized folder, quit Discode, back up the whole folder and move it aside. Keep the backup until you have recovered any needed data.
- To remove Discode, quit it and remove the **Discode (isolated)** desktop shortcut. Back up **%LOCALAPPDATA%\Discode-T3** before removing that folder. Deleting it also deletes the isolated local conversations and settings.
