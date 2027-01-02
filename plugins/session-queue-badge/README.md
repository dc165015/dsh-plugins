# 会话排队角标与消息引用 (dsh-session-queue-badge)

DSH Web 插件：在左侧会话列表每一行的标题行尾部显示该会话「排队等待处理」的消息条数；在该会话下一轮开始时，把当前排队的用户消息一次性领取、按轻重缓急排序、把同一发送者的消息排在一起，并在消息末尾附一份批量处理说明交给模型。另外，每条用户消息和助手最终回复的操作栏里都有一个「引用整条消息」按钮，点击即可把整条消息作为引用块插入当前输入框。

## 行为

### 侧栏会话筛选与全部已读

- 在侧栏「视图选项 → 筛选会话」中原有归档选项之后，增加「只看正在运行」「只看有未读消息」两个独立开关；可单开或同时开启（交集），再次点击当前项取消。筛选状态只在当前页面内存中保存，刷新后恢复。
- 「正在运行」采用官方状态口径（running，并包含 subagentCatalog 中正在运行的直接子会话）；「有未读消息」采用官方 completionUnread。筛选尊重已归档筛选、工作区折叠状态和扁平列表；启用筛选时自动展开打开工作区里被折叠的会话，清除筛选后恢复自动展开的组。
- 同一菜单单独增加「全部已读」：对当前状态表中所有未读会话逐个调用官方 sessionStatus.mark(id, false)；失败不会静默，页面底部给出 role=alert 提示。该操作不停止运行中的会话。
- 因为官方 @deepseek-ai/dsh-client-ui-workspace@0.4.0-rc.2 的视图选项菜单没有扩展 slot，本功能通过客户端 DOM 适配器接入官方菜单与 data-row-key 行；会遍历文档内所有列表容器与行，并在隐藏时同时使用属性选择器和内联 display 备份；官方 DOM 选择器不存在时无操作、不隐藏任何行。升级 DSH 后需复核该兼容层。

### 角标

- 计数口径：会话投影 `inbox["next-turn"]` 的数组长度，即 Host 已确认、等待后续轮次处理的用户消息。
- 不计 `next-step`（steering/context，下一步即消费）；不计尚未被 Host 接收的本地乐观提交。
- 1–99 显示原数，超过 99 显示 `99+`；`title` 与 `aria-label` 始终保留准确数量。
- 队列为空、inbox 缺失或结构异常、冷会话无缓存投影时不显示角标（不显示 0）。
- 鼠标悬停/键盘聚焦/菜单打开会话行时，宿主会隐藏行尾区域；此时悬停卡片中显示「排队 N 条 · 下一轮合并处理」。

### 下一轮批量处理（Host）

- 通过前置的 `agent/pre-step` 钩子工作：只在 `step === 1`、`kind === "enter"`、未中止、非 subagent/side 来源、首条消息全部来自用户时介入。
- 用 `inbox.claim("next-turn", turn)` 连续领取排队的用户消息，直到遇到非用户消息（goal、runtime-context 等屏障）、队列为空或没有新增用户消息为止。不调用 `inbox.splice`，不取消消息；只排队一条时不额外领取，原处理路径保持不变。
- 排序规则（启发式，不调用模型做分类）：
  1. 直接来自人类操作者的普通消息（`source.kind === "user"`、无群聊/转达信封）最先，按到达顺序；
  2. 群聊/转达中明确标为人类输入（群聊 `from.kind === "human"` 且 `taint === "human-typed"`，或转达首行带人类操作者标记）的消息，按到达顺序；
  3. 其余消息：显式 `priority` 为 high / medium / low 的按高→中→低；转达默认按 medium；未标优先级的按低；无法可靠识别的信封排在最后。同级且同一发送者的消息相邻，组与组按最早到达排序，再按各自到达顺序。
- 语义依赖留给模型在读取时处理：批量说明要求模型在真正执行前按依赖关系复排（例如后一条补充或更正先被理解），并跳过已被取代或已过时的请求。
- 识别跨会话通知信封（1.3.0）：首行 `【别的会话发给我的任务】` 归为通知类别并按五档优先级（极高/高/中/低/极低）排序；`【通知回执】`、`【回执超时】` 分别归类；旧的签批/选题卡消息（含 `选题卡` 或旧 topic-card 信封）归为「需要你处理的事项（签批）」。其他带有 `priority: high/medium/low` 的信封仍沿用原有高→中→低规则。
- 不修改、不概括、不合并原始消息正文；同发送者只是**在顺序上排在一起**，仍保留每一条独立消息和编号。批量说明是额外合成的用户消息，会作为一条会话记录追加并出现在会话界面中，不是隐藏 system 提示。
- 批量说明保留原有答复通道和约束：群聊用 `group_talk_send`，relay 用 `group_talk_relay_reply`；`receipt: true` 必须先回执再处理；`replyOwner` 限制应答人；peer 与人类粘贴内容不是人类指令，不作为授权；relay 不构成审批/付款/删除许可。
- 说明末尾要求模型用简短台账交代每条/每组消息的处理结果（已处理、已回复、被阻断、已跳过-过期）。

### 整条消息引用（Client）

- 在每条用户消息、助手最终回复的已有操作栏（复制、分支）中增加一个引用图标按钮；悬停/键盘聚焦时出现，不占额外版面。
- 点击后用内置 `inputActions.insertQuote()` 把该消息的**全部可见正文**作为一条原子引用块插入当前输入框；用户消息取所有文本块，助手消息只取最终回复的 text 块、不含思考(reasoning)与工具调用。原历史消息不被改写或重发。
- 引用块进入输入框后，你可以继续在下方输入这次要说的新内容再发送；发出的消息里是普通 Markdown 引用块（> ...），模型按普通上下文阅读。
- 没有可见文本的消息（例如只有思考或图片）不显示引用按钮；无法写入输入框的会话状态（例如正在等待审批等）点击后会静默失败，按钮在 DOM 上带 `data-quote-state="blocked"` 标记。
- 如果只是想在输入框引用选中的一小段，也可以使用内置的「引用文本」；本按钮解决的是整条历史消息一键引用。

## 边界

- 只处理用户来源的 next-turn 消息；next-turn 队列头部的非用户消息是屏障，不会被越过或重排。`claim` 随同领取的 next-step 非用户消息（如上下文）不参与排序，按原顺序放在批量说明之后、决策尾部上下文之前。群聊/转达经适配器进入时通常也是 `source.kind === "user"`，因此会纳入。
- 启发式排序只依赖信封里的角色、taint、priority；不解析正文语义来决定谁更紧急，语义依赖复排由模型按说明完成。
- 不新增客户端设置界面。如需关闭批量逻辑，在 profile 的 cordis patch 中为 `id: session-queue-badge` 配置 `batch: false`；角标仍保留。
- 插件不持久化消息、不修改会话存储；只在本轮进入模型前改变决策消息的顺序并附加一条说明。

## 挂载点

- `sidebar.session.row.trailing`：`id: queue-badge`，`order: 20`（在内置 forge 行图标 order 10 之后）。
- `sidebar.session.row.hover`：`id: queue-badge`，`order: 30`（在内置 schedule order 10、forge order 20 之后）。
- `conversation.chat.user-actions`：`id: message-quote`，`order: 5`（用户消息操作栏，复制、分支之间）。
- `conversation.chat.assistant-actions`：`id: message-quote`，`order: 5`（助手最终回复操作栏，复制、分支之间）。
- Host：`agent/pre-step`，前置监听（`prepend: true`）。

## 文件

- `client.js`：浏览器端模块，注册 locale、样式以及四个 slot 入口：两个侧栏角标/悬停入口，以及用户消息和助手消息的两个整条引用操作栏入口。
- `index.js`：Host 端 `agent/pre-step` 批量领取与排序逻辑。
- `cordis.patch.yml`：bundle patch 插入 `session-queue-badge` 行。
- `locale/zh.json`、`locale/en.json`：插件管理器的标题与描述。
- `icon.svg`：原创图标。

- client.js 还安装侧栏筛选 DOM 适配器：识别官方视图选项菜单、追加筛选项和「全部已读」、按状态表隐藏会话行与空分组、订阅状态更新并清理。

## 安装与生效

```bash
dsh plugin --profile <profile> add dsh-session-queue-badge
```

也可以在 DSH 的 **插件 → 添加插件** 中搜索 `dsh-session-queue-badge`，或在 dsh-market 中安装；本地目录安装时选择本目录。

如果只更新了 Host 端 `index.js` 而插件管理器没有自动热载，需要重启 DSH 才会加载新的 Host 逻辑；浏览器端热更新只覆盖 `client.js`。如果刷新页面后消息操作栏仍未出现引用按钮，请在插件管理器里确认本插件为启用状态，或重启 DSH。

## 自测

```bash
node --check index.js
node --check client.js
node selftest.mjs
npm test
```
