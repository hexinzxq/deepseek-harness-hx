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

## 2026-12-14 午间 独立 home 起 dev desktop

- 换 `DSH_HOME=apps/desktop/.desktop-dev/desk-home` 起（`development-state.ts` 里 `environment[DSH_HOME_ENV]` 优先），
  `ops-ptc` 的坑就没了：日志出现 `global shortcut Alt+Command+Space registered`，随后 `dsh web: http://127.0.0.1:…?token=…`。
- 窗口确实起来了：CDP 里 `dsh-app://app/` 页面 `visibilityState=visible`、`innerWidth=1280, innerHeight=820`
  （`System Events` 报 0 windows 是它的 AX 视角，不可信）。
- 又一个 iCloud 坑：`Harness Dev.app` 复制后 `codesign` 报 `resource fork, Finder information, or similar detritus not allowed`。
  先 `xattr -cr node_modules/.pnpm/electron@*/node_modules/electron/dist` 与 `.desktop-build/development` 再起就好了——iCloud 会异步贴回来，属于要反复清的那种。
- 没能自动按键验证：`osascript` 投递 `⌥⌘Space` 没有事件（本机没给终端辅助功能权限），前端没被引到前面。

## 2026-12-14 傍晚 dev-desktop.sh

- 新增 `apps/desktop/scripts/dev-desktop.sh`：清 Electron dist 与 `.desktop-build/development` 的 iCloud xattr、
  `DSH_HOME=.desktop-dev/desk-home`、`env -u ELECTRON_RUN_AS_NODE`、按架构找 primary-runtime、`--build` 可先跑 `build:artifacts`；
  codesign 被 iCloud 贴 xattr 打断时自动重试 3 次。
- 实测 `./apps/desktop/scripts/dev-desktop.sh`：一次起，日志出现 `global shortcut Alt+Command+Space registered`（重试未触发）。

## 2026-12-15 午间 用主进程 inspector 验热键链路

- 起 dev 后挂 `127.0.0.1:9229`（node inspector）在主进程里 `createRequire(… )('electron')`：
  `globalShortcut.isRegistered('Alt+Command+Space')` → **true**；窗口两个：主窗口 600×700 visible，另一个 1280×820 隐藏（不是主窗口）。
- 把主窗口 `w.hide()` 后触发既有唤起路径 `open "dsh://open"`：主窗口 `visible` 从 false 变回 true。
  `installGlobalShortcut` 注册的回调就是 `focusPrimaryWindow`（同一个函数），所以「隐藏 → 唤回」这段路已实测；
  只剩「真按下 `⌥⌘Space`」这一环投递（`osascript` 无辅助功能权限，发不出按键）没验。

## 2026-12-15 傍晚 组合键可从桌面 settings 文件读

- `settings-file.ts`：`documentSchema` 加顶层 `globalShortcut: string`，新增 `readGlobalShortcutPreference(userData)`（缺失→absent、读坏/类型不对→invalid）；
  `global-shortcut.ts` 的 `resolveGlobalShortcut(env, platform, preference)` 优先级 `DSH_DESKTOP_GLOBAL_SHORTCUT` > 设置值 > 平台默认，空串=关；
  `main.ts` 在注册前 `await readGlobalShortcutPreference(app.getPath('userData'))`，invalid 时打一行并退回默认。
- 实测：`<userData>/desktop/settings.json` 写 `{"globalShortcut":"Control+Alt+K"}`，起 dev 后日志 `global shortcut Control+Alt+K registered`；清掉文件后回到默认。
- 测试：global-shortcut 5 条、settings-file 36 条全过（含新增的读取用例与优先级用例）。

## 2026-12-16 午间 唤起键的设置接口（壳侧）

- `ipc.ts`：新增 `DESKTOP_IPC.globalShortcutGet/Set/Changed`、`DesktopGlobalShortcutChange`、`DesktopGlobalShortcutBridge` 并挂到 `DshDesktopProductApi.globalShortcut`；`preload-app.ts` 透出 `get/set/subscribe`。
- `global-shortcut.ts`：`installGlobalShortcut` 返回 `{ outcome: 'off'|'registered'|'taken'|'invalid', release }`，调用方能分辨失败原因；`main.ts` 的 `applySummonKey` 先试注册、失败回滚到上一个键并返回 `failed`，成功才广播 `globalShortcutChanged`；`ipcMain.handle` 里 `set` 先注册、后写 settings，写失败返回 `{kind:'failed',reason:'write'}`；`settings-file.ts` 加 `saveGlobalShortcut(value|undefined)`（保其它根字段，undefined 删键）。
- 实测（dev app 9222 CDP）：`globalShortcut.set('Control+Alt+K')` → `{kind:'applied'…}`、日志 `global shortcut Control+Alt+K registered`、settings.json 写入；`set('NotARealAccelerator++')` → `{kind:'failed',reason:'invalid'}` 且自动回滚并重新注册 `Control+Alt+K`；`set(null)` → `applied null`、settings 里键被删、`get()` 返回 null。
- 测试：`global-shortcut.spec` 4 条、`settings-file.spec` 37 条全过；`pnpm run typecheck` 5 gates 通过。
- 页面还没有这一行——前端 `ui-settings-general` 只挂了 `DesktopChannelRow`，下一窗实现。

## 2026-12-16 傍晚 唤起键的设置页那一行

- `packages/client/ui-settings-general`：`types.ts` 新增 `DesktopGlobalShortcutBridge` / `DesktopGlobalShortcutChange`（apps/desktop `ipc.ts` 改为从这里 re-export，不再重复声明）；
  新组件 `SummonKeyRow.tsx` + `SummonKeyRow.module.css`：读当前键、点按钮进入录制（`keydown` 捕获，忽略单独修饰键，Esc 取消，必须带修饰键或 F 键），把按键翻成 Electron accelerator（`Control+Alt+K` / macOS 上 `Command`、其他 `Super`），失败按 `taken / invalid / write` 在下边打一行；旁边「关闭」调 `set(null)`；
  `index.ts` 在 `carrier.globalShortcut` 存在时注册到 `settings.general.group.interaction.item`（「通用设置 → 交互与快捷键」），网页端没有桥就不显示；八种语言的 `desktop.summon.*` 文案写进 `locales.ts`。
- 实测（dev app 9222 CDP）：点菜单「设置」→ 通用 → 交互与快捷键能看到「唤起窗口的快捷键」与当前 `Alt+Command+Space`；点按钮后按 Control+Alt+K → 按钮变 `Control+Alt+K`、主进程日志 `global shortcut Control+Alt+K registered`、`settings.json` 写入 `globalShortcut`。
- 门禁：`pnpm run typecheck` 5 gates 通过、`verify-client-ui-i18n`（1510 files）通过、`verify-css-selectors` OK。

## 2026-12-17 傍晚 写不进 settings 时不留下假象

- 问题：`globalShortcutSet` 先注册新键再写 `settings.json`；写失败时返回 `{kind:'failed',reason:'write'}`，但新键已经在系统里生效、`get()` 也返回新键——看起来「失败」实际换了键，重启才悄悄退回旧键。
- 修法：`main.ts` 的 set 处理器先记 `previous = summonKey`，`saveGlobalShortcut` 抛错时 `applySummonKey(previous)` 注册回旧键（旧键为空则关掉），再返回 `failed/write`。
- 实测（dev app 9222/9229，`chmod 500` userData 的 `desktop/` 制造写失败）：`set('Control+Alt+J')` 回 `{kind:'failed',reason:'write'}`，`get()` 仍是 `Alt+Command+Space`，进程日志依次 `global shortcut Control+Alt+J registered` → `could not be saved: … write …settings.json` → `global shortcut Alt+Command+Space registered`；`chmod 700` 复原后一切正常。
- 另：上一窗结束时残留的 dev app 进程（12-16 21:30 起）一直占着 9229，今天首次启动才撞端口暴露出来——以后收口同时 `pkill -9 -f "Harness Dev"`。
- 门禁：typecheck 5 gates、lint、`verify-client-ui-i18n` 均过；没有加自动测试（main.ts 的 IPC 处理器未单测，靠上面手工步骤）。

## 2026-12-18 午间 dev-desktop.sh 清掉自己的旧实例

- 昨天起 dev app 时常上一次没关干净：9229/9222/9230 被占，新起的实例日志只有 `Starting inspector … address already in use`，看不出是谁占的（Electron 的进程名不叫 Harness Dev，`pkill -f` 靠不住）。启动前加 preflight：lsof 查 9229/9222/9230，占着的进程命令行含本仓库 `.desktop-build/development/Harness Dev.app` 就 kill 并等端口释放（最多 10 秒）；别的进程占着就打印它的命令行并 exit 1，不误杀。
- 实测：先起一次 dev app，再跑 `./apps/desktop/scripts/dev-desktop.sh` → 输出 `stopping the previous dev app (pid 74231) on port 9229/9222`、`(pid 74587) on port 9230`，随后新实例起来、日志有 `global shortcut Alt+Command+Space registered`；`sh -n` 通过。

## 2026-12-18 傍晚 dev-desktop.sh --stop

- 新增 `./apps/desktop/scripts/dev-desktop.sh --stop`：`pgrep -f "$app_root/.desktop-build/development/Harness Dev.app"` 找出本仓库这份 dev bundle 的全部进程（主进程、helper、desktop host），先 SIGTERM、1 秒后还在就 SIGKILL；没有进程时打印 `no dev app is running` 并 exit 0。别的仓库/宿主 app 的进程不匹配，不会被碰。
- 实测：起 dev app 后 `pgrep -f "Harness Dev.app"` 为 6 → `--stop` 打印 `stopping the dev app` → 1 秒后 0 → 再跑一次得到 `no dev app is running`。
- 顺带：`--stop` 走的匹配是完整 app 路径，连上次 `pkill -f "Harness Dev"` 没清掉的情形（命令里是 `…/Harness Dev.app/Contents/…`）也能命中。
- 第一次实测暴露两个坑：① `tsx scripts/dev.ts` 是 Electron 的父进程，杀掉 app 后它还活着，dev-desktop.sh 的 while 循环等不到 pnpm 退出；② 就算 pnpm 退出了，循环还会把它当「启动失败」重试 3 次，把刚停掉的 app 又拉起来（pgrep 从 0 回到 6）。修法：`--stop` 先按 cwd 在 repo 内筛出 `scripts/dev.ts` 的进程一并 kill；`--stop` 写下 `.desktop-dev/stop-requested`，循环在失败分支看到这个文件就删掉它并 `exit 0`（正常启动开始时也会清掉这个文件）。
- 重测：起 dev → `--stop` → 6 秒后 app / dev-desktop.sh / scripts/dev.ts 均为 0，日志末尾 `dev-desktop: stopped by --stop`。

## 2026-12-19 启动时唤起键被占用 → 系统通知

- 为什么：冲突时现在只有 stderr 一行 `global shortcut X is already taken…`，用户看不见；启动后热键没了只会以为坏了。
- 改法：`main.ts` 里拿到 `initialSummon = applySummonKey(...)` 的结果，`kind==='failed' && reason==='taken'` 且 `Notification.isSupported()` 时 `new Notification({title, body}).show()`，并打一行 `desktop: summon key is taken at startup; telling the user with a notification`；`locale.ts` 8 种语言加 `summonKeyTakenTitle` / `summonKeyTakenBody`（`{shortcut}` 占位）。
- 实测：dev app 里 `Notification.isSupported()` 为 true；两个 Electron 进程同时 `globalShortcut.register('Control+Alt+Y')` 在 macOS 上都返回 true（**模拟不出 taken**），所以通知分支只验到了 lint/类型/构建与环境条件，没在真机上看到横幅。用 `Command+Space`/`Control+Command+Q` 试注册同样返回 true，也无法当冲突源。
- 验证：改后 oxlint 0 warning 0 error，`global-shortcut.spec.ts` 4 条过，`dev-desktop.sh --build` 起得起来。
- 未做：真机上真冲突的通知观感（需别的应用先占住同一个键）。

## 2026-12-19 傍晚 启动被拒后设置页不再显示「未设置」

- 接着午间那件：启动时 `applySummonKey` 失败（taken/invalid），`summonKey` 还是 null，`globalShortcutGet` 返回 null → 设置页那行显示「未设置」，可 `settings.json` 里明明有键。
- 改法：`main.ts` 拆成 `storedSummonKey`（页面显示 = 配置值，含启动被系统拒的）和 `summonKey`（真正注册成功、失败回滚要用的那个）；`globalShortcutGet` 返回 `storedSummonKey`；启动失败时 `storedSummonKey = initialSummonKey ?? null`；Set 成功时两者一起更新。
- 实测：`settings.json` 写 `Bogus+Key` 起 dev（日志 `global shortcut Bogus+Key is not a valid accelerator: …`）→ renderer CDP `window.dshDesktop.globalShortcut.get()` 返回 `"Bogus+Key"`（改前是 null）；验完还原 settings。
- 验证：`npx vitest run apps/desktop/tests` 166 files passed / 4 skipped，2116 tests passed；oxlint 0 错。

## 2026-12-20 午间 记住主窗口的位置和大小

- 为什么：关掉重开永远回到 1280×820 居中，macOS 用户每回都要拖一次。
- 新增 `src/window-state.ts`：`parseWindowState`（坏 JSON/缺字段/小于 520×600 → undefined = 首次启动）、`formatWindowState`、`restoreWindowState(state, displays)`（和任一屏幕工作区交集 ≥80×40 才用保存的位置，否则只留尺寸）。
- `main.ts` 的 `createMainWindow`：启动时读 `userData/desktop/window-state.json` → `setBounds`，`maximized` 就 `maximize()`；`resize/move/maximize/unmaximize` 400ms 防抖写盘（`getNormalBounds()` + `isMaximized()`），`hide` 立刻写，`closed` 清定时器；读失败不是 ENOENT 打一行日志。
- 实测 dev app：9229 里 `setBounds({300,150,1000,700})` → 文件 `{"x":300,"y":150,"width":1000,"height":700,"maximized":false}` → `--stop` 重开 → `getBounds()` 一样；`maximize()` → 文件 `maximized:true` → 重开 `isMaximized()===true`、`getNormalBounds()` 仍是 300/150/1000/700。验完删了 window-state.json。
- 验证：`window-state.spec.ts` 4 条过；oxlint 0 错；`vitest apps/desktop/tests` 全过；README Application overview 加一段。

## 2026-12-20 傍晚 关窗口那一瞬间也要把窗口状态写下来

- 接着午间的窗口记忆：`resize` 后 400ms 防抖才写盘，这期间直接退出（`app.quit()`）定时器被 `closed` 清掉，新尺寸/位置丢了。
- 改法：`window.on('close', () => { clearTimeout(stateTimer); saveWindowState() })`（`closed` 仍只清定时器）。
- 实测：dev app 里 `setBounds({220,110,900,640})` 后 50ms `app.quit()` → 文件立刻是 `{"x":220,"y":110,"width":900,"height":640,"maximized":false}` → 再起 dev，`getBounds()` 回 `220,110,900,640`。验完删 window-state.json。
- 验证：oxlint 0 错、typecheck 过（pre-push）、`vitest apps/desktop/tests` 全过；README 那段补上 close。

## 2026-12-21 午间 窗口尺寸比现在的屏幕大时，裁到屏幕里

- 昨天记住了窗口位置和大小，但 `restoreWindowState` 只检查位置是否还有 80×40 可见，**尺寸照单全收**：外接大屏上拉成 3000×2000，拔掉外屏再开，窗口比笔记本屏还大，右/下半截在外面。全屏（`isFullScreen`）实测在后台 dev app 里 `setFullScreen(true)` 不生效（甚至 `app.focus({steal:true})` 后 `isFocused()` 仍 false），先不做。
- 改法（`apps/desktop/src/window-state.ts`）：`restoreWindowState` 改成遍历 displays——找重叠面积最大的屏（没重叠就用 workArea 最大的屏）当 `screen`，`width = min(宽, screen.width)`、`height = min(高, screen.height)`；只有「位置仍可见且尺寸没被裁」才保留 x/y，否则丢位置居中。无 displays 时原样返回尺寸。
- 新用例：3000×2000 在 1512×982 的屏 → `{width:1512,height:982}`；两块屏时按窗口所在的那块裁（1024×768），不按最大屏。
- 验证：`npx vitest run apps/desktop/tests/window-state.spec.ts` 6 passed；`npx oxlint` 0 错；typecheck 走 pre-push；README 那段改写（position 丢掉 / size 裁到 workArea）。

## 2026-12-21 傍晚 只露出一个角的窗口，挪回屏幕里

- 午间把尺寸裁进屏幕后还有个尾巴：位置「还能看见 80×40」就算有效，可窗口可能大半在屏幕右/下外面（大屏上拉宽后换小屏，x=800、宽 1280、屏 1512 → 右边 580px 在外面）。
- 改法（`apps/desktop/src/window-state.ts`）：只在尺寸没被裁、位置仍可见时保留位置，并把 x/y 夹到 `[screen.x, screen.x + screen.width - width]`（y 同）——挪最小的距离让整窗落在屏内。改了一个旧用例（x=-600 现在回到 0），新增右/下越界两条（800→232、500→162）。
- 验证：`window-state.spec.ts` 7 passed，`oxlint` 0 错，typecheck 走 pre-push；README 补一句。

## 2026-12-22 午间 macOS 菜单栏图标

- 昨天说的候选：Windows 有托盘，macOS 关掉窗口后除了热键没有别的入口。`DesktopTray` 本来只在 `process.platform === 'win32'` 建。
- 改法：`scripts/render-tray-icon.ts` 加 `trayTemplateSvg`/`renderTrayTemplateEntries`——从 `icon-windows.svg` 的 `tray-glyph` 组抽出唯一的 `<path>`，fill 改黑，viewBox 裁到字形框 `120 230 910 700`，出 `resources/tray-macos.png`（21×16）和 `tray-macos@2x.png`（42×32）（`pnpm run render:tray-icon` 一起出）；`tray.ts` 的 `DesktopTrayOptions` 加 `template?: boolean`，true 时 `image.setTemplateImage(true)`；`main.ts` 在 darwin 也建 tray（dev 用 `resources/tray-macos.png`，打包用 `resourcesPath/tray-macos.png`）；`electron-builder-config.mjs` 给 macOS 也带两张 PNG；README 改。
- 验证：`tray-icon.spec` 4、`tray.spec` 4、`installer-packaging.spec` 6 全过；`oxlint` 0 错；typecheck 过 pre-push。
- 真机（dev app，macOS）：System Events 看 `Harness Dev` 的 menu bar 2 有 1 个状态项（39×24，description 状态菜单）；点开菜单是 `打开 DeepSeek Harness` / 分隔符 / `退出 DeepSeek Harness`（中文，locale 生效）；先把窗口 `hide()` 变 false，点第一项后 `isVisible()` 回 true。日志没有 `desktop tray: unavailable`。screencapture 截屏被系统拒，没看上图标长相，只确认了 silhouette 文件是黑鲸鱼。

## 2026-12-22 傍晚 中文 README 补到跟英文一致（配对门禁红了）

- 翻文档时跑 `npx tsx scripts/verify-translation-pairing.ts apps/desktop/README.md` → 3 节 out of sync：`application-overview`（窗口状态段）、`closing-the-window-and-quitting`（托盘/菜单栏）、`low-level-development-overrides`（globalShortcut 段）— 这几天只改了英文 README，从没同步 `README.zh.md`。
- 还有一句漏网：英文托盘段落末尾仍写 `macOS ships no menu bar icon.`，与这轮新加的菜单栏图标自相矛盾。
- 改法：`README.zh.md` 补窗口状态段、把托盘句改成「Windows 托盘 / macOS 菜单栏图标 + 单击开菜单 + 模板字形」、退出入口列表加 macOS 菜单栏图标、渲染器句加 macOS 模板、补 globalShortcut 段；英文把末尾那句换成 macOS 模板图说明；`--write` 重记 `README.i18n.yaml` 3 节哈希。
- 验证：targeted pairing 1 对一致；全量 1496 对全一致；`verify-md-wrap` 3096 文件无硬折行；oxlint/vitest 不涉（纯 md）。

## 2026-12-22 收口

- 当天 2 个提交：`4c7140c2` macOS 菜单栏图标、`4e5df75a` 中文 README 配对补课。`origin/desktop_dev` 齐平、工作区干净、无残留进程（dev app 已 `--stop`）；fork Actions 关，`gh run list` 无结果，CI 只能标「无法确认」；本地 typecheck / oxlint / vitest 全过。

## 2026-12-23 午间 昨天加托盘 PNG 漏改了一条打包测试

- 按昨天记的「明天第一件事」跑了一遍全量 `npx vitest run apps/desktop/tests`：2124 passed / 1 failed —— `macos-signature.spec.ts` 的 `loads release identifiers from the environment and requires code signing` 断言 `config.extraResources` 长度为 2，加了 `tray-macos.png` / `tray-macos@2x.png` 后变成 4。昨天只跑了 `installer-packaging.spec` / `tray*.spec`，没跑全量，所以漏了。
- 改法：断言改成按顺序比 `to` 四个条目（`runtime`, `icon.png`, `tray-macos.png`, `tray-macos@2x.png`），保留原来对 `runtime` 的 `from` 检查。
- 顺手：`apps/desktop/src/main.ts:829` 那条 `eslint-disable-next-line @typescript-eslint/no-unnecessary-condition` 在 staged 配置下报 unused（普通 oxlint 不报，所以之前没看见）→ 删掉，留一行普通注释。
- 验证：`macos-signature.spec.ts` 17 passed；全量 desktop 2125 passed / 31 skipped；staged-config oxlint 0 错。
- 信号：dev userData 的 `desktop/settings.json` 里没有 `globalShortcut`（用户还没改过唤起键 / 没按过？看不出来）；phone_link 没查。

## 2026-12-23 傍晚 设置页加「登录时启动」开关

- 由头：翻 `packages/client/ui-settings-general/src/client/index.ts` 的 `desktop-summon-key` 行——General → Interaction 有唤起键、没有开机自启。用 Electron 的 `app.getLoginItemSettings().openAtLogin` / `app.setLoginItemSettings({ openAtLogin })`，只 Windows/macOS 暴露（Linux 无登录项，行直接不显示），不存 `settings.json`。
- 改法：`packages/client/ui-settings-general/src/types.ts` 新 `DesktopLoginItemBridge { get(): Promise<boolean>; set(enabled: boolean): Promise<void> }`；`apps/desktop/src/ipc.ts` 加通道 `dsh-desktop:login-item-get` / `dsh-desktop:login-item-set` 与 `DshDesktopProductApi.loginItem?`；`preload-app.ts` 仅 `process.platform === 'darwin' || 'win32'` 时暴露；`main.ts` 在 `setAsDefaultProtocolClient` 前加两个 `ipcMain.handle`（都 `assertProductSender(event)`，set 校验 boolean 否则 TypeError）；新组件 `packages/client/ui-settings-general/src/client/LoginItemRow.tsx` + `LoginItemRow.module.css`，注册进 `settings.general.group.interaction.item`（id `desktop-login-item`, order 101, locale NS）；`locales.ts` 八种语言各 3 个 key（`desktop.loginItem.title/description/failed`）；`apps/desktop/README.md` 与 `README.zh.md` 的 local-desktop-settings 节各加一段并 `verify-translation-pairing.ts --write`。
- 测试：新增 `packages/client/ui-settings-general/tests/login-item-row.client.spec.tsx` 3 条（读状态并切换、写失败保留原值并显示错误、读失败显示关）；`npx vitest run packages/client/ui-settings-general/tests` 13 files 129 passed；新 spec 3 passed；`npx tsx scripts/build.ts --scope typecheck` 5 gates 过；`verify-client-ui-i18n` 1511 files 绿；`verify-md-wrap` 3096 files 过。
- 没做：真机上点一次开关看系统登录项真变了没（dev app 的登录项名可能是 Electron，别被吓到）。

## 2026-12-23 收口

- 当天 2 个提交：`b377cd34` 修 macOS 打包测试（多两个托盘 PNG 后 extraResources 变 4 条）、`7a930a72` 设置页「登录时启动」开关。`origin/desktop_dev` 齐平、工作区干净；fork Actions 关、`gh run list` 无结果，CI 无法确认；本地 settings-general 129 + 新 spec 3 测试、typecheck 5 gates、client i18n、README pairing、md-wrap 全过。

## 2026-12-24 午间 真机点「登录时启动」：macOS 静默拒绝，改成写后回读

- 按昨天记的第一件事开 dev app（`dev-desktop.sh --build`，web 50835，main inspector 9229）：用 `BrowserWindow.getAllWindows()[0].webContents.executeJavaScript("window.dshDesktop.loginItem.set(true)")` 真调一次。Preload 通道通了，但 `app.getLoginItemSettings()` 前后都是 `{"status":"not-found","openAtLogin":false}`，等几分钟不变，`osascript` 登录项列表还是只有 豆包、夸克 → macOS 对未签名 / 不在 Applications 里的 dev bundle 静默拒绝，`setLoginItemSettings` 不抛错。
- 改法：`apps/desktop/src/main.ts` 的 `loginItemSet` handler 在 `app.setLoginItemSettings({ openAtLogin: enabled })` 后回读 `app.getLoginItemSettings().openAtLogin`，跟 `enabled` 不一致就 `throw new Error(\`the login item stayed disabled after asking for enabled\`)` → 渲染器 catch 到，开关回弹并显示错误行。
- 验证：`pnpm run build:artifacts` 后重起 dev app，再调 `window.dshDesktop.loginItem.set(true)` 得到 `Error invoking remote method 'dsh-desktop:login-item-set': Error: the login item stayed disabled after asking for enabled`；`build.ts --scope typecheck` 5 gates 过；README 双语补上回读句、重记 pairing。
- 还没确认：打包/签名后的 app 里能不能真注册登录项（dev 包不行）。

## 2026-12-24 傍晚 登录项读写抽成 login-item.ts，补 3 条测试

- 午间那段「写后回读」直接塞在 `main.ts` 的 `loginItemSet` handler 里，测试碰不到。抽成 `apps/desktop/src/login-item.ts`：`LoginItemHost { getLoginItemSettings(): { openAtLogin: boolean }; setLoginItemSettings(settings: { openAtLogin: boolean }): void }`、`readLoginItem(host)`、`writeLoginItem(host, enabled)`（写后回读，不一致就抛 `the login item stayed … after asking for …`）；`main.ts` 两个 handler 改成调它们。
- 新增 `apps/desktop/tests/login-item.spec.ts` 3 条：读、写并确认、写后状态没变时抛错。
- 验证：`npx vitest run apps/desktop/tests/login-item.spec.ts` 3 passed；oxlint（staged 配置）0 warnings 0 errors；`build.ts --scope typecheck` 5 gates 过。
- 行为没变（午间已在 dev app 里实测过报错路径），只是可测了。

## 2026-12-24 收口

- 当天 2 个提交：`9ac20c4c` 登录项写后回读（dev 包静默拒绝会变成报错）、`9e6c93d8` 把登录项读写抽成 login-item.ts 并补 3 条测试。`origin/desktop_dev` 齐平、工作区干净、无残留下进程；fork Actions 关，`gh run list` 无结果，CI 无法确认。
- 用户还在试手机配对：Web 版入口 `http://192.168.31.160:3099/?token=…`（桌面设置里没有「远程连接」项——桌面窗口不显示这一节）；`~/.dsh/storages/remote_config` 还是 12-17 的，没看到新批准。

## 2026-12-25 午间 打包装进 /Applications 验登录项：真能注册

- 由头：昨天 dev 包调 `loginItem.set(true)` 后 macOS 静默不注册（`status: not-found`），得用打包进 /Applications 的 app 验。
- 打包：`pnpm run package:desktop:mac:arm64:unsigned` 踩两坑——(1) shared-texture 的 clang++ 找不到 `algorithm`，要 `export CPLUS_INCLUDE_PATH=/Library/Developer/CommandLineTools/SDKs/MacOSX.sdk/usr/include/c++/v1`；(2) builder 自己 ad-hoc 签被 iCloud 属性打断 → `apps/desktop/scripts/electron-builder-config.mjs` 里 unsigned 的 `identity` 改成 `null`（phone_link 分支 `0032ecbb` 修过，desktop_dev 没有，这次补上）。产物 `apps/desktop/.desktop-build/targets/mac-arm64/unsigned-artifacts/mac-arm64/DeepSeek Harness.app`。
- 装到 /Applications 验：`ditto` 到 /tmp → `xattr -cr` → `codesign --force --deep --sign -` → `codesign --verify --deep --strict` 过 → 拷到 `/Applications/DeepSeek Harness Test.app`（没碰正式安装的 0.3.0-rc.4），隔离 `--user-data-dir=/tmp/dsh-pkg-1225-userdata` + dev 的 `DSH_HOME`，带 `--inspect=127.0.0.1:9229` 启动（日志有 `global shortcut Alt+Command+Space registered`、`dsh web: http://127.0.0.1:55445/?token=…`）。
- 结果：inspector 调 `window.dshDesktop.loginItem.set(true)` → `app.getLoginItemSettings()` 从 `{"status":"not-found","openAtLogin":false}` 变 `{"status":"enabled","openAtLogin":true}`；再 `set(false)` → `{"status":"not-registered","openAtLogin":false}`。**打包且放 /Applications 的 app 能注册也能注销 → 桌面那个开关这条路是通的。**
- 收尾：`pkill -f "DeepSeek Harness Test.app"`，测试 app 移回 /tmp；正式安装的 app 没动。没做：重启后是否真自启。

## 2026-12-25 傍晚 登录时启动：窗口不弹出来（留在菜单栏）

- 接着午间的登录项验证：macOS 从登录项启动 app 是用户刚进桌面那一下，不该把窗口糊到脸上。`app.getLoginItemSettings().wasOpenedAtLogin` 只有 macOS 有；Linux 上 `getLoginItemSettings` 这个 API 不存在，只能在 darwin 分支里调。
- 改法：`apps/desktop/src/login-item.ts` 新 `startsHiddenAtLogin(platform, openedAtLogin)`；`main()` 里 `const startHidden = startsHiddenAtLogin(process.platform, process.platform === 'darwin' && app.getLoginItemSettings().wasOpenedAtLogin)`；`enterWorkspace` 多一个 `show` 选项，`openInitialWindow` 在 `startHidden` 时 `enterWorkspace({ show: false })`，欢迎窗路径走完 `welcomeWindow?.hide()` 并打一行 `desktop: opened at login; staying in the background until the window is summoned`。
- 测试：`login-item.spec.ts` 加一条 `startsHiddenAtLogin`（darwin+true → true；darwin+false、win32、linux → false）；给 `main-startup.spec.ts` / `welcome-startup.spec.ts` 的 electron app mock 补 `getLoginItemSettings`（`main()` 一进门就调，原来没有 → 两份 spec 全红 193 failed）；`macos-signature.spec.ts` 的 unsigned `identity` 断言改 null（午间那条 builder 改动的尾巴，全量跑出来才看到）。
- 验证：单测 2 passed；macos-signature 17 passed；全量 `vitest run apps/desktop/tests` → 1 file / 2 failed（就是 identity 断言），改完重跑该文件 17 passed；typecheck 5 gates 过；oxlint 改动文件 0 错（main.ts 的 no-unnecessary-condition 是改前就有的）。dev app 正常启动 `wasOpenedAtLogin:false`、主窗口 visible=true（没被误藏）。
- README 双语改写登录项段：`macOS 上由登录项启动时窗口不弹出，用菜单栏图标或唤起键打开`，并 `verify-translation-pairing --write` 重记。
- 没做：真机「登录时由系统启动」没法模拟（wasOpenedAtLogin 只有登录那一下才为 true），只测了 helper 和 mock。

## 2026-12-26 午间 把「登录时启动要藏窗口」的接线也测住

- 为什么：昨天只测了 helper，`main()` 里 `enterWorkspace({ show: !startHidden })` 和那行 console.info 没人管；真机没法模拟 `wasOpenedAtLogin`。在 `main-startup.spec.ts` 加一条 boot 级测试：`vi.stubGlobal('process', { ...process, platform: 'darwin' })` + `harness.app.getLoginItemSettings = () => ({ openAtLogin: true, wasOpenedAtLogin: true })`，`await readyForUpdate()` 后 `await vi.advanceTimersByTimeAsync(0)`（不然 console.info 还没打），断言 `window.show` 没被调、有那行日志。
- 踩坑：`harness.reset()` 不管 `getLoginItemSettings` → 后面的 4 个 Host theme on darwin 和 1 个 darwin `--updated` 测试全挂（他们在等 `window.shown.promise`）；在 `harness.reset()` 里把它重设回 `{ openAtLogin: false, wasOpenedAtLogin: false }` 后恢复。
- 验证：`npx vitest run apps/desktop/tests` → 168 passed / 4 skipped，2130 passed / 31 skipped。当天只动测试。
- 手机配对仍没批（`~/.dsh/storages/remote_config` mtime 12-17）。

## 2026-12-26 傍晚 隐藏启动时 dev 版别再弹 DevTools

- 由头：真机静默登录启动和手机配对都要用户动手，翻 `main()` 时看到 `enterWorkspace()` 末尾的 `openDevTools({ mode: 'detach' })` 只看 `activate && development`——登录隐藏启动时 `show=false` 但 `activate` 还是 true，dev 版（`!app.isPackaged`）会在桌面弹出一个 DevTools 窗，正好把「别弹窗」这件事拆了。
- 还有第二处：`main()` 末尾后端起来后，`if (window !== undefined && development && …) window.webContents.openDevTools(…)` 也是无条件开。两处都改成只在窗口真的会显示时开：第一处加 `show &&`，第二处加 `!startHidden &&`。
- 测试：`main-startup.spec.ts` 在登录隐藏测试后面加一条 `does not open DevTools from a hidden development start`：`isPackaged = false` + darwin + `wasOpenedAtLogin: true` → `window.webContents.openDevTools` 没被调。改之前这条挂（called 1 times），改完 191 passed。
- 验证：`npx vitest run apps/desktop/tests/main-startup.spec.ts` 191 passed；全量 `apps/desktop/tests` 2131 passed / 31 skipped（+1）；pre-push typecheck 5 gates 过。
- 没做：正常（非隐藏）dev 启动仍会开 DevTools，行为不变。

## 2026-12-26 收口

- 当天 2 个提交：`458be19a` 登录隐藏启动的 boot 级测试（`main-startup.spec.ts`），`f63e01ed` 隐藏启动时 dev 版不再自动弹 DevTools（两处 openDevTools 都只在窗口真会显示时开，+1 条 boot 测试）。
- 验证：`npx vitest run apps/desktop/tests` → 2131 passed / 31 skipped；pre-push typecheck 5 gates 过；工作区干净、`origin/desktop_dev` 齐平、0 领先。
- CI 无法确认：fork 的 Actions 关着，`gh run list -R hexinzxq/deepseek-harness-hx --limit 1` 无结果。
- 手机配对仍未批（`~/.dsh/storages/remote_config/snapshots/current.json` 还是 12-17 的）。

## 2026-12-27 午间 唤起键录制：Esc 不再顺手关掉别的东西，点别处会取消

- 由头：`SummonKeyRow` 录制时把 `keydown` 挂在 window 捕获阶段，按 Esc「取消」时没 `preventDefault`/`stopPropagation`——设置页/对话框自己的 Esc 处理也会跟着收到（文案说「Esc 取消」，实际还会干别的）；另外点一下别处（比如设置里别的开关、链接）录制还继续挂着，之后敲的键会被当成组合键录进去。
- 改：Esc 分支先 `event.preventDefault(); event.stopPropagation()` 再收工；录制期间加一个 window 上的 `mousedown` 捕获监听，目标不在这一行里就 `setRecording(false)`（那一行加 `rowRef`）。行内点击（录制按钮）不受影响。
- 测试：新建 `packages/client/ui-settings-general/tests/summon-key-row.client.spec.tsx` 3 条：Ctrl+K 录进 `set('Control+K')`、Esc 取消且 `document.body` 上的 keydown 监听收不到、点外面取消后按键不再触发 `set`（这个组件之前完全没有 spec）。
- 验证：`npx vitest run packages/client/ui-settings-general/tests` 15 files / 135 passed；pre-push typecheck 5 gates 过。

## 2026-12-27 傍晚 唤起键录制：切到别的应用就停

- 接着午间的录制收尾：窗口失焦（用户切到别的应用/点了别的窗口）后录制还在挂着，回来再按别的键就会被当成组合键录进去。录制期间加 `window` 的 `blur` 监听 → `setRecording(false)`（和 Esc、点行外一样）。
- 测试：`summon-key-row.client.spec.tsx` 加第 4 条：开始录制后 `window` 触发 `blur`，按钮回到「未启用」，再派发 `Control+K` 不调 `set`。
- 验证：该 spec 4 passed；`npx vitest run packages/client/ui-settings-general/tests` 15 files / 135 passed；pre-push typecheck 5 gates 过。
- 没做：真机按键手测（等用户）；配对/静默登录启动仍要用户动手。

## 2026-12-27 收口

- 当天 2 个提交：`37d8b629` 唤起键录制按 Esc 不再漏事件、点行外取消，`f6692763` 窗口失焦也停止录制；新建 `summon-key-row.client.spec.tsx`（4 条）。
- 验证：settings-general 15 files / 136 passed；pre-push typecheck 5 gates 过；工作区干净、`origin/desktop_dev` 齐平、0 领先。
- CI 无法确认：fork 的 Actions 关着，`gh run list -R hexinzxq/deepseek-harness-hx --limit 1` 无结果。
- 手机配对仍未批（remote_config 还是 12-17 的）；机器已连续开机 1 天 12 小时，没有重启过。

## 2026-12-28 午间 唤起键：「关闭」按钮也要停掉录制

- 由头：昨天地把录制改成「Esc / 点行外 / 窗口失焦」会取消，但录制中再点这一行的「关闭」按钮（点它在行内，不算点外面）只把快捷键清掉了，录制状态还挂着——按钮还写着「按下组合键…」，接下来敲的键还会被录进去。
- 改：`SummonKeyRow` 的「关闭」`onClick` 里先 `setRecording(false)` 再走原来的 `set(null)`。
- 测试：`summon-key-row.client.spec.tsx` 加 `describe('SummonKeyRow clear while recording')` 一条：`get()` 返回 `Control+K`，点录制后再点「关闭」→ `set(null)` 被调、按钮回到「未启用」。改之前这条挂（Expected "Off", Received "Control+K"——因为 subscribe 桩没回推）。测试里 subscribe 桩改成会把 `set` 的结果回推，和真壳一样。
- 验证：`npx vitest run packages/client/ui-settings-general/tests` 15 files / 137 passed；pre-push typecheck 5 gates 过。

## 2026-12-28 傍晚 登录时启动开关：回到窗口时重新读一次系统状态

- 由头：`LoginItemRow` 只在挂载时 `get()` 一次。macOS 的「登录项」用户也能在 系统设置 → 通用 → 登录项 里自己关掉/打开，回到应用里这一行的开关还是老样子（开着却实际已经关了）。
- 改：读状态抽成 `read()`，挂载时读一次，并给 `window` 加 `focus` 监听——窗口重新拿到焦点就再 `read()` 一次（返回后显示系统里的真实状态）。卸载时摘掉监听。
- 测试：`login-item-row.client.spec.tsx` 加一条 `re-reads the state when the window regains focus`：`get` 先 true、之后改 false，派发 `window` 的 `focus` 事件后开关变成 `aria-checked=false`。
- 验证：该 spec 4 passed；`npx vitest run packages/client/ui-settings-general/tests` 15 files / 138 passed；pre-push typecheck 5 gates 过。

## 2026-12-28 收口

- 当天 2 个提交：`0d3ced5c` 唤起键录制中点「关闭」也停止录制，`00bc8c7c` 登录项开关在窗口重新获得焦点时重读系统状态；各加 1 条 component 测试。
- 验证：`npx vitest run packages/client/ui-settings-general/tests` 15 files / 138 passed；pre-push typecheck 5 gates 过；工作区干净、`origin/desktop_dev` 齐平、0 领先。
- CI 无法确认：fork Actions 关着，`gh run list -R hexinzxq/deepseek-harness-hx --limit 1` 无结果。
- 手机配对仍未批（remote_config 还是 12-17）；机器已连续开机 2 天 12 小时，没重启过。

## 2026-12-29 午间 唤起键被占的通知：把菜单位置说成界面上真有的名字

- 由头：唤起键被别的应用占用时，启动会弹通知「去 设置 → 通用 → 交互与快捷键 里换一个」。界面上的实际名字是：对话框标题（en Settings / zh 设置 / ja 設定 / es Configuración / fr Paramètres / de Einstellungen / ru Настройки / pt Configurações）、导航项 `general.nav`（zh 通用设置）、分组 `general.group.interaction`（zh 交互与快捷键）。日/西/法/德/葡五个 locale 的分组名都被缩写或写错（ja 说「操作とショートカット」实际是「操作とキーボードショートカット」，de 写成 Tastenkürzel 实际 Tastaturkürzel），西语和法语还把对话框标题写成了 Ajustes / Réglages，用户在界面上找不到这个名字。
- 改：`apps/desktop/src/locale.ts` 里 ja / es / fr / de / pt 五条 `summonKeyTakenBody` 改成和 `ui-settings-general` 的真实字典一致；en / zh / ru 原本就对。
- 测试：`apps/desktop/tests/locale.spec.ts` 新增 `sends the user to names the settings page actually shows`，对 8 个 locale 断言通知里包含 `ui-settings-general/src/client/locales.ts` 的 `title` / `general.nav` / `general.group.interaction`（改前挂在 ja，改后过）。
- 验证：`npx vitest run apps/desktop/tests` 168 passed / 4 skipped，2132 passed / 31 skipped；pre-push typecheck 5 gates 过。

## 2026-12-29 傍晚 唤起键点「关闭」之后，重启还会自己开回来

- 缺陷：`main.ts` 的 `globalShortcutSet` 处理器把「关闭」换算成 `undefined` 交给 `saveGlobalShortcut(undefined)`，而那条路径把 `globalShortcut` 这个 key 从 settings.json 里删掉了。删掉 = 「没有偏好」→ 下次启动 `resolveGlobalShortcut(env, platform, undefined)` 又回到平台默认 `Alt+Command+Space`。所以界面上写「未启用」、当下也确实关了，重启之后默认快捷键又活了。用来表示「关」的其实是空串（`resolveGlobalShortcut` 里 `trimmed === '' → undefined`）。
- 改：`settings-file.ts` 的 `saveGlobalShortcut(accelerator: string)` 不再接受 `undefined` 也不删 key，直接写（空串 = 关）；`mutate` 的 `shortcut` 请求不再摘掉字段。`main.ts` 把 `trimmed`（清空即 `''`）交给它存。旧测试 `saveGlobalShortcut(undefined)` 的期望改成存 `globalShortcut: ''`。
- 测试：`global-shortcut.spec.ts` 加 `keeps a turned-off summon key off when the app starts again`（存空串 → 读回 value '' → resolve 为 undefined）；`main-startup.spec.ts` 加 `records a cleared summon key as off so the next launch does not restore the default`（走 `DESKTOP_IPC.globalShortcutSet` 传 null → 返回 applied/null，settings.json 里 `globalShortcut === ''`；旧代码那里没有这个 key，断言会挂）。
- 验证：`npx vitest run apps/desktop/tests/global-shortcut.spec.ts apps/desktop/tests/settings-file.spec.ts apps/desktop/tests/main-startup.spec.ts` 3 files / 230 passed；pre-push typecheck 5 gates 过。

## 2026-12-29 收口

- 当天 2 个提交：`a58f0ceb` 唤起键被占的通知在 5 个 locale 里改叫界面真有的分组名/对话框标题（加 locale 一致性测试）；`82ef83e0` 「关闭」唤起键改成存空串，别再把 key 删掉让重启又回默认（加 restart round-trip 与 IPC handler 测试）。
- 验证：`npx vitest run apps/desktop/tests` 2132 passed / 31 skipped；pre-push typecheck 5 gates 过；工作区干净、`origin/desktop_dev` 齐平、0 领先。
- CI 无法确认：fork Actions 关着，`gh run list -R hexinzxq/deepseek-harness-hx --limit 1` 无输出。
- 手机配对仍未批（remote_config 还是 12-17）；机器已连续开机 3 天 12 小时，没重启过。
- 注意到 `apps/desktop/lib/` 里的构建产物还是旧的（只跑了 typecheck，没跑 `build:artifacts`），下次要真跑 dev app 前记得先 build。

## 明天第一件事

1. 看用户有没有在浏览器版 设置 → 远程连接 → 配对申请 里批手机那一下（批了就 pair-check 看 `completed`）。
2. 真机验一次「登录时启动」的静默启动：把 `/tmp/dshpkg-1225/DeepSeek Harness Test.app` 装回 /Applications，`loginItem.set(true)`，注销/登录（或重启）看是不是不弹窗、只留在菜单栏（`wasOpenedAtLogin` 只有那时才为 true）。
3. 上面两条都动不了的话，自己找一个 desktop_dev 的小口子做。

## 2026-12-30 午间 录唤起键时按 ⌘Q 会先退出应用

- 缺陷：设置页「唤起键」录制只监听 window 的 keydown；⌘Q、⌘W、⌘, 这类有菜单加速键的组合在到页面之前就被应用菜单处理（退出/关窗/开设置），根本录不上。快捷键编辑器录制时会调 `window.webContents.setIgnoreMenuShortcuts(true)`（`DESKTOP_IPC.shortcutsRecording`），唤起键录制没调。
- 改：`DesktopGlobalShortcutBridge` / `SummonKeyRowInjected` 加 `recording(active: boolean): Promise<void>`；preload 调新 IPC `DESKTOP_IPC.globalShortcutRecording`，main 里 `assertProductSender` 后 `event.sender.setIgnoreMenuShortcuts(active)`；`SummonKeyRow` 的录制 effect 开始时 `recording(true)`、清理时 `recording(false)`（`recording` 与状态同名，注入 prop 改名 `reportRecording`）；`apps/desktop/README{,.zh}.md` 各补一句录制时忽略菜单快捷键。
- 测试：`summon-key-row.client.spec.tsx` 加 `suspends the window menu accelerators only while recording`（6 tests）；`main-startup.spec.ts` 加 `ignores native menu accelerators only while the summon key is being recorded`（193 tests）；`global-shortcut.spec.ts` 5 tests 照过。
- 验证：`pnpm run build:artifacts` 成功（27.7s，408 client artifact）；`dev-desktop.sh --build` 第一次 codesign 被 xattr 挡住、重试后起，日志有 `global shortcut Alt+Command+Space registered` 与 `dsh web: http://127.0.0.1:55456`。

## 2026-12-30 傍晚 真机验「关闭唤起键之后重启不会复活」

- 起 dev app（`dev-desktop.sh`，不 `--build`，用午间 build:artifacts 的产物）：日志有 `global shortcut Alt+Command+Space registered`。
- 通过渲染进程 inspector（9222 CDP）调 `window.dshDesktop.globalShortcut.set(null)` → `{kind:"applied",accelerator:null}`；`…/.desktop-dev/electron-user-data/desktop/settings.json` 里写进 `"globalShortcut": ""`，`get()` 变 null。
- `dev-desktop.sh --stop` 后重起：日志只有 `dsh web: http://127.0.0.1:52920/?token=…`，没有 `global shortcut … registered`；CDP 读 `get()` 还是 null → 12-29 的修复真机上成立，关了就不再回到默认。
- 随后 `set('Alt+Command+Space')` 恢复开发环境默认值并停下 dev app。注意这份产物不含午间的 recording 修复（那之后没再 build）。

## 2026-12-30 收口

- 当天 2 个提交：`3fc87145` 唤起键录制时窗口忽略自己的菜单快捷键（⌘Q 不再退出应用，而是被录下来）；`863c99ae` ITERATIONS 记下真机验证（`globalShortcut.set(null)` 后重启，`registered` 日志消失、`get()` 仍为 null）。
- 验证：`npx vitest run packages/client/ui-settings-general/tests apps/desktop/tests` 2274 passed / 31 skipped；pre-push typecheck 5 gates 过、lint 0 warning；`build:artifacts` 27.7s 成功（408 client artifacts）；dev app 起过，日志有 `global shortcut Alt+Command+Space registered`、`dsh web: http://127.0.0.1:55456`。
- CI 无法确认（fork Actions 关着，`gh run list -R hexinzxq/deepseek-harness-hx --limit 1` 无输出）。工作区干净、`origin/desktop_dev` 齐平、0 领先。
- 手机配对仍未批（remote_config 12-17）；dev app 下的产物不含午间的 recording 修复（那之后没再 build）。

## 明天第一件事

1. 真机点一次 设置 → 互动 → 唤起键「录制」，按 ⌘Q / ⌘W，确认被录成快捷键而不是退出/关窗（`3fc87145` 的修复，目前只有单测 + typecheck 验过）。
2. 若用户批了手机配对，跑 `pair-check` 看 `completed`；没批就回 `desktop_dev` 找下一个小口子。
3. 真机验「登录时启动」的静默启动（等用户注销/重启时再试）。

## 2027-01-01 午间：录唤起键时菜单加速键仍会抢键——昨天的开关会被键盘处理器清掉

- 缺陷：`3fc87145` 给唤起键行加了 `globalShortcutRecording` 通道，直接 `event.sender.setIgnoreMenuShortcuts(active)`；可 `apps/desktop/src/keyboard.ts` 的 `before-input-event` 每次按键都会按它自己的 `recording` 重新 `setIgnoreMenuShortcuts(recording || match || menuMatch)`。用户按下 ⌘ 这一下就把标志清回 false，再按 Q 菜单照样退出。
- 改：唤起键行不再自带通道，`preload-app.ts` 的 `recording` 改为 invoke 已有的 `DESKTOP_IPC.shortcutsRecording`（快捷键编辑器用的那个开关），删掉新增的 `globalShortcutRecording` IPC（ipc.ts / main.ts）和对应的 main-startup 用例。`keyboard.spec` 里已有「recording 期间按任意键仍 ignore menu」的断言覆盖这条路径。
- 验证：`keyboard.spec` 41 passed、`summon-key-row.client.spec.tsx` + `main-startup.spec.ts` 198 passed。

## 2027-01-01 傍晚：点了录制就监听——开关还没回来，手快的 ⌘Q 仍会被菜单吃掉

- 缺陷：`SummonKeyRow` 的录制 effect 里 `void reportRecording(true)` 不等它回来就挂上 keydown 监听；IPC 往返之间按下的 ⌘Q 还赶得上菜单加速键。快捷键编辑器 (`packages/client/ui-shortcuts/src/client/Editor.tsx:81`) 是 `recording(true).then(() => setNativeReady(true))`，等开关确认后才收键。
- 改：唤起键行也加 `nativeReady`：effect A 等 `reportRecording(true)` 的 promise 兑现再置 true，拒绝则停掉录制；监听 effect 只在 `recording && nativeReady` 时挂；清理时把 nativeReady 归 false。测试的 `startRecording` 改成 `await act(async () => click())`，新增「开关确认前按下的键不写入」和「开关拒绝时就停止录制」两条。
- 验证：`summon-key-row.client.spec.tsx` 8 passed；`ui-settings-general/tests` 15 files / 141 passed。

## 2027-01-01 收口

- 当天 4 个提交：`93bab86b` 唤起键录制改用快捷键编辑器同一个 `shortcutsRecording` 开关（原来自己那条 IPC 会被 keyboard.ts 的 before-input-event 清掉）；`d80f5b87` 等开关确认后才挂 keydown 监听，开关失败就停录。
- 验证：`keyboard.spec` 41 passed；`ui-settings-general/tests` 141 passed；`main-startup.spec` 通过；pre-push typecheck 5 gates 过。
- 工作区干净、`origin/desktop_dev` 齐平（`d80f5b87`）。CI 无法确认（fork Actions 关着）。
- 手机配对仍未批（`~/.dsh/storages/remote_config` 只有 12-17 快照）。

## 明天第一件事

1. 真机点一次 设置 → 互动 → 唤起键「录制」，按 ⌘Q / ⌘W 确认被录成组合键而不是退出/关窗（今天两条修复只有单测验过，还没真机按过）。
2. 没批手机配对就别再碰 phone_link；回 `desktop_dev` 找下一个小口子（可以看唤起键冲突时设置页显示的是行内失败文案还是只有通知）。
3. 真机验「登录时启动」的静默启动（等用户注销/重启时再试）。

## 2027-01-02 午间：唤起键录不了带标点的组合（Ctrl+, 之类）

- 缺陷：`SummonKeyRow` 的 `keyName` 只认字母、数字、F 键、方向键和 Tab/Enter/Escape 那几个名字；按 Ctrl+, 时 `event.key` 是 `,`、`event.code` 是 `Comma`，落不到任何分支 → undefined，录制中按了没反应也没提示。
- 改：加 `PUNCTUATION_KEYS`，按 `event.code` 把 11 个标点映射成 Electron 加速键名（Backquote / Minus / Equal / BracketLeft / BracketRight / Backslash / Semicolon / Quote / Comma / Period / Slash）；spec 加 `records a punctuation key by its physical code`。
- 验证：`summon-key-row.client.spec.tsx` 9 passed；`build:artifacts` 后起 dev app，CDP 在 设置 → 通用设置 → 交互与快捷键 里点「录制」→ 合成 keydown Ctrl+, → 按钮显示 `Control+,`、日志 `global shortcut Control+, registered`；随后 `dshDesktop.globalShortcut.set('Alt+Command+Space')` 恢复默认；`dev-desktop.sh --stop` 停掉。此前也顺手用同样方式录过一次 Command+Space（日志 `global shortcut Command+Space registered`），随后已恢复默认——说明录制→注册→回显整条链路在真 app 里是通的。

## 2027-01-02 傍晚：唤起键启动时就被占——设置页只显示「开着」，看不出没生效

- 缺陷：启动时 `applySummonKey(initial)` 失败（taken / invalid）只弹一条通知 + console.error，`storedSummonKey` 仍设成那个配置值，`globalShortcutGet` 只回一个字符串。设置页于是把已被占的组合键照常显示成开着的（旁边还有关闭按钮），错过通知的人只当它坏了。
- 改：`DesktopGlobalShortcutBridge.get()` 返回 `DesktopGlobalShortcutState { accelerator: string | null, available: boolean }`（`packages/client/ui-settings-general/src/types.ts`，`apps/desktop/src/ipc.ts` re-export、preload 同步）；main 的 `globalShortcutGet` 用 `available: storedSummonKey === null || summonKey !== null`（存的和真正注册的不一致 = 启动被拒）；`SummonKeyRow` 见 `available` 为 false 就在描述下面显示行内 alert `desktop.summon.unavailable`（8 个 locale 各加一条），subscribe 收到变更（重新录/关闭）时清掉。测试 `get` stub 改成对象并加 `warns when the stored combination was taken at startup…`。
- 验证：`summon-key-row.client.spec.tsx` 10 passed；`ui-settings-general/tests` 15 files / 143 passed；`main-startup.spec.ts` 192 passed；`npx tsx scripts/build.ts --scope typecheck` 5 gates 过。

## 2027-01-02 收口

- 当天 2 个提交：`de9d2482` 唤起键录制认得标点键（Ctrl+, 之类）、`162680d5` 启动时唤起键被占要在设置页行内提示（`globalShortcut.get()` 带 `available`）。
- 验证：typecheck 5 gates；`ui-settings-general/tests` 143、`main-startup.spec` 192、`summon-key-row` 10 passed；dev app 里 CDP 实测 Ctrl+, 录制 → 注册 → 恢复默认。
- 工作区干净、`origin/desktop_dev` 齐平（`162680d5`）。CI 无法确认（fork Actions 关着）。
- 手机配对仍未批。

## 明天第一件事

1. 真机在设置 → 通用设置 → 交互与快捷键 点「录制」后实体按 ⌘Q，确认是录成组合键而不是退出（午间只用 CDP 合成过 keydown）。
2. 再录一个被别处占用的组合，看行内失败文案与重新打开设置页后的 `available` 警告是否一致。
