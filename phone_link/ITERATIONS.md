# phone_link 迭代记录

放在这里而不是 `docs/`：`docs/**/*.md` 受仓库的文档门禁（md-wrap、bilingual pairing、doc budgets）约束，这份是分支内的施工日志，跟 `phone_link/` 的代码放一起，改了直接读。仓库级规矩不变。

## 2026-12-02 D1 环境与可行性

- 装 `node@24`（`/opt/homebrew/opt/node@24`，v24.23.0），`corepack prepare pnpm@11.28.5`；`pnpm install` 37s、`pnpm run typecheck` 186s 5 gates 全绿、`pnpm run build` 32s 10 gates 全绿。
- `dsh web --host 0.0.0.0` 被拒：`unspecified (wildcard) address ... expose remote code execution to the network`；绑 `192.168.31.160:3099` 后打印 `http://192.168.31.160:3099/?token=…`，带 token 303、不带 401。
- 上游 `apps/web` 已自带 `manifest.webmanifest` + 图标 + `apple-mobile-web-app-*`，所以不需要新写壳。
- 提交 `c1fd4383`：计划文档 + `release/` 进 `.gitignore`。

## 2026-12-02 D2a 配对与转发

- `phone_link/gateway.mjs`：零依赖反代。终端打 6 位一次性码，手机 `POST /pair` 换 90 天 HMAC Cookie；HTTP 与 WebSocket 都转发，上游登录 Cookie 只留在网关内存。
- 踩到的真问题：重写 WebSocket 握手时漏了 `Host`，上游回 400；补上 `host: settings.upstream.host` 才 101。
- 手工验证：`/pair` 200 → 对码 303 → 页面 200（46842 字节）→ `manifest.webmanifest` 200 → `ws://…/api/remote.mux` 升级成功、未配对 WS 断开。
- 提交 `4b47214f`、`08559c46`（6 条 `node:test` 用例）、`034344eb`（`run.sh` 抓 token 起两个进程）。

## 2026-12-03 D3a 配对防暴力

- 之前 6 位码没有次数限制，同一网段可以无限试。现在同一来源连错 5 次锁 60 秒并返回 429，到阈值时把当前码作废（避免“试到撞上”的迟到胜利），每次尝试打 `pair failed from <ip> (n/5)`。
- 提交 `0d760c55`；`node --test phone_link/gateway.test.mjs` 7/7。
- 测试自身的坑：锁定测试与其它用例共享 127.0.0.1，先跑会把后面的请求也锁掉，所以把它放到最后，并且循环里同时接受 400/429 直到出现 429。

## 2026-12-03 D4 开机常驻

- `install-agent.sh` 写 `~/Library/LaunchAgents/local.phone-link.plist`（`RunAtLoad` + `KeepAlive` + `ThrottleInterval 15`），跑 `run.sh`：清端口 → 起 `dsh web`（loopback）→ 抓 token 写 `~/.dsh-phone-link/config.json`（077）→ 起网关。
- 两个坑：`run.sh` 写的 config 路径和网关默认读的 `~/.dsh-phone-link.json` 不是同一个（补 `--config`）；KeepAlive 重拉时旧 `dsh web` 还占着 3099（启动前按端口 kill）。
- 验证：`/pair` 200 → 用 `agent.err` 里的码配对 303 → 页面 200；`kill` 网关后 25 秒内 launchd 重拉（新 pid）、重新配对仍 200。
- 提交 `f4f4b652`。

## 卡在哪（下次第一件事）

1. **Tailscale 授权没完成**：`tailscale --socket ~/.dsh-phone-link/tailscaled.sock status` 仍是 `Logged out`，链接 `https://login.tailscale.com/a/g630e06fab8db4208` 需要机主点授权；iPhone 还要装 Tailscale App 加同一 tailnet。授权后做 `tailscale serve --bg http://127.0.0.1:3080`，拿到 `https://dsh-mac.<tailnet>.ts.net`。
2. 网关现在只绑 `127.0.0.1`（等隧道）。要在同一 Wi-Fi 先试真机，把 LaunchAgent 的 `--host` 换成 `192.168.31.160` 再 `--status` 复核。
3. **CI 无法确认**：fork 的 Actions 默认关，且上游 `.github/workflows/ci.yml` 只对 `pull_request` 触发，push 不产生 run。每窗的替代验收是 pre-push 的 `typecheck` + `node --test phone_link/gateway.test.mjs`。

## 待办（按顺序）

- Tailscale 授权 → `tailscale serve` → iPhone 真机配对 → 加主屏幕（有 HTTPS 后可加 service worker 做离线壳）。
- 设备列表与吊销（`~/.dsh-phone-link/devices.json` + `--revoke`）。
- 危险动作的手机确认（写文件、跑命令、发消息）——这一层要在 Host 侧做，不是网关能拦的。
- 打包：`pnpm run package:desktop:mac:arm64` → 产物进 `release/`，打 tag。
- 本项目告一段落时，恢复暂停的 6 个 `skillforge` / `dsh-daily-lab` 定时任务。
