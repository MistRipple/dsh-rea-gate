# dsh-rea-gate

REA registers roughly 263 `mcp__rea__*` tools on every DSH session. Most sessions never use them, and their schemas cost context on every request. This bundle keeps REA installed once for the whole host and decides **per session** whether those tools are visible to the model. New sessions start closed unless you change the default.

## What it does

- Hides REA's tools from a session by restricting that agent's tool set, not by uninstalling anything.
- Keeps one global default for new sessions, and a separate switch for every running session.
- Turns the tools on mid-session without restarting DSH.
- Ships a management console in three places: the sidebar **REA** panel, the **Plugins → dsh-rea-gate** detail page, and a dropdown in each session's input box.
- Registers a `rea_gate` agent tool with `status`, `on` and `off` actions. Install, update and uninstall are deliberately not available to the agent; they run global package-manager commands and live in the REA panel only.

## Requirements

- DSH `>=0.2.2-rc.1 <0.3.0-0 || >=0.2.3-alpha.2 <0.3.0-0` (declared as `engines.dsh`).
  The range is split in two because semver only lets a prerelease satisfy a bound that names the same `major.minor.patch`: the first half covers the 0.2.2 release candidates and stable 0.2.x, the second the 0.2.3 alphas. Live-tested on 0.2.3-alpha.2; the 0.2.2 line (the npm `latest` tag, 0.2.2-rc.5) was checked against its published packages — every host and client API the bundle uses is present there — but not run in a live Desktop.
- The REA CLI (`rea-agents`) for the install and update actions. Gating itself works whenever REA is already registered with DSH.
- Node.js 20 or newer, which DSH already requires. REA itself (`rea-agents`) declares Node `^22.23.4 || ^24.22.1 || >=26.12.1` and runs under the `node` found on your `PATH`; npm prints `EBADENGINE` when yours is older. The install and reinstall actions check for `node` first: with none on `PATH` they stop and say so, with an older one they warn and go on. If the `rea` command exists but cannot run, the panel shows what it printed and offers **Reinstall REA** next to **Re-check**. Install a current Node.js from nodejs.org first if that is the cause.
- macOS, Linux or Windows. The gate itself is plain JavaScript and works anywhere DSH does. The REA install, update and uninstall actions handle Windows `.cmd` launchers, and the one-click engine installs behave the same on all three systems (see below). The Windows and Linux paths have been exercised against the real vendor downloads only on macOS so far; a first run on Windows or Linux is still outstanding.

## Install

Open **Plugins → Discover**, search for `REA`, and install it there. Restart DSH after installing so the bundle loads.

From a CLI profile, the equivalent command is:

```sh
dsh plugin --profile <profile> add dsh-rea-gate
```

The Desktop app owns its `desktop` profile and refuses `dsh plugin --profile desktop`, so use Discover there.

## Usage

The screenshots below show the Chinese interface on macOS. The panel follows the browser language.

### Manage REA from the sidebar

Open **REA** in the sidebar or open **dsh-rea-gate** under **Plugins**. The management panel shows the REA CLI version, DSH registration, and the number of tools loaded by the host. **Enable REA in new sessions by default** (新会话默认启用 REA) sets the starting state for future sessions.

![REA management panel showing the DSH registration, loaded tool count, and new-session default](docs/screenshots/rea-management.webp)

### Enable REA for one session

Open the **REA** dropdown in the lower-left corner of the composer, next to the permission control. Select **Turn REA on** (开启 REA) to make the tools visible to the current session or **Turn REA off** (关闭 REA) to hide them again. The change takes effect in the same session.

![Session dropdown showing Turn REA on and Turn REA off, with the off option selected](docs/screenshots/rea-session-menu.webp)

### Check engine setup

Expand an engine under **Analysis engines and dependencies** (分析引擎与依赖) to see its paths and local checks. The example shows Ghidra 12.2 passing its local check with JDK 25. Use **Save and check** (保存并检测) after editing a path. If registration sync fails, the panel keeps the saved path and offers **Retry sync** (重试同步).

![Expanded Ghidra 12.2 panel showing GHIDRA_INSTALL_DIR, JAVA_HOME, and a passing local JDK 25 check](docs/screenshots/ghidra-diagnostics.webp)

The agent can also use the tool directly:

```text
rea_gate status
rea_gate on
rea_gate off
```

State lives in `$DSH_HOME/rea-gate.json`:

```json
{ "default": false }
```

`default` is what a new session starts with. It applies only to sessions created afterwards: flipping it never changes the tool list of a conversation that is already running. There are no per-workspace rules; a rule saved by an older version is ignored and dropped the next time the file is written.

Every session has its own switch. The input-box dropdown and `rea_gate on` / `off` change only that session and save nothing, and a session keeps its choice across a plugin reload. The agent cannot change the saved default.

## How the gate works

On `agent/created` the plugin reads the state file. For a session that starts closed it calls `agent.ctx.tools.restrict({ deny: [...] })` with the exact `mcp__rea__*` names currently registered, so those tools disappear from the model's tool list and stop costing schema tokens. Turning the gate on mid-session exposes them again without a restart. A `tools/change` notification closes the gap before the next model step when REA connects or adds tools, and a periodic sweep retries failed restrictions. The dropdown shows `REA 关（未生效）` if a closed session can still see REA tools. Reloading the plugin re-applies each session's own choice to sessions that are already running, and a disposed session drops its bookkeeping.

## Permissions and side effects

- **Install** runs `rea setup --client dsh --yes`. When the `rea` command is missing it first runs `npm install --global rea-agents@latest`, which downloads and installs an unpinned package from the npm registry.
- **Uninstall** runs `rea uninstall`, which has no per-client option: it removes the registrations and skill files REA created for **every** client it configured, not only DSH. The panel asks for confirmation first. With the extra checkbox it also runs `npm uninstall --global rea-agents`.
- **Agent access** is limited to `status`, `on` and `off`. Install, update and uninstall are reachable only through the owner's panel.
- **Check for updates** runs `npm view rea-agents` and so contacts the npm registry; **Update** runs `rea update`.
- **One-click engine installs** (Ghidra, Java, apktool, adb) work the same on macOS, Linux and Windows. Ghidra 12.2 needs JDK 25 or newer, so macOS with Homebrew installs `openjdk@25` before Ghidra when no compatible JDK is configured. Everywhere else (Linux, Windows, macOS without Homebrew) the plugin downloads the official release instead: Ghidra and apktool from their GitHub releases, the requested Temurin JDK from adoptium.net, and platform-tools from dl.google.com. JDK compatibility is checked from its `release` metadata and Ghidra's declared Java bounds. Each archive is accepted only if the vendor publishes a SHA-256 (SHA-1 for Google) and the download matches it, is unpacked under `$DSH_HOME/rea-engines/` with no administrator rights, and its path is written to the REA environment automatically. Previous managed engine versions are retained until you remove them manually, so a registration failure does not destroy the last usable copy. Hosts are limited to `api.github.com`, `github.com`, `api.adoptium.net` and `dl.google.com`. Engines without a free archive (Hopper, IDA, jadx, Kuna), and Linux/Windows on ARM where the vendor ships no build, show the upstream links and a path field instead.
- The engine panel can write REA environment variables (`GHIDRA_INSTALL_DIR`, `JAVA_HOME`, `REA_APKTOOL_COMMAND`, …) into the DSH registration. Values must be existing absolute paths of the right kind (`~` is expanded); anything else is refused before it is saved. The panel separately reports local engine checks, registration synchronization, and whether the current host has loaded REA. A failed synchronization returns an error with the saved state intact and exposes **Retry sync**; submitting the same path again retries it. Several of these variables name programs REA will execute, so only point them at software you trust.
- **REA install behind a damaged npm cache**: if `npm install` fails with a corrupted `_cacache` entry (ENOENT or EINTEGRITY), the plugin retries once with a throwaway cache in the system temp folder and never touches your own cache.
- **Browse buttons**: each engine path field has a folder icon that opens the system chooser on the machine running DSH (AppleScript on macOS, the Windows common dialogs through PowerShell, `zenity` or `kdialog` on Linux; DSH's own folder chooser is used for the two folder variables when available). The chosen path only fills the field; nothing is saved until you press save. It returns the path and reads nothing else.
- Panel messages follow the browser language (Chinese for `zh-*`, English otherwise).
- Its HTTP routes live under `/api/dsh-rea-gate/` and are only reachable through the authenticated owner connection.

## Development

```sh
npm test
```

The tests use a small React stand-in, so no browser is needed.

## 中文

REA 会向每个会话注册约 263 个 `mcp__rea__*` 工具，大多数会话用不到，schema 还会占用上下文。这个插件让 REA 在宿主中只安装一次，按会话决定工具是否对模型可见，默认关闭。

- 安装：在 **插件 → 发现** 里搜索 REA 安装，装完重启 DSH；命令行环境用 `dsh plugin --profile <profile> add dsh-rea-gate`。Desktop 的 `desktop` profile 由应用管理，请走「发现」。
- **REA 管理**：打开侧栏 **REA** 或插件详情页，查看 DSH 注册状态和宿主已加载的工具数。「新会话默认启用 REA」只影响之后创建的会话。见[管理面板截图](#manage-rea-from-the-sidebar)。
- **当前会话**：在输入框左下角的 **REA** 下拉中选「开启 REA」或「关闭 REA」。助手也可以调用 `rea_gate status`、`on` 或 `off`。见[会话开关截图](#enable-rea-for-one-session)。
- **引擎检查**：在「分析引擎与依赖」中展开条目，查看路径和本机检测结果。修改路径后点击「保存并检测」，注册同步失败时可点「重试同步」。见 [Ghidra 配置截图](#check-engine-setup)。
- 状态：`$DSH_HOME/rea-gate.json`。只保存一个全局默认（新会话的初始状态）。输入框里的 REA 下拉和助手调用的 `rea_gate on/off` 都只改当前会话，互不影响，也不写文件；改全局默认不会动运行中的会话。旧版本保存的工作区规则会被忽略。
- 注意：`install` 会执行 `rea setup --client dsh --yes`，缺 CLI 时先 `npm install --global rea-agents@latest`；`uninstall` 执行 `rea uninstall`，会清理 REA 为**所有客户端**创建的注册和技能文件（该命令不支持按客户端限定），面板会先要求确认。`检查更新` 会访问 npm registry。Ghidra 12.2 需要 JDK 25+，面板会检查 JDK 的真实版本；一键安装引擎保留旧版本，注册同步失败时可重试，不会先删掉原来的目录。引擎环境变量必须是真实存在的绝对路径（支持 `~`）。界面语言跟随浏览器（中文或英文）。

完整中文说明见 [docs/DETAIL.md](docs/DETAIL.md)。

## License

MIT
