# 选题卡 (dsh-topic-card)

DeepSeek Harness 的页内签批插件：各线需要人类签批或拍板时，调用 Host 工具 `topic_card`，浏览器端在页面顶层弹出对话框（不依赖当前停留在哪个会话）。

## 对话框内容

- 出题者（`proposer`）
- 所需批签事项（`matter`）
- 来龙去脉说明（`background`，保留换行）
- 选项列表（`options`：`label`、可选 `description`、`recommended`），默认选中推荐项，并显示「推荐」标记
- 可选补充说明文本框，随选择一起返回给调用方
- 倒计时（默认 10 分钟 = 600 秒）；到期未答则 Host 工具返回 `timeout`，并要求调用方立即用 `group_talk_relay` 请 sec 转告人类（超时不等于同意）

## 工具

```json
{
  "proposer": "eve",
  "matter": "是否调整明日观察仓？",
  "background": "来龙去脉……",
  "options": [
    { "label": "调整", "recommended": true, "description": "按计划执行" },
    { "label": "维持", "description": "暂不操作" }
  ]
}
```

返回：

- `{ status: 'answered', cardId, selected, custom?, waitedSeconds, timeoutSeconds }`
- `{ status: 'timeout', cardId, waitedSeconds, timeoutSeconds, instruction }`

工具调用会阻塞到人类选择或 10 分钟到期；同一时刻多张卡按创建时间排队显示，页面顶部会标明还有几张待处理。

## 默认使用方式

插件**不**注入系统提示、不改行为规范。需要你通告各线：需要人类签批时默认调用 `topic_card`，不要再只在会话正文里写文字卡。超时结果出来后，调用方按工具返回的 `instruction` 联系 sec 转告。

## 客户端与路由

- 客户端注册 `shell.overlay`（id `topic-card`、order 80），每秒轮询同源 `GET /api/topic-card/pending`；有卡时显示模态对话框，提交走 `POST /api/topic-card/respond`（`{ id, selected, custom? }`）。
- 两条路由都通过 DSH `ctx.connection.fetch.register` 注册，沿用宿主的同源鉴权；不暴露跨源接口。
- 状态只保存在 Host 进程内存：DSH 重启后未完成的卡丢失，调用中的工具会收到错误。

## 限制

- 单次调用 1–12 个选项，标签必须唯一；不标 `recommended` 时第一项自动作为推荐项；多个推荐标记只保留第一个。
- `proposer` ≤120 字、`matter` ≤400 字、`background` ≤8000 字、`description` ≤800 字、`custom` ≤1500 字，超长会截断。
- 超时后实际转告 sec 由调用方模型执行（工具返回明确指令）；插件本身不直接修改 group-chat 状态。

## 安装

```bash
dsh plugin --profile <profile> add dsh-topic-card
```

或在 DSH 插件页 **添加插件** 中选择本目录 / 在 dsh-market 安装。

## 自测

```bash
node --check index.js
node --check client.js
node selftest.mjs
```

## 许可

MIT © dc165015
