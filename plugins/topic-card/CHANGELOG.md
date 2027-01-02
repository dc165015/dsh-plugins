## 0.2.6 — 2027-01-01

- **默认提问通道加固**：`cordis.patch.yml` 显式给出 `askDefault: { enabled: true, mode: prefer, exceptions: true }`，公共安装即默认启用「向人类提问优先用 `topic_card`」的系统提示注入，仍可在 profile 配置中关闭或改为 `mode: only`。
- **策略文本不再依赖 agent 参数**：`ask-policy` 的 `text()` 始终返回策略正文（此前收到无 `agent` 的上下文时返回空串，导致系统提示可能漏掉默认通道规则）。
- **版本一致性**：`PLUGIN_VERSION` 从 0.2.4 更正为 0.2.6，与 `package.json` 一致；`/api/topic-card/policy` 的 `mount.version` 可用于核对实际运行版本。
- 无 `systemPrompt` 服务或策略注册失败均不影响 `topic_card` 与六条路由；自测增至 `PASS topic_card_selftest: 132 checks`。

## 0.2.5 — 2027-01-01

- **入口合并配合**：`@dc165015/dsh-human-history@0.2.0` 起侧栏统一为一个「人类历史」入口，本插件侧栏的「人批历史」行默认**不再注册**（`client.js` 顶部常量 `SHOW_SIDEBAR_ENTRY = false`，改 `true` 可单独恢复旧入口）。
- 提问通道零改动：`topic_card` 工具、页内卡片浮层、`/api/topic-card/*` 六个路由、10 分钟超时与回执规则全部不变；历史列表改由 human-history 的 Tab「人批历史」只读展示同一份 `history.json`。
- 无 host 侧改动，`node selftest.mjs` 仍为 `PASS topic_card_selftest: 122 checks`。

## 0.2.4 — 2026-12-31

- 桌面 UI 下重载页面即可生效的稳定性修复（此前若干版本详见用户侧记录）。
