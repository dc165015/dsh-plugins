## 0.2.5 — 2027-01-01

- **入口合并配合**：`@dc165015/dsh-human-history@0.2.0` 起侧栏统一为一个「人类历史」入口，本插件侧栏的「人批历史」行默认**不再注册**（`client.js` 顶部常量 `SHOW_SIDEBAR_ENTRY = false`，改 `true` 可单独恢复旧入口）。
- 提问通道零改动：`topic_card` 工具、页内卡片浮层、`/api/topic-card/*` 六个路由、10 分钟超时与回执规则全部不变；历史列表改由 human-history 的 Tab「人批历史」只读展示同一份 `history.json`。
- 无 host 侧改动，`node selftest.mjs` 仍为 `PASS topic_card_selftest: 122 checks`。

## 0.2.4 — 2026-12-31

- 桌面 UI 下重载页面即可生效的稳定性修复（此前若干版本详见用户侧记录）。
