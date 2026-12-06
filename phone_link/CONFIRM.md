# 手机侧「危险动作确认」调研（2026-12-06）

## 已有的东西

- `packages/interaction/user-approval`：一次性的「人同意这个操作」。这是唯一该承载确认的缝，不是网关——网关只转发 HTTP/WebSocket，拦不住工具调用本身。
- `packages/interaction/permission-presets`：sandbox/approval 组合的整体档位，决定默认要不要问。
- `packages/interaction/action-cards`、`tool-ask-user`：把待决定的事情呈现成人能读的卡片。
- `packages/guard/*` 只管循环卫生（重复调用提醒、超时），与安全无关，别往那里塞。

## 因此手机侧要做的两件事

1. **让审批卡片可达手机**：审批是会话里的卡片，走同一个 WebSocket，网关已经能转发；PWA 只需要确保卡片在小屏能操作（按钮不遮、能滚动）。这是纯前端工作，在 `apps/web` 里做。
2. **网关默认收紧**：在审批真正能在手机上点之前，用 `--read-only` 把网关当只读终端交出（已实现、已测）。

## 不做的

- 不在网关里解析 WS 帧做「危险动作」识别：协议是 Host 私有的，网关做二次解释等于维护一份会漂的协议副本。
- 不加自签证书 / 独立鉴权体系：Tailscale 已经提供传输层，重复造会多一套要维护的东西。

## 下一步

- Tailscale 授权后：真机配对，确认审批卡片在 iPhone 上可点。
- 若审批卡片在小屏不可用，在 `apps/web` 加窄屏样式，而不是在网关里兜。
