# Discode for T3 Code

Discode is an unofficial frontend for T3 Code. It groups chats by project and channel across machines and adds developer tools for pull requests, reviews, and GitHub Actions. The desktop app supplies the server, your account, and your existing connections.

## Build on a MacBook with T3 Code installed

1. Open **Terminal** and run `git --version`. If macOS offers to install the command line tools, finish that installation first. Run `vp --version` to check for [Vite+](https://viteplus.dev/guide/). If it’s missing, install it and open a new Terminal window.

   ```sh
   curl -fsSL https://vite.plus | bash
   ```

2. Clone this repository and build the desktop frontend.

   ```sh
   mkdir -p ~/Projects
   cd ~/Projects
   git clone https://github.com/GeraldJ-KO/discode-t3.git
   cd discode-t3
   sh ./build-discode.sh
   ```

   The script installs workspace dependencies with `vp i`, then runs `vp build --config vite.discode.config.ts` in `apps/web`. It verifies the Discode build and prints the absolute path to **`apps/web/dist`**. You can close Terminal after it finishes.

3. Save unsent work in T3 Code. In the macOS menu bar, choose **View → Use Custom Frontend…**. Paste the printed folder path, or choose **Browse…** and press **⌘⇧G** to paste it. Select the folder containing `index.html`. Choose **Trust and Use** only if you trust this checkout. A custom frontend can access your chats and run commands with your desktop permissions.

4. Look for the project rail, **Channels**, and **Developer tools**. T3 Code remembers the folder, so keep the checkout in place. No second T3 server, development server, or `.env` file is needed.

### Connect the MacBook to your other machines

Sign into T3 Connect in the desktop app and connect to the environments you already use. Sessions connected to the same environment share its channel directory automatically. For matching projects on different machines, open the project menu, choose **Chat defaults and project sync → Channel sync**, and assign trusted machines to the same **Personal** or **Work** group on each client. The default is **This machine only**.

To keep automated PR reviews on an always-on server, verify the **PR review host** under **Developer tools → Reviews**. Leave an existing server installation in place. See [channel sync and automation setup](discode/workflows/README.md).

### Update or switch back

Save unsent work first. T3 Code watches the build folder and may reload during a rebuild.

```sh
cd ~/Projects/discode-t3
git pull --ff-only origin main
sh ./build-discode.sh
```

- **Restore the original UI** with **View → Restore Bundled Frontend**, even if the custom page is blank.
- **Missing menu or incompatible build** — Check **About T3 Code** against the version in [apps/web/package.json](apps/web/package.json) and see [desktop frontend compatibility and recovery](docs/user/custom-frontends.md).
- **Stock sidebar after building** — Confirm you selected the printed `dist` folder and used the Discode script. Plain `vp build` uses the upstream frontend. If you previously switched layouts, choose **Use Discode sidebar**.
- **Connection override error** — Remove `VITE_HTTP_URL` and `VITE_WS_URL` from your shell and local environment files, then rebuild. The desktop app provides the connection settings.

On Windows, run **Build Discode.cmd** and select the printed folder in T3 Code. See the [Windows guide](discode/windows/README.md) for the isolated installer.

---

## Upstream T3 Code

<p align="center">
  <a href="https://t3.codes">
    <img src="./assets/prod/t3-black-web-icon-192x192.png" width="80" height="80" alt="T3 Code logo" />
  </a>
</p>

<h1 align="center">T3 Code</h1>

<p align="center">The open-source control plane for coding agents.</p>

<p align="center">
  <a href="https://t3.codes/download"><strong>Download</strong></a> ·
  <a href="https://apps.apple.com/us/app/t3-code-remote-claude-more/id6787819824">iOS</a> ·
  <a href="https://play.google.com/store/apps/details?id=com.t3tools.t3code">Android</a> ·
  <a href="https://app.t3.codes">Web</a> ·
  <a href="./docs/README.md">Docs</a> ·
  <a href="https://discord.gg/jn4EGJjrvv">Discord</a>
</p>

<p align="center">
  <a href="https://t3.codes">
    <img src="./.github/readme/hero.webp" width="100%" alt="T3 Code on desktop with a finished Claude thread, next to the phone app asking to approve a command from Codex" />
  </a>
</p>

T3 Code runs the coding agents on your machine and gives them one fast interface. Start a thread at your desk, then approve the next step from your phone.

It works with Claude Code, Codex, OpenCode, Grok Build, Antigravity, Kiro, Pi, Muse Code, fx, GitHub Copilot, and any [ACP](./docs/user/providers-acp.md) agent. If an agent is set up on your computer, T3 Code can control it.

## What you get

- **Your subscriptions.** T3 Code does not resell tokens. It drives the agents you are already signed in to.
- **Every agent in one place.** Change models in the middle of a thread. Let Claude hand a task to Codex.
- **Desktop, web, and phone.** One server, and every client shows the same threads. There are apps for iOS and Android.
- **Remote ready.** Run agents on any machine. Connect over your local network, Tailscale, or [T3 Connect](./docs/user/remote-access.md).
- **Git built in.** Each thread can work in its own worktree. Review the diff, then commit, push, and open a pull request with one button.
- **Fast.** Performance is a feature here. We measure it, and we treat a dropped frame as a bug.
- **Open.** Source code is MIT licensed. If you don't like something, fork it under your own branding (see [Trademarks and forks](#trademarks-and-forks)).

## Install

### Desktop app

[Download T3 Code](https://t3.codes/download) for macOS, Windows, or Linux. You can also use a package manager:

| Platform       | Command                                                              |
| -------------- | -------------------------------------------------------------------- |
| macOS          | `brew install --cask t3-code`                                        |
| Windows        | `winget install T3Tools.T3Code` or `scoop install extras/t3code`     |
| Arch Linux     | `yay -S t3code-bin`                                                  |
| Nix            | `nix profile add github:NixOS/nixpkgs/nixos-unstable#t3code`         |
| Debian, Ubuntu | `.deb` from [Releases](https://github.com/pingdotgg/t3code/releases) |

If you haven't added the Extras bucket, run `scoop bucket add extras` before installing with Scoop.

### Command line

This installs the `t3` command. Run `t3` to start the server and open the web app.

```bash
curl -fsSL https://t3.codes/install.sh | sh
```

On Windows, in PowerShell:

```powershell
irm https://t3.codes/install.ps1 | iex
```

To try it once without an install, run `npx t3@latest`.

### Phone

Get the app from the [App Store](https://apps.apple.com/us/app/t3-code-remote-claude-more/id6787819824) or [Google Play](https://play.google.com/store/apps/details?id=com.t3tools.t3code). Then follow [remote access](./docs/user/remote-access.md) to connect it to your computer.

### Sign in to an agent

T3 Code needs one agent that is installed and signed in. For example, install [Claude Code](https://claude.com/product/claude-code) and run `claude auth login`, or install [Codex CLI](https://developers.openai.com/codex/cli) and run `codex login`.

[Provider setup](./docs/user/install.md#providers) has the steps for each agent. [Install T3 Code](./docs/user/install.md) covers nightly builds, AppImage, WSL, and NixOS.

## "Wait, what are you selling me?"

Nothing. We built T3 Code because we wanted the best possible development experience with agents. We were inspired by existing solutions like the Codex desktop app, Conductor, Claude Desktop and Cursor Glass, but none met our bar.

We wanted something performant, remote-ready, and truly open. If we ever go the wrong direction, we want you to have everything you need to fork the source code and build the tool that you want, under your own name and branding.

## Documentation

- [Install and first run](./docs/user/install.md)
- [Remote access from a phone or another machine](./docs/user/remote-access.md)
- [Permission modes](./docs/user/permission-modes.md)
- [Source control](./docs/user/source-control.md)
- [Connect outside agents over MCP](./docs/user/outside-agents.md)
- [FAQ](./docs/user/faq.md)

[All docs](./docs/README.md) has the full list.

## Contributing

We have limited review capacity. Small, focused fixes are the most likely to be merged. Features need an approved discussion first.

- Read [CONTRIBUTING.md](./CONTRIBUTING.md) before you report a bug or open a pull request.
- Put feature requests in [Ideas](https://github.com/pingdotgg/t3code/discussions/categories/ideas).
- Build from source with the [development runbook](./docs/operations/00_development.md#first-checkout). The [architecture overview](./docs/internals/01_architecture.md) explains how it works.
- Get help in [Discord](https://discord.gg/jn4EGJjrvv).

## License

The source code in this repository is licensed under the [MIT License](./LICENSE).

## Trademarks and forks

The MIT license applies **only to the source code**. It does not grant any rights to T3 Tools, Inc.'s trademarks, branding, or trade dress, including the **T3 Code** name, wordmark, logos, and application icons.

If you fork, redistribute, or build on T3 Code's source code:

- **Use your own branding.** Replace the T3 Code name, wordmark, logos, and application icons in any public fork, redistributed build, website, package, or app store listing.
- **Be explicitly clear that your project is unofficial.** Do not use the T3 Code name, wordmark, logo, or branding in your own projects without making it unmistakably clear that your project is unofficial and not affiliated with or endorsed by T3 Tools, Inc.

Using our name, wordmark, logo, or branding in a way that suggests official status or affiliation is trademark infringement and unlawful. **Any project indicating or implying that it is an official version of T3 Code when it is not will be pursued to the full extent of the law.**

See [TRADEMARK.md](./TRADEMARK.md) for the full trademark and branding policy.
