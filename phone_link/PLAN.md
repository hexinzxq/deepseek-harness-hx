# phone_link — 手机 PWA 遥控 DSH 的计划

本分支只做一件事：**让你在手机上（PWA）连上这台 Mac 上的 DSH，发消息、看进度、批准动作**。
桌面端专属能力（CUA、全局快捷键、语音等）在 `desktop_dev` 分支，两边互不干扰；`master` 只同步上游。

## 硬约束（来自机主）

- 手机端形态：**浏览器 PWA**，加到主屏幕，像 App 一样全屏用。
- Mac 常开、不睡眠。
- 只在每天 **12:00–14:00** 与 **18:00–次日 09:00** 干活（定时任务已按这个时段排）。
- 打包产物放仓库根的 `release/` 目录，方便直接下载。
- 本项目做完后，把暂停的 6 个 `skillforge` / `dsh-daily-lab` 定时任务恢复（`schedule_edit action=update active=true`）。

## 架构结论（已验证，别再重造）

上游已经具备"被远程访问"的能力，phone_link 只做薄封装，不自己写 RPC：

1. `dsh web --host <具体 IP> --port <port>` 会打印带 token 的 URL：`http://<ip>:<port>/?token=...`；
   不带 token 一律 401。
2. **通配地址被明确拒绝**：`--host 0.0.0.0` 会报
   `unspecified (wildcard) address ... binding every interface would expose remote code execution to the network`。
   所以绑定本机 LAN 地址（`ipconfig getifaddr en0` → 例如 `192.168.31.160`）。
3. 会话与服务通过 Typert API Gateway（`packages/api/gateway`）+ Connection 走 `/api`；方法级权限由
   `packages/api/remote-access` 的 `RemoteAccessService` 决定。
4. Desktop 壳自己的鉴权是 43 字符 base64url secret + `dsh-desktop-session` Cookie
   （`apps/desktop-host/src/authentication.ts`），与 web 的 token 是两套。

因此 phone_link 的第一版 = **web 服务 + 手机友好的静态壳（PWA manifest / 全屏 meta / 移动端精简界面）+ 配对与信任管理**。

## PWA 与 HTTPS 的现实约束

- `service worker`、离线、Web Push 需要 **secure context**（HTTPS 或 localhost）。局域网 `http://192.168.x.x` 不算。
- iOS Safari 允许把 http 页面"添加到主屏幕"，配 `apple-mobile-web-app-capable` 后可全屏显示——
  这是第一版能接受的最低形态（无离线、无推送）。
- 要真 PWA（离线 + 推送 + 系统级剪贴板），两条路，二选一，等机主确认：
  - **Tailscale Serve**：手机装 Tailscale，Mac 上 `tailscale serve` 反代出 HTTPS。跨网络也能用，证书由 Tailscale 签发。
  - **mkcert 自签**：局域网内 HTTPS，手机装一次根证书。只能在同一个 Wi-Fi 用。
- 本机：已装 Homebrew `tailscale` 1.104.7，以 userspace 模式跑（`~/.dsh-phone-link/tailscaled.sock`），
  等机主在 https://login.tailscale.com/a/g630e06fab8db4208 授权；iPhone 端还需装 Tailscale App 加同一 tailnet。
- 上游 web 已自带 `manifest.webmanifest` + 图标 + `apple-mobile-web-app-*` meta，所以"加主屏幕"不用新写壳。

## 2026-12-07 更正：上游已经有设备配对，网关不该重复造

上游 `packages/client/remote-connection` 实现的就是我们要的东西：手机打开
`/?login=qr`（或匿名页的「配对」卡片）→ 生成请求 → 桌面在 设置 → 远程连接 → 配对请求 里
点「允许/拒绝」→ 手机拿到 30 天 Remote Cookie。匿名路由是 `POST /pairing/request`、
`/pairing/status`、`/pairing/cancel`，`auth: 'anonymous'`，WebServer 另有 Host/Origin/
Fetch-Metadata 检查。

实测（127.0.0.1:3098，带 `Origin` 与 `Sec-Fetch-Site` 头）：

```json
{"id":"3e63cdc1-f33f-419c-be3e-74254d6db5f6","code":"RCE7WVD4",
 "authority":"http://127.0.0.1:3098","sourceIp":"127.0.0.1",
 "expiresInMs":300000,"secret":"…","pollIntervalMs":2000}
```

所以 `phone_link/gateway.mjs` 的配对、Cookie 签发、设备账本、只读档，都是重复实现。
「危险动作确认」上游也有（审批行显示 sourceIp、显示完整权限警告、第一决定生效）。

**结论与调整**：主路径改成「上游配对 + 桌面审批」；网关降级为备用（只读查看、或用
`http://<lan>:3080` 快速看页面而不动设置），不再往上加功能。真机验证走后：
web 绑 LAN 地址 → 手机打开 `http://192.168.31.160:3099/?login=qr` 或用匿名配对卡片 →
桌面设置里批准。

## 里程碑

- [x] **D1 环境**：Node 24.23.0（`/opt/homebrew/opt/node@24`）+ pnpm 11.28.5（corepack）；
      `pnpm install`、`pnpm run typecheck`（186s，5 gates）、`pnpm run build`（32s，10 gates）全绿；
      `dsh web` 绑 `192.168.31.160:3099` 起得来，带 token 303 / 不带 401。
- [x] **D2a 最小连接**：`phone_link/gateway.mjs`——零依赖反代，终端打 6 位一次性配对码，
      手机 `POST /pair` 换 90 天签名 Cookie；HTTP 与 WebSocket 全经它转发，上游登录 Cookie 不下发。
      `node --test phone_link/gateway.test.mjs` 6 条全过（未配对 303→/pair、错码 400、码不可重放、
      配对后页面 200、WS 升级成功、未配对 WS 断开）。验收：本机 curl 真跑过一遍。
- [ ] **D2b 手机实机**（等 Tailscale 授权，暂时用手动 `tailscale serve`）：手机同网 Wi-Fi 打开 `http://<ip>:3080/pair` 配对 → 添加到主屏幕 → 发一句话。
      需要机主报一下手机是 iPhone 还是 Android。
- [x] **D3 安全（部分）**：配对码 5 次/60 秒锁定、设备账本与 `--revoke`、访问日志、`--read-only`
      （`run.sh` 默认只读）。剩下的「危险动作确认」按 `CONFIRM.md` 走 `user-approval`，不在网关做。
- [ ] **D3 安全**：配对码（一次性、限时）→ 换长期 cookie；设备白名单；危险动作（写文件、执行命令、发消息）
      在手机上点确认；所有命令落 `~/.dsh/phone-link/audit.jsonl`。
- [x] **D4 常驻**：`install-agent.sh` 装 LaunchAgent（`RunAtLoad` + `KeepAlive` + 15s 节流），
      `run.sh` 先清端口再起 `dsh web` 与网关；验证过 `kill` 网关后 25 秒内自动重拉、`/pair` 恢复 200、
      重新配对后页面 200。
- [ ] **D5 体验**：手机上的审批卡片、截图回传、语音输入（上游已有 `experimental-speech-to-text`）。
- [ ] **收尾**：`pnpm run package:desktop:mac:arm64` → 产物拷进 `release/`，打 tag；恢复 6 个日更任务。

## 每窗怎么推（给自己看）

1. `git fetch origin && git checkout phone_link && git pull`
2. 读 `docs/ITERATIONS.md` 最后一节，接着做
3. 只做一件能验证的事 → `pnpm run typecheck`（改动面大时 `pnpm run build`）→ 关键路径跑一次真机/真命令
4. `git -c user.name=hexinzxq -c user.email=hexinzxq@users.noreply.github.com push origin phone_link`
5. `gh run list -R hexinzxq/deepseek-harness-hx --limit 1` 确认 CI
6. 在 `docs/ITERATIONS.md` 记账，汇报三行：改了什么 / 为什么 / 怎么验证的

## 待机主确认

1. 手机是 iPhone 还是 Android？（决定"加到主屏幕"的细节与推送能力）
2. 只用同一个 Wi-Fi，还是要从外面也能连？（要跨网络 → 上 Tailscale）
3. HTTP 可接受就先跑，还是直接上 HTTPS？
