# desktop_dev 工作记录

本地分支日志：这一支只放桌面端能力。手机连接/操控在 `phone_link`。

## 2026-12-12 系统级唤起键

- `src/global-shortcut.ts`：`DEFAULT_GLOBAL_SHORTCUT = 'Alt+Command+Space'`，`DSH_DESKTOP_GLOBAL_SHORTCUT` 可改、空值关闭。
  注册成功与「被别的应用占用」「不是合法 accelerator」各打一行 stderr；`will-quit` 时 `unregister`。
  接在 `main.ts` 的 `focusPrimaryWindow` 上（复用 `dsh://open` 那条路径）。
- 测试 `tests/global-shortcut.spec.ts` 4 条：默认值/空值关闭/注册与释放/被占用时只报一行。
- 踩坑：第一次提交把 `release/` 里 900MB 的 zip 与 dmg 一起 `git add -A` 了，被 GitHub pre-receive 拒；
  desktop_dev 也补了 `.gitignore` 的 `release/`，重做提交。
- 没做成：真机启动验证。`DSH_DESKTOP_PRIMARY_RUNTIME_DIR=… pnpm --filter @deepseek-ai/dsh-desktop run start`
  卡在 `Downloading Electron binary...`（网络），已中止。

## 2026-12-13 试跑 dev desktop

- 起不来的真原因不是 Electron 装坏了：shell 里带着 `ELECTRON_RUN_AS_NODE=1`，Electron 于是当 Node 跑，
  对 `--user-data-dir` 报 `bad option`。启动要 `env -u ELECTRON_RUN_AS_NODE …`。
- `start` 走的是 `--skip-build` + 已构建的 `lib/`：改源码后必须先 `pnpm run build:artifacts`，
  否则日志里看不到任何新行（这就是「注册成功也没日志」的真相）。
- 平台默认值：`Alt+Command` 在 macOS 之外不解析，非 darwin 默认改 `Control+Alt+Space`（测试覆盖三个平台）。

## 2026-12-13 傍晚 真机日志确认

- `env -u ELECTRON_RUN_AS_NODE … pnpm --filter @deepseek-ai/dsh-desktop run start`：45 秒后日志出现
  `global shortcut Alt+Command+Space registered`——注册这条链路真机通了（只要先 `pnpm run build:artifacts`）。
- 但**按 `⌥⌘Space` 没把窗口叫出来**：`System Events` 里那个进程是 `Electron`、窗口数 0，
  且日志有 `initial Session restoration failed: agent-preset/not-found: Unknown agent preset: ops-ptc`——
  dev app 用的是 `DSH_HOME=/Users/xin/.dsh`（宿主 profile 里有 `ops-ptc`，这份 checkout 里没有），
  所以它根本没建出窗口，热键注册成功也无窗可唤。

## 明天第一件事

1. 用**独立的** `DSH_HOME`（例如 `apps/desktop/.desktop-dev/dsh-home`）起 dev desktop，别再借用宿主的 `~/.dsh`：
   宿主 profile 里有 `ops-ptc` 预设、这份 checkout 没有，session 恢复直接失败 → 窗口不出现。
2. 窗口出来后再按一次 `⌥⌘Space`，确认「隐藏/非前台时能唤回」，并把这一步写进记录。
3. 之后才谈「组合键进 Host 设置项」，并同步处理与内置快捷键的冲突提示。
