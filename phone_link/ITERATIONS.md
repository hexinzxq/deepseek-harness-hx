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

## 2026-12-04 D4b 同时监听回环与局域网

- `--host` 改成可重复，每地址一个 listener（`for (const _ of settings.hosts) serve()`），通配地址 `0.0.0.0`/`::` 直接拒绝，理由与 `dsh web` 一致。
- `run.sh` 绑 `127.0.0.1`（给隧道）加 `ipconfig getifaddr en0`（给同 Wi-Fi 真机）；重装 agent 后 `127.0.0.1:3080/pair` 与 `192.168.31.160:3080/pair` 都 200。
- 8/8 测试（新增「每个地址都服务同一页面」，第二地址用 `::1`——本机 `127.0.0.2` 是 `EADDRNOTAVAIL`）。
- 提交 `22ec6da7`。
- 注意：CC Safety Net 会拦对局域网地址的 POST（`network.upload-remote`），所以真机配对的往返只在 loopback 上自动验证过，局域网侧只验到 GET。

## 2026-12-04 D3b 设备列表与吊销

- Cookie 从「时间戳+签名」改成「设备 id + 时间戳 + 签名」，配对时在 `~/.dsh-phone-link/devices.json` 记该设备，验证时要求 id 仍在表里——删条目即吊销。
- `--devices` / `--revoke <id|all>` 两个命令只读注册表，不需要 token（一开始漏了，它们在 `readSettings()` 之后执行，直接报 `no launch token`）。
- 运行中的网关按文件 mtime 重读注册表（60 秒一次的 last-seen 落盘与这里分开）：否则 `--revoke` 只是改文件，内存里还有，旧 Cookie 仍能进。
- 验证：配对 303 → `--devices` 列出 `1ee72595e0aa531c` → `--revoke all` → 同一 Cookie 立刻 303（不用重启）；8/8 测试（新增「删掉设备后 Cookie 与请求都失效」）。
- 提交 `2f5f5d5a`（+ 前一条 `22ec6da7` 双监听、`2c7cb8cd` 日志）。

## 2026-12-04 收口

- 当天提交：`22ec6da7` 双监听（loopback + LAN）、`2c7cb8cd` 日志、`90bd951c` 设备列表与吊销、`8e41af1a` 测试落盘修正。
- 教训：把 `node --test … | grep` 和 `git commit` 用 `;` 串起来，测试红了照样提交并推上去（`90bd951c` 就是），下一条 `8e41af1a` 才修好。往后测试与提交之间用 `&&`。旁证：pre-push 的 gates 只查类型/空白，不跑 `node --test`，所以它拦不住。
- 明天第一件事：`tailscale --socket ~/.dsh-phone-link/tailscaled.sock status`，若已授权就 `tailscale serve --bg http://127.0.0.1:3080`，拿 `https://dsh-mac.<tailnet>.ts.net` 后做 iPhone 真机配对 + 加主屏幕；仍 `Logged out` 就催一次授权链接，然后继续做「危险动作手机确认」的 Host 侧调研。

## 2026-12-05 D3c 访问日志

- 转发成功的每个请求追加一行 JSON 到 `~/.dsh-phone-link/access.jsonl`（`at/device/ip/method/path/status`），5 MB 上限，写失败只吞这一行。
- 为什么：手机不存数据，出问题时「它到底请求过什么」没有旁证；这也是后面「危险动作确认」要先有的基础。
- 验证：8/8 测试（配对后请求 `/` 必须留下一条含设备 id 的 200 记录）。
- 提交 `9f2a1c8d`。

## 2026-12-05 D5a `--status` 自检

- 四行：网关 `/pair` 码、上游带 token 换 Cookie 的结果、配对设备数、Tailscale 状态（未登录时直接给授权链接）；有日志再加最近一次访问。网关或上游任一不通 exit 1。
- 为什么要：每窗收口都要人肉 `curl` + `tailscale status` + 查日志，三件事该是一条命令；也顺手把「Tailscale 到底授权没有」变成可粘贴的证据。
- 三个坑：`--status` 走 `readSettings()` 会被 `--host`/token 校验拦死（agent 的配置在 `~/.dsh-phone-link/config.json`，默认只读 `~/.dsh-phone-link.json`）；`tailscale status` 未登录时 exit 非零，`execFileSync` 直接抛异常吞掉 stdout，换 `spawnSync` 才读得到 `Logged out` 那两行。
- 验证：9/9 测试（新增两条 `formatStatus` 断言）；真机执行 exit 0，四行齐全，tailnet 那行带授权链接。
- 提交 `ac5b0f75`。

## 2026-12-05 收口

- 当天提交：`8b1aa70d` 访问日志、`a8b45c29` `--status` 自检（README 两节同步）。
- 环境教训：`git push` 报 `SSL_ERROR_SYSCALL` 时先看代理节点——`🔰 手动选择` 指的 `台湾 B07` delay 测试失败（`香港 A03`/`新加坡 A10` 这些旧名字已不存在，查 delay 回 `Resource not found`），换 `加拿大 B01`（328ms）后 `github.com` 直连与代理都 200，重推即过。
- 当天状态：`--status` 输出 `gateway ok` / `upstream ok (HTTP 303)` / `devices none paired` / `tailnet Logged out — https://login.tailscale.com/a/g630e06fab8db4208`。
- 明天第一件事：跑 `node phone_link/gateway.mjs --status`；tailnet 若已授权就 `tailscale serve --bg http://127.0.0.1:3080`，拿 `https://dsh-mac.<tailnet>.ts.net` 做 iPhone 真机配对与加主屏幕；仍 `Logged out` 则继续做「危险动作手机确认」在 Host 侧的调研（读 `packages/guard`、`packages/interaction`、`packages/computer-use` 的现有确认机制，找出手机侧该拦什么）。

## 2026-12-06 D3d 只读模式 + 确认机制调研

- `--read-only`：配对后只转发 `GET`/`HEAD`，其余 403 JSON；作用是把网关先当只读终端交出去。
- 调研结论写进 `phone_link/CONFIRM.md`：审批该走 `packages/interaction/user-approval`（唯一的「人同意」缝），
  网关不该解析 WebSocket 帧做危险动作识别——那是维护一份会漂的私有协议副本。
- 验证：10/10 测试（新增只读用例：`POST` 403、`GET` 200）。
- 提交见 `2026-12-06` 收口条。

## 2026-12-06 D3e 常驻默认只读

- `run.sh` 默认给网关加 `--read-only`，`DSH_PHONE_LINK_MODE=rw` 才放开；理由是手机端的审批卡片还没在真机验证。
- 真实进程验证：重装 agent 后配对 303 → `GET /` 200 → `POST /api/anything` 403 `{"error":"read-only gateway: only GET and HEAD are forwarded"}`；`POST /pair` 不受影响（在只读判断之前处理）。
- 提交见 `2026-12-06` 收口条（当日第二次）。

## 2026-12-06 收口

- 当天提交：`ecd9af5a` 只读模式 + `CONFIRM.md` 确认机制调研、`6b178618` 常驻 agent 默认只读。
- 判断记下来备查：审批不搬进网关。网关只转发 HTTP/WebSocket，解析帧做「危险动作识别」等于维护一份会漂的私有协议副本；
  正确的家是 `packages/interaction/user-approval`（+ `permission-presets`/`action-cards`），剩下的活是 `apps/web` 的窄屏呈现。
- 真机状态：`gateway ok` / `upstream ok` / `devices` 0（收口前吊销过演示设备）/ `tailnet Logged out`。
- 明天第一件事：`node phone_link/gateway.mjs --status`；授权了就 `tailscale serve --bg http://127.0.0.1:3080`，
  真机先打开只读页面，确认审批卡片在小屏可见可点之后再 `DSH_PHONE_LINK_MODE=rw`；没授权就做 `apps/web` 窄屏审批卡片。

## 2026-12-07 D6 发现上游已有配对：网关降级

- 读 `packages/client/remote-connection` 确认：`POST /pairing/request|status|cancel`（匿名）、
  设置里的配对请求卡片（允许/拒绝、sourceIp、完整权限警告）、批准后 30 天 Remote Cookie——我们要的
  「手机 + 桌面确认」上游已经做完，而且比我做的只读档更对。
- 实测申请侧：`curl -X POST -H 'Content-Type: application/json' -H 'Origin: http://127.0.0.1:3098'
  -H 'Sec-Fetch-Site: same-origin' -d '{"id":"<uuid>","secret":"<43 字符 base64url>"}'
  http://127.0.0.1:3098/pairing/request` → 200，回 `code: RCE7WVD4`、`expiresInMs: 300000`；
  不带 Origin/Sec-Fetch-Site 时回 `{"status":"invalid"}`。
- 结论：`gateway.mjs` 的配对/Cookie/设备账本/只读是重复实现，降级为「只读快速查看」的备用入口，
  不再加功能；真机主路径 = web 绑 LAN（或 Tailscale serve）→ 手机配对 → 桌面审批。
- 下一步：真机走一遍上游配对（需要 Tailscale 或同 Wi-Fi + 手机会话），成功后考虑删掉网关里的
  重复部分，只留 `--status` 这类运维便利。

## 2026-12-07 D7 真机配对可操作：LAN 绑定 + 探测脚本

- `run.sh` 加 `DSH_PHONE_LINK_WEB_HOST`（默认 loopback，`lan` 取 `ipconfig getifaddr en0`，也可直接给地址）：
  配对票据绑在签发它的 authority 上，loopback 申请出来的码手机用不了，所以 web 必须绑到手机能连的地址。
- 新增 `phone_link/pair-check.mjs`：生成 id/43 字符 secret → `POST /pairing/request`（带 `origin`、`sec-fetch-site`）
  → 打印 6 位码、过期分钟、手机地址、审批位置 → 每 2 秒 `POST /pairing/status` 直到不再是 pending。
  实测（127.0.0.1:3097）：`code ZMM5SX88`、`expires 5 min`、`status still pending`、exit 1——申请侧真的通了。
- 实测 LAN 绑定：`start:web --host 192.168.31.160 --port 3096` → 日志 `listening on 192.168.31.160`，
  同机 GET `http://192.168.31.160:3096/` 回 401（= 可达、要鉴权），随后关掉临时实例。
- 提交见当日收口条。

## 2026-12-07 收口

- 当天提交：`7f3ee97b` 上游已有配对 → 网关降级；`92ec16dc` LAN 绑定 + `pair-check.mjs`。
  上午的发现改写了计划：主路径是「web 绑 LAN（或 Tailscale）→ 手机 `/?login=qr` → 桌面设置里核对码并允许」。
- 当日验证：`POST /pairing/request` 带 `origin`/`sec-fetch-site` → `code ZMM5SX88`（5 分钟过期，pending）；
  `--host 192.168.31.160` 起 web → `listening on 192.168.31.160`、同机 GET 401（可达、需鉴权）。
- 环境：`gateway ok` / `upstream ok` / `devices 0` / `tailnet Logged out`（`https://login.tailscale.com/a/g630e06fab8db4208`）。
- 明天第一件事：`DSH_PHONE_LINK_WEB_HOST=lan ./phone_link/run.sh`，再 `node phone_link/pair-check.mjs --url "http://$(ipconfig getifaddr en0):3099"`，
  用手机打开同一地址、桌面设置里允许；成功后删掉网关里重复的配对/Cookie/设备账本，只留 `--status`。

## 2026-12-08 D8 LAN authority 下的配对申请已验证

- 把 web 绑到 Wi-Fi 地址起在 3096，用同一个地址跑 `pair-check.mjs`：`code 8C8G2YCS`、`phone http://192.168.31.160:3096/?login=qr`、
  `status still pending`——**配对票据在 LAN authority 下也签发成功**，说明手机侧整条路只差「桌面点一次允许」。
- `pair-check.mjs` 加 `--token`：带上桌面端 token 时额外打印审批地址 `owner http://…/?token=…`；批准后打印「cookie 已签发」。
- 剩下唯一无法自动化的就是审批本身（owner 在设置里点允许），这是安全设计，不是缺口。
- 提交见当日收口条。

## 2026-12-08 D9 常驻 agent 绑到 Wi-Fi：手机可以直接打开

- `install-agent.sh` 把 `DSH_PHONE_LINK_WEB_HOST`、`DSH_PHONE_LINK_MODE` 写进 plist 的 EnvironmentVariables，
  重装时用 `DSH_PHONE_LINK_WEB_HOST=lan ./phone_link/install-agent.sh`；`run.sh` 把网关 upstream 指向
  实际绑定的地址（原来写死 127.0.0.1，web 绑 LAN 后网关会连不上）。
- 实测：`lsof` 显示 `192.168.31.160:3099 (LISTEN)`，同机 GET 回 401（可达、需鉴权）；
  用 agent 的 token 跑 `pair-check --url http://192.168.31.160:3099 --token …` →
  `code CGWP5YJK`、`owner http://192.168.31.160:3099/?token=…`、`status still pending`；
  网关 `http://127.0.0.1:3080/pair` 200。
- 结论：**常驻服务已经是手机可直接访问的形态**，剩下一步是人在页面上点允许。
- 安全提醒：这条路是明文 HTTP + URL 里带 token，dsh 自己会打 `over plain HTTP; restrict this port to a trusted proxy or network`——
  只在家庭网用；外连仍等 Tailscale（`https://login.tailscale.com/a/g630e06fab8db4208`）授权后走 HTTPS。
- 提交见当日收口条。

## 2026-12-08 收口

- 当天提交：`27c8da74` 审批地址 + LAN authority 实测、`03fe8c38` 常驻 agent 绑 Wi-Fi。
- 今日验证：LAN 下也能签发配对码（`8C8G2YCS`/`CGWP5YJK`）；agent 现在 `192.168.31.160:3099 (LISTEN)`，`/pair` 200。
- 待办第一件：用户在手机上打开 `http://192.168.31.160:3099/?login=qr`，在桌面 `/?token=…` 的
  设置 → 远程连接 → 配对请求 里核对码并允许；通过后把网关里重复的配对/Cookie/设备账本删掉，只保留 `--status`。
- 风险记一笔：现在是明文 HTTP + URL 带 token，仅限家庭 Wi-Fi；外连等 Tailscale 授权
  （`https://login.tailscale.com/a/g630e06fab8db4208`，仍未点）。改回 loopback：
  `./phone_link/install-agent.sh`（不带 `DSH_PHONE_LINK_WEB_HOST`）。

## 2026-12-09 D10 网关可以单独关掉

- `run.sh` 支持 `DSH_PHONE_LINK_GATEWAY=off`：只起 `dsh web`，顺带打印手机地址 `?login=qr` 与审批地址 `?token=…`；
  网关只在 on 时写 `~/.dsh-phone-link/config.json`（off 写它会把常驻网关的 upstream 改成测试端口，第一次实现就踩到了）。
- 实测：`WEB_PORT=3098 GW_PORT=3082 DSH_PHONE_LINK_GATEWAY=off ./phone_link/run.sh` → 起 web、无 3082 监听、config 未被改写；
  重装 agent 后回到 `192.168.31.160:3099 (LISTEN)`、同机 GET 401、config upstream 正确。
- 为什么现在做：上游配对通过后网关就是冗余路径，留一个开关比留一段「等会儿再删」的代码靠谱；真删等手机真连上再动。

## 2026-12-09 D11 手机侧可达面有了一条命令

- `phone_link/check-lan.sh`：免登录的 `/ ?login=qr`、`/pairing/client.js`、`/manifest.webmanifest` 必须 200，
  `/` 必须 401；一条命令给出四条结论。
- 实测（`http://192.168.31.160:3099`）：200 / 200 / 200 / 401，`check-lan: phone surface ok`。
  同时确认了 PWA 安装所需的 manifest 在未配对时就能取到，手机「加到主屏幕」不会因为 401 失败。
- 为什么不是功能而是检查：手机那一半现在只剩人工点击，能测的都不多了；把「手机打开会看到什么」变成一条可复跑的断言，
  以后改 `run.sh`/网关时不会悄悄把配对页挡在鉴权后面。

## 2026-12-09 收口

- 当天提交：`7b7dfc86` 网关可单独关、`2c1ba974` 手机可达面检查脚本。
- 今日状态：agent 在 `192.168.31.160:3099`（LAN、只读、网关 3080 也在）；`check-lan.sh` 四条全绿。
- 明天第一件：在新窗口先跑 `./phone_link/check-lan.sh`，再 `node phone_link/pair-check.mjs --url http://192.168.31.160:3099 --token <config 里的 token> --wait 120`
  盯到 `status completed`（说明手机真的批了）；批了就把 agent 改成 `DSH_PHONE_LINK_GATEWAY=off` 并删掉 gateway 里的配对/Cookie/设备账本。
- 还没批的话别再往网关上堆功能了：先只跑 `check-lan.sh`，等一次真人操作再动代码。

## 2026-12-10 D12 第一次打出可下载的.app

- `pnpm run package:desktop:mac:arm64:unsigned` 在本机连续踩两坑：
  1. `clang++` 找不到 `<algorithm>`——这台机器的 CLT 只有 SDK 里的 libc++，`/Library/Developer/CommandLineTools/usr/include/c++/v1` 是缺的；
     解法 `export CPLUS_INCLUDE_PATH=/Library/Developer/CommandLineTools/SDKs/MacOSX26.2.sdk/usr/include/c++/v1`（不需要 sudo）。
  2. electron-builder 最后一步 ad-hoc `codesign` 报 `resource fork, Finder information, or similar detritus not allowed`——
     原因是仓库在 `~/Documents`，iCloud（`com.apple.fileprovider.fpfs#P`）不断往文件上贴 xattr；`xattr -cr` 之后马上又被贴回。
     解法：把 `.app` 复制到 `/tmp`（本地 APFS、不在 iCloud 里）再 `xattr -cr` + `codesign --force --deep --sign -`，`codesign --verify --deep --strict` 通过。
- 产物：`release/DeepSeek-Harness-0.2.3-alpha.3-arm64-unsigned.zip`（365M，7680 个文件，解压 1.0G）；`release/` 在 `.gitignore` 里，不进仓库。
- 结论：这台机器可以自己出包，但**打包目录必须在 iCloud 之外**；以后要么把仓库挪出 `~/Documents`，要么加一个「prepare → 复制到 /tmp → 签名 → 回填 release」的脚本。

## 2026-12-10 傍晚 D13 打包收成一条命令

- `phone_link/tools/package-unsigned.sh`：默认整包构建；`--from-existing` 复用 `.desktop-build` 里已有的 `.app`（重签 + 压缩）。
  内部按今天踩的两个坑处理：自动挑最新的 `MacOSX*.sdk/usr/include/c++/v1` 塞 `CPLUS_INCLUDE_PATH`；把 `.app` `ditto` 到 `/tmp` 再
  `xattr -cr` + `codesign --force --deep --sign -` + `codesign --verify --deep --strict`，最后 `ditto` 成 zip 落 `release/`。
- 实测 `./phone_link/tools/package-unsigned.sh --from-existing`：37.7s（复制 1.0G + 签名 + 压缩），产出
  `release/DeepSeek-Harness-0.2.3-alpha.3-arm64-unsigned.zip`（368M），签名校验通过。
- 位置说明：脚本暂时放 `phone_link/tools/`（这周的工作分支），它属于桌面端打包，等 `desktop_dev` 有正经活了应该挪过去。

## 2026-12-10 收口

- 当天提交：`dc686ce3` 记录本机打包的两个坑、`0f9a4afc` 一条命令出 zip。
- 今日状态：`release/DeepSeek-Harness-0.2.3-alpha.3-arm64-unsigned.zip`（368M）可下载；agent 仍在 `192.168.31.160:3099`，`check-lan.sh` 四条全绿。
- 明天第一件：跑一次不带 `--from-existing` 的 `phone_link/tools/package-unsigned.sh`，确认从零构建也走得通（要下载 electron、编 native，约 10–15 分钟）。
- 手机配对仍等用户点一次允许：`http://192.168.31.160:3099/?login=qr` + 桌面 `/?token=…`；没批之前不动网关代码。

## 2026-12-11 D14 从零构建也通了

- 先跑不带 `--from-existing` 的整包：仍然倒在 electron-builder 的 ad-hoc 签名（`resource fork, Finder information, or similar detritus not allowed`）。
- 根因这次能定位到代码：`apps/desktop/scripts/electron-builder-config.mjs` 里 unsigned 模式给的是 `identity: '-'`，让 builder 自己 ad-hoc 签；
  而仓库在 iCloud 里，fileprovider 在 builder 各步之间不断贴回 `com.apple.fileprovider.fpfs#P`，`codesign` 一律拒绝。
- 改法：unsigned 时 `identity: null`（builder 跳过签名，打 `skipped macOS code signing reason=identity explicitly is set to null`），
  签名交回本机脚本在 `/tmp` 里做——语义也更对：**unsigned 就是不由 builder 签**。
- 结果：从零构建 → DMG → 复制到 `/tmp` → `xattr -cr` → ad-hoc 签名 → 校验 → zip，全链路 `EXIT=0`，约 8 分钟；
  `release/` 里现在有 `DeepSeek-Harness-0.2.3-alpha.3-arm64-unsigned.zip`（369M）与 `deepseek-harness-0.2.3-alpha.3-mac-arm64-unsigned.dmg`（269M，`hdiutil verify` CRC 有效）。
- 脚本顺手也会把 DMG 一并拷到 `release/`。

## 2026-12-11 傍晚 D15 出包前先让它自己跑一下

- `package-unsigned.sh` 签名校验之后加一步：用打出来的 bundle 跑 `MacOS/DeepSeek Harness --version`，拿到 `v24.22.3` 才继续压缩，
  拿不到就 `exit 1` 不发货——被隔离或签名坏掉的 app 会在这步就死，而不是到用户机器上才闪退。
- 实测 `--from-existing`：`bundle runs (Electron v24.22.3)` → 更新 zip（369M）与 dmg，两个都在 `release/`。
- 补充证据：直接跑 `/tmp/dshpkg/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness --version` 输出 `v24.22.3`，
  同时有一条无害的 `codesign_util.cc:79 task_name_for_pid failure (5)`（非 Developer ID 签名的正常噪音）。

## 2026-12-11 收口

- 当天提交：`0032ecbb` unsigned 不再由 builder 签名（从零构建打通）、`d47602ec` 出包前先跑一下 bundle。
- 今日状态：`release/` 有 zip 369M 与 dmg 269M；agent 在 `192.168.31.160:3099`，`check-lan.sh` 四条全绿。
- 明天第一件：切 `desktop_dev`（目前还停在 master），做「全局热键唤起」：先跟你确认默认组合键（我建议 `⌥⌘Space`），
  再加 Config 字段 + 与内置快捷键的冲突检查 + 测试；一个窗口做不完就只留「注册/注销 + 失败文案」这一层。
- 手机配对仍等用户点一次允许（`?login=qr` + 桌面 `?token=…`）；没批之前不动网关代码。

## 2026-12-17 午间 网关默认关

- `run.sh` 默认 `DSH_PHONE_LINK_GATEWAY=off`（只起 `dsh web`，打印手机 `?login=qr` 与主人 `?token=…` 两个地址；`on` 才起网关）；`install-agent.sh` 把 `DSH_PHONE_LINK_GATEWAY`（默认 off）写进 plist 并在装载行打印；README 开头改为主路径 = 上游设备配对，网关是备用。
- 实测：`WEB_PORT=3098 GW_PORT=3082 ./phone_link/run.sh` 起后 3082 无监听、`/?login=qr` 200、`/` 401；`DSH_PHONE_LINK_WEB_HOST=lan ./phone_link/install-agent.sh` 重装后常驻只剩 `192.168.31.160:3099`（3080 网关已停），`check-lan.sh` 四条全绿。

## 卡在哪（下次第一件事）

1. **网关已默认关**（12-17 改的）：手机现在走 `dsh web` 自己的配对——iPhone 同 Wi-Fi 打开 `http://192.168.31.160:3099/?login=qr`，桌面 设置 → 远程连接 里批一次。机主还没批过，`pair-check.mjs` 仍等 `status completed`。
2. 批完再做：去掉网关里重复的配对/Cookie/设备账本，只留 `--status`；Tailscale 授权（`~/.dsh-phone-link/tailscaled.sock status` 还是 `Logged out`，链接 `https://login.tailscale.com/a/g630e06fab8db4208`）拿到 HTTPS 后手机才能装 PWA。
3. **CI 无法确认**：fork 的 Actions 默认关，且上游 `.github/workflows/ci.yml` 只对 `pull_request` 触发，push 不产生 run。每窗的替代验收是 pre-push 的 `typecheck` + `node --test phone_link/gateway.test.mjs`。

## 待办（按顺序）

- Tailscale 授权 → `tailscale serve` → iPhone 真机配对 → 加主屏幕（有 HTTPS 后可加 service worker 做离线壳）。
- 设备列表与吊销（`~/.dsh-phone-link/devices.json` + `--revoke`）。
- 危险动作的手机确认（写文件、跑命令、发消息）——这一层要在 Host 侧做，不是网关能拦的。
- 打包：`pnpm run package:desktop:mac:arm64` → 产物进 `release/`，打 tag。
- 本项目告一段落时，恢复暂停的 6 个 `skillforge` / `dsh-daily-lab` 定时任务。

## 2026-12-31 午间 切回 desktop_dev 后 phone_link 常驻 agent 每 15 秒报错

- 缺陷：`local.phone-link` 的 plist 直接指向 `<checkout>/phone_link/run.sh`；日常在 `desktop_dev` 上时 `phone_link/` 不在工作树里，launchd 就每 15 秒重试并往 `agent.err` 写一行 `No such file or directory`（29,547 行 / 3.9MB），`dsh web` 3099 早就没了。
- 改：`install-agent.sh` 把 `run.sh` 与 `gateway.mjs` 复制到 `~/.dsh-phone-link/agent/`，plist 指这份拷贝，仓库路径用新环境变量 `DSH_PHONE_LINK_REPO` 传进去；`run.sh` 的 `repo` 改成 `${DSH_PHONE_LINK_REPO:-$(dirname "$here")}`。README「开机常驻」补一句。
- 验证：`DSH_PHONE_LINK_WEB_HOST=lan … install-agent.sh` 重装 → `node` 重新监听 `192.168.31.160:3099`，`agent.log` 出现新的 phone/owner URL；`git checkout desktop_dev` 后 20 秒仍 LISTEN，`agent.err` 清空后保持 0 字节（之前每 15 秒长一行）。提交 `5768e80a` 推上 `phone_link`。

## 2026-12-31 傍晚 --status 在网关默认关掉之后只会说「gateway off or not answering」

- 缺陷：`install-agent.sh --status` 只探测 3080 的 `/pair`；`e658c15a` 把网关改成默认关之后，健康的 agent 也只会打印 `gateway /pair -> 000` / `gateway off or not answering`，真正起作用的 dsh web 3099 配对页没人查。
- 改：`--status` 从 plist 的 `DSH_PHONE_LINK_WEB_HOST` 取 host（`lan` → `en0` 地址），curl `${host}:${WEB_PORT:-3099}/?login=qr` 打 HTTP code；网关那行保留并注明默认关。README 命令行注释同步。
- 验证：`bash phone_link/install-agent.sh --status` → `dsh web (192.168.31.160:3099) /?login=qr -> 200`、`gateway off or not answering (/pair -> 000)`。

## 2026-12-31 收口

- 当天 3 个提交：`5768e80a` 常驻 agent 从 `~/.dsh-phone-link/agent/` 的拷贝跑、`DSH_PHONE_LINK_REPO` 传仓库路径（切分支后不再每 15 秒报 `No such file or directory`）；`01de5f90` 当天午间记录；`9270cdbe` `--status` 改查 dsh web 3099 的 `/?login=qr`，不再只探默认关着的网关。
- 验证：重装后 `node` 监听 `192.168.31.160:3099`；切回 `desktop_dev` 20 秒后仍 LISTEN，`agent.err` 0 字节；`--status` 输出 `dsh web (192.168.31.160:3099) /?login=qr -> 200`；pre-push typecheck 5 gates 过（一次瞬时失败后单跑通过）。
- 工作区干净；`desktop_dev` 与 `origin` 齐平，停在 `00a32f4f`（12-30 收口）。CI 无法确认（fork Actions 关着）。
- 手机配对仍未批（remote_config 12-17）。

## 明天第一件事

1. 看有没有手机配对申请被批（若批了跑 `pair-check` 看 `completed`）。
2. 没批就回 `desktop_dev`：真机点一次 设置 → 互动 → 唤起键「录制」按 ⌘Q，验 `3fc87145`；或者找下一个小口子。
3. 顺手看一眼 `~/.dsh-phone-link/agent.err` 是否还是 0 字节（确认 agent 拷贝跑稳了）。
