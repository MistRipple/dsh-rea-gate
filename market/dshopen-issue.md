**插件地址 / Plugin link**

`dsh-rea-gate` — https://github.com/MistRipple/dsh-rea-gate

**简短说明 / Summary**

在输入框的 REA 下拉中按会话控制工具可见性，新会话默认关闭。打开侧栏「REA」可安装或更新 REA、检查本机引擎和依赖、核对引擎路径与 DSH 注册，并在同步失败时重试。

Control REA tool visibility per session from the composer. New sessions start with REA off by default. Open REA in the sidebar to install or update REA, check local engines and dependencies, verify engine paths against the DSH registration, and retry failed syncs.

**补充信息 / Additional details**

- Logo: https://github.com/MistRipple/dsh-rea-gate/blob/main/icon.svg
- 已在 macOS Desktop 0.2.3-alpha.2 上验证面板。兼容范围见 `engines.dsh`，其中 DSH 0.2.2 系列已核对公开包接口。
- 许可证为 MIT。npm 安装包见 https://www.npmjs.com/package/dsh-rea-gate 。
- `engines.dsh` 为 `>=0.2.2-rc.1 <0.3.0-0 || >=0.2.3-alpha.2 <0.3.0-0`。
- 面板体检调用本机 `rea doctor`。安装、更新和注册操作会调用本机 REA CLI，缺少 CLI 时安装会通过 npm 获取 `rea-agents`。检查更新访问 npm registry。可用的一键引擎安装走 Homebrew 或上游发布包。
- 卸载前会提示确认。`rea uninstall` 会清理 REA 为所有客户端创建的注册和技能文件。助手工具 `rea_gate` 只提供当前会话的 `status`、`on` 和 `off`。
- 当前界面截图和完整说明见 https://github.com/MistRipple/dsh-rea-gate#usage 。
