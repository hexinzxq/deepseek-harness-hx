# phone_link

手机（PWA）遥控这台 Mac 上的 DSH。计划见 [PLAN.md](PLAN.md)。

## 现在有什么

**主路径**：`dsh web` 自己就有设备配对——手机打开 `/?login=qr` 拿一次性票据，桌面在 设置 → 远程连接 批准一次，手机拿到 30 天的 remote cookie。`run.sh` 和常驻 agent 默认只起这个（`DSH_PHONE_LINK_GATEWAY=off`），`check-lan.sh` 验手机要用的四条路径。网关（下面）只是备用入口，默认不启动。

`gateway.mjs`：一个零依赖的反向代理（`DSH_PHONE_LINK_GATEWAY=on` 才起）。它替你拿住 `dsh web` 的启动 token，
在终端打一个 6 位配对码；手机打开 `/pair` 输一次性码，拿到一个 90 天的
签名 Cookie，之后整站（HTTP 与 WebSocket）都经它转发。

为什么不让手机直接用 token URL：

- 43 位 token 在手机上敲不动；
- 主屏幕上的 PWA 和 Safari 的 Cookie 是两份存储，Safari 里登录过，装好的 App 里还要再登一次——配对页在哪个上下文打开都能种 Cookie。

## 跑起来

```sh
# 1) 起上游，绑一个具体地址（dsh web 拒绝 0.0.0.0）
cd <repo> && pnpm run start:web -- --no-open --port 3099 --host 192.168.31.160
# 终端会打印带 token 的 URL，复制 token

# 2) 起网关
node phone_link/gateway.mjs \
  --upstream http://127.0.0.1:3099 \
  --token <token> \
  --host 192.168.31.160 --port 3080
```

手机连同一个 Wi-Fi，浏览器打开 `http://192.168.31.160:3080/pair`，输终端里的 6 位码。
配对成功后回到 `/`，Safari 分享菜单 → 添加到主屏幕；从主屏幕图标打开时再配对一次即可。

也可以把 `upstream` 和 `token` 存进 `~/.dsh-phone-link.json`（`chmod 600`），
只留 `--host`／`--port` 在命令行：

```json
{ "upstream": "http://127.0.0.1:3099", "token": "…" }
```

## 行为

- 配对码 6 位、10 分钟有效、用过即失效；每次打开 `/pair` 若已过期会生成新码并打在终端。
- 同一个来源地址连错 5 次 → 锁定 60 秒（429），并顺手把当前配对码作废（否则暴力试到 5 万次也能撞上）；
  每次尝试都写一行 `pair failed from <ip> (n/5)` / `pair ok from <ip>`。
- Cookie `plink` 是 HMAC 签名的时间戳，`HttpOnly; SameSite=Lax; Max-Age=90d`，存 `~/.dsh-phone-link/secret`（首次运行生成，0600）。
- 上游的登录 Cookie 只存在于网关进程内存里，不下发给手机。
- 未配对的 HTTP 请求 303 到 `/pair`；未配对的 WebSocket 直接断开。
- 上游断了返回 502，并写一行 `upstream … failed: …`。

## 真机配对（上游自带的路）

```sh
DSH_PHONE_LINK_WEB_HOST=lan ./phone_link/run.sh     # web 绑 Wi-Fi 地址
node phone_link/pair-check.mjs --url "http://$(ipconfig getifaddr en0):3099"
```

`check-lan.sh` 一条命令检查手机要用的四个地址（配对页、配对脚本、manifest 必须免登录可拿，
app 本体必须仍然 401）；`pair-check.mjs` 用当前的 Wi-Fi 地址申请一次配对，打出 6 位码和手机该打开的地址；
它也能带着桌面端 token 打印审批地址（`--token <web 启动时打印的那串>`）；
在浏览器「设置 → 远程连接 → 配对请求」核对同一个码并允许，脚本下一次轮询就会收起。
配对票据绑在签发它的 authority 上，loopback 申请出来的码手机用不了——所以 web 必须绑到手机能连的地址。

## 只读模式

```sh
node phone_link/gateway.mjs --read-only …   # 或在 config 里写 "readOnly": true
```

`run.sh` 默认就带这个开关（`DSH_PHONE_LINK_MODE=rw` 才放开），因为手机上的审批卡片
还没在真机验证过。配对后的请求里只有 `GET` / `HEAD` 会被转发，其余一律 403
`{"error": "read-only gateway: only GET and HEAD are forwarded"}`。在手机侧「危险动作确认」做好之前，
用这个模式把网关交出去：能看进度、看页面，改不了任何东西。

## 一条命令看状态

```sh
node phone_link/gateway.mjs --status
```

四行：网关在不在（`/pair` 的 HTTP 码）、上游 `dsh web` 能不能用当前 token 换 Cookie、
配对了几台设备、Tailscale 是登录了还是给了授权链接；有访问日志时再补一行最近一次请求。
网关或上游任一不通就 exit 1，方便放进脚本或收口检查。

## 访问日志

每个经网关转发的请求追加一行到 `~/.dsh-phone-link/access.jsonl`：

```json
{"at":"2026-12-05T04:31:02.118Z","device":"1ee72595e0aa531c","ip":"127.0.0.1","method":"GET","path":"/","status":200}
```

手机本身不存数据，这个文件是「它通过网关做了什么」的唯一记录；超过 5 MB 从头清空。
写失败只吞掉这一行，不影响请求——磁盘满不该让代理挂掉。

## 设备列表与吊销

配对成功后网关会在 `~/.dsh-phone-link/devices.json` 记一条设备（首次/最近时间、来源地址），Cookie 里带的是设备 id，所以删掉那条就是吊销：

```sh
node phone_link/gateway.mjs --devices        # 看谁配对过
node phone_link/gateway.mjs --revoke <id>    # 吊销一台
node phone_link/gateway.mjs --revoke all     # 全部吊销
```

正在跑的网关会看见文件变化（按 mtime 重读），不用重启；实测吊销后旧 Cookie 立刻变 303。
这两个命令不需要 token，单独跑就行。

## 监听地址

网关默认同时监听 `127.0.0.1:3080`（给 Tailscale 隧道）与本机 `en0` 的局域网地址（给同一个
Wi-Fi 下的真机试）。要多绑或少绑，改 `run.sh` 里的 `hosts` 数组；`0.0.0.0` 这类通配地址会被
拒绝——理由与 `dsh web` 一样，别把回环服务丢到网络上。

## 开机常驻

```sh
phone_link/install-agent.sh             # 装 LaunchAgent 并立刻启动
phone_link/install-agent.sh --status    # 看是否在跑、dsh web 配对页是否应答（网关默认关）
phone_link/install-agent.sh --uninstall # 卸掉
```

跑的是 `run.sh`：先清掉 3099/3080 上的旧进程，起 `dsh web`（loopback），抓 token 写
`~/.dsh-phone-link/config.json`（077），再前台起网关。LaunchAgent 是
`~/Library/LaunchAgents/local.phone-link.plist`，`RunAtLoad` + `KeepAlive`，
日志 `~/.dsh-phone-link/agent.log`（脚本输出）与 `agent.err`（网关 stderr，配对码在这里）。
崩溃后 launchd 15 秒节流内会重拉；重拉时 token 会重新抓一次。安装会把 `run.sh` 与 `gateway.mjs` 复制到 `~/.dsh-phone-link/agent/`，仓库路径用 `DSH_PHONE_LINK_REPO` 传给脚本，所以切到别的分支（`phone_link/` 不在工作树里）时常驻任务照跑。

## 测试

```sh
node --test phone_link/gateway.test.mjs
```

7 条：未配对请求 303 到 `/pair`；配对页不显示码；错码 400；正确码 303 且签名 Cookie 可验签；
码用一次即废；配对后页面 200；配对后 WebSocket 升级成功、未配对的被断开；
连错 5 次后 429 且当前码作废。

## 还没做

- 配对码只在终端打印，没有二维码；`--code` 固定码方便调试但别长期用。
- 设备列表、按设备吊销、危险动作的手机确认（D3）。
- launchd 常驻（D4）。
- HTTPS：iOS 上 http 加主屏幕能用，但 service worker / 推送需要 HTTPS（计划里给了 Tailscale 与 mkcert 两条路）。
