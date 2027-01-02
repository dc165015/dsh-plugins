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

插件可把「用 `topic_card` 作为向人类提问的默认通道」写进会话系统提示（插入位置跟随 `TEAM_POLICY`，缺失时 order 900），从而不必逐条会话口头通告。该段只在 Host 的 `ctx.systemPrompt.context` 可用且 `askDefault.enabled === true` 时注入。**0.2.6 起包内默认配置即启用 `askDefault`（`enabled: true, mode: prefer, exceptions: true`）**，安装后所有会话默认以 `topic_card` 作为向人类提问的通道；仍可按下方配置关闭或切换模式。

```yaml
# 插件配置（Host 侧）
askDefault:
  enabled: true      # 关掉则不注入系统提示，也不在 /api/topic-card/policy 里宣称可用
  mode: prefer       # prefer：默认用 topic_card，内置 ask_user_question 仅作例外；only：不得改用内置
  exceptions: true   # only 模式下是否保留例外（false 时文本写明"不设例外"）
```

注入的文本包含：默认用 `topic_card`、选项须恰好一个 `recommended`、`timeout` 不等于同意、超时后调用方须 `group_talk_relay` 请 sec 转告人类。

## 人批历史（侧栏菜单）

客户端在侧栏底部槽位 `sidebar.footer.action` 注册「人批历史」入口（id `topic-card-history`、order 10，显示在人话历史之上）。按钮右侧的数字是当前**待批**张数（5 秒轮询 `GET /api/topic-card/history?limit=1` 的 `counts.pending`）。

点击入口打开清单对话框：上半为「待批」、下半为「已批」，每行给出批签状态（待批 / 已批 / 已关闭 / 已超时 / 已中止）、出题者、所需批签事项、来龙去脉摘要（截 400 字）、创建与结算时间；待批行还在倒计时。**点击待批行会立刻弹出那张选题卡**（对话框关闭，由 `shell.overlay` 聚焦该卡；多张待批时不会被更早的卡挡住）。

历史落盘在 `~/.dsh/topic-card/history.json`（最多 300 条，原子写：先写 `.tmp` 再 rename；可用环境变量 `DSH_TOPIC_CARD_HISTORY` 指定其它路径）。Host 启动时读回，因此 DSH 重启后历史仍在；重启时文件里仍是「待批」的卡已没有 live 对话框，会被改记为「已中止」（`lostAfterRestart: true`），避免侧栏徽标长期挂着一个点不开的计数。

### 路由

- `GET /api/topic-card/history?status=pending|settled|all&limit=` → `{ ok, serverNow, counts: { pending, answered, dismissed, timeout, aborted, total }, entries: [...] }`（倒序，`background` 截 400；待批项额外给 `remainingMs`、已结算项给 `selected`/`custom`/`settledAt`）。
- `GET /api/topic-card/policy` → `{ available, enabled, mode, exceptions, order, text }`（排查「系统提示里到底写了什么」用）。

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

- **0.2.6**（2027-01-01）：默认提问通道加固——`cordis.patch.yml` 显式启用 `askDefault`（prefer），策略 `text()` 不再因缺少 `agent` 返回空串，`PLUGIN_VERSION` 与包版本同步为 0.2.6，缺少或注册失败 `systemPrompt` 时工具与路由仍正常注册；自测 132 项。
- **0.2.4**（2027-01-01）：根因修复——`inject` 补 `systemPrompt`。0.2.3 的 `apply-throw` 实证：`ctx.effect(..., 'topic-card: ask-policy')` 访问 `ctx.systemPrompt` 时 Cordis 抛 `cannot get property "systemPrompt" without inject`（`index.js:495`），`apply()` 在 `tool-registered` 之后中断，工具 1 秒后被 `tool-disposed` 撤销，于是会话里 `topic_card` 变成 `unknown tool`。本版新增 `promptService(ctx)`（读取 systemPrompt 一律 try/catch，缺失只降级为 `ask-policy-skipped`），且 `ask-policy` 注册失败改为记录后 `return () => {}` 不再抛出；探针新增 `get:systemPrompt`。
- **0.2.3**（2027-01-01）：加装挂载诊断。`apply` 改成薄包装（`apply-start` / `apply-done` / `apply-throw` 三条写 `%TEMP%\dsh-topic-card-diag.log`，附 host 服务探针结果），工具注册、提示词注入、六条路由注册各自留痕（`tool-registered`、`ask-policy-registered|skipped`、`routes-registered` 及对应的 `failed` 事件）；`/api/topic-card/policy` 的响应新增 `mount` 字段（version / startedAt / tool / prompt / routes / uptimeMs），可据此判断宿主究竟挂到哪一步。行为与 0.2.2 完全一致。
- **0.2.2**（2026-12-31）：侧栏底部两个入口改为各占一行、纵向堆叠（`人批历史` order 10 在上、`人话历史` order 20 在下）。`sidebar.footer.action` 槽容器默认 `display:flex` 横排，本版由插件 CSS 用 `:has()` 反向外改容器方向，窄侧栏（图标模式）同样成两行。
- **0.2.1**（2026-12-31）：可选的「默认提问通道」系统提示注入（`askDefault: { enabled, mode: prefer|only, exceptions }`，插入位置跟随 `TEAM_POLICY`，新增只读 `GET /api/topic-card/policy`）；`proposer` 改为可选并按会话标题推导；新增侧栏「人批历史」入口（`sidebar.footer.action`、order 10、待批数字徽标）与历史清单对话框，点击待批项直接弹出该卡；历史落盘 `~/.dsh/topic-card/history.json`（300 条上限、原子写、重启把残留「待批」改记为「已中止」）与只读 `GET /api/topic-card/history`。自测 122 项。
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

## 0.2.5 起：侧栏入口已合并

侧栏的「人批历史」行默认不再出现 —— 它已并入 `@dc165015/dsh-human-history@0.2.0` 的统一入口「人类历史」的第二个 Tab（「人批历史」，只读同一份 `history.json`）。
需要旧入口时把 `client.js` 顶部的 `SHOW_SIDEBAR_ENTRY` 改成 `true` 即可；`topic_card` 工具与所有接口不受影响。
