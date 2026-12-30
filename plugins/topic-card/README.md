# 选题卡 (dsh-topic-card)

DeepSeek Harness 的页内签批插件：各线需要人类签批或拍板时，调用 Host 工具 `topic_card`，浏览器端在页面顶层弹出对话框（不依赖当前停留在哪个会话）。

## 对话框内容

- 出题者（`proposer`）
- 所需批签事项（`matter`）
- 来龙去脉说明（`background`，保留换行；区域最高 `min(40vh, 360px)`，超出可在该区域内滚动，选项/按钮不随之上滚）
- 附件清单（`attachments`，可选）：每个附件显示文件名、大小与一句说明；点一下在卡内预览（图片、PDF、文本），再点一次收起；其它类型或需要本地打开时提供下载链接
- 选项列表（`options`：`label`、可选 `description`、`recommended`），默认选中推荐项，并显示「推荐」标记
- 可选补充说明文本框，随选择一起返回给调用方
- 「关闭（不作答）」按钮：关闭即不以选项作答，调用方收到 `dismissed` 并移除该卡
- 倒计时（默认 10 分钟 = 600 秒）；到期未答则 Host 工具返回 `timeout`，并要求调用方立即用 `group_talk_relay` 请 sec 转告人类（超时不等于同意）

## 工具

可选 `attachments`：最多 12 个，每个是 `{ path, name?, note? }` 或直接写路径字符串。`path` 建议写绝对路径（相对路径按 Host 进程 cwd 解析）；`name` 缺省取 basename；`note` 是一句说明。附件必须是已存在的普通文件，单个预览上限 32MB。

```json
{
  "proposer": "eve",
  "matter": "是否调整明日观察仓？",
  "background": "来龙去脉……",
  "options": [
    { "label": "调整", "recommended": true, "description": "按计划执行" },
    { "label": "维持", "description": "暂不操作" }
  ],
  "attachments": [
    { "path": "D:/股票/学习/eve/底稿/x.md", "name": "底稿摘要.md", "note": "先看第 2 节" },
    "D:/股票/学习/eve/底稿/图.png"
  ]
}

```

返回：

- `{ status: 'answered', cardId, selected, custom?, waitedSeconds, timeoutSeconds }`
- `{ status: 'dismissed', cardId, waitedSeconds, timeoutSeconds, instruction }`
- `{ status: 'timeout', cardId, waitedSeconds, timeoutSeconds, instruction }`

工具调用会阻塞到人类选择或 10 分钟到期；同一时刻多张卡按创建时间排队显示，页面顶部会标明还有几张待处理。

## 默认使用方式

插件**不**注入系统提示、不改行为规范。需要你通告各线：需要人类签批时默认调用 `topic_card`，不要再只在会话正文里写文字卡。超时结果出来后，调用方按工具返回的 `instruction` 联系 sec 转告。

## 客户端与路由

- 客户端注册 `shell.overlay`（id `topic-card`、order 80），每 500ms 轮询同源 `GET /api/topic-card/pending`；有卡时显示模态对话框（portal 到 body），提交优先 `POST /api/topic-card/respond`（`{ id, selected, custom? }`），失败回退 `GET /api/topic-card/respond?id=&selected=&custom=`；「关闭」走 `POST|GET /api/topic-card/dismiss`。
- 附件走同源 `GET /api/topic-card/attachment?card=<卡 id>&index=<序号>`：只服务当前卡与结算后 15 分钟内保留的卡（`recent`，上限 40 张），按扩展名给 `content-type`（文本类带 `charset=utf-8`），`content-disposition: inline`，`cache-control: no-store`；找不到卡或序号返回 404，超 32MB 返回 413。客户端用 `fetch` 取回后在卡内渲染：图片 `<img>`、PDF `<iframe>`（blob URL）、文本 `<pre>`（最多显示前 200000 字并标注截断），其他类型给下载链接；blob URL 在切换附件或换卡时释放。
- 四条路由都通过 DSH `ctx.connection.fetch.register` 注册，沿用宿主的同源鉴权；不暴露跨源接口。轮询与提交都带 AbortSignal 超时（提交 12s、轮询 15s），出错显示 HTTP 状态与错误码（`missing-body`、`invalid-json`、`invalid-option`、`expired-or-answered`）。
- 诊断：`/api/topic-card/respond`、`/api/topic-card/dismiss` 的每个请求以及卡片数量变化都会向 `%TEMP%/dsh-topic-card-diag.log` 追加一行 JSON。
- 状态只保存在 Host 进程内存：DSH 重启后未完成的卡丢失，调用中的工具会收到错误。

## 限制

- 单次调用 1–12 个选项，标签必须唯一；不标 `recommended` 时第一项自动作为推荐项；多个推荐标记只保留第一个。
- `proposer` ≤120 字、`matter` ≤400 字、`background` ≤8000 字、`description` ≤800 字、`custom` ≤1500 字，超长会截断。
- 附件最多 12 个（重复路径自动去重）、`name` ≤160 字、`note` ≤400 字；文件必须在调用时已存在且为普通文件；单文件预览上限 32MB。附件路径会写进 pending 卡（便于人类核对来源）。
- 超时后实际转告 sec 由调用方模型执行（工具返回明确指令）；插件本身不直接修改 group-chat 状态。

## 变更

- **0.2.0**（2026-12-30）：来龙去脉改为独立滚动区（`max-height: min(40vh, 360px)`）；新增附件清单（`attachments` 参数，最多 12 个）与 `GET /api/topic-card/attachment` 路由；卡内预览图片 / PDF / 文本（前 200000 字），其它类型提供下载；结算后的卡保留 15 分钟以便继续查看附件。自测 82 项。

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
