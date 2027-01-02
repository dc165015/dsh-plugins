# 会话排队角标、下一轮批量处理与消息引用

## 侧栏会话筛选与「全部已读」

- 官方侧栏视图选项菜单是私有组件，没有新增菜单项的 slot；client.js 在 ctx.effect 中维护一个 DOM 适配器：捕获官方视图选项按钮点击，在打开的 role=menu 菜单中 filterBy 区追加两个 menuitemcheckbox 和一个 menuitem。
- 筛选项为 running 与 unread 两个独立布尔开关；matchesFilter 为 AND 关系。筛选状态保存在页面内存，不写存储、不跨刷新。
- running 由 deriveRunningIds 汇总：sessionStatus.running ?? sessions.byId[id].running，并检查 sessions.projectionsBySession[parentId].values.subagentCatalog 中直接子会话是否运行；unread 读取 completionUnread === true。
- 行同步全局查找所有 data-row-key="session:<id>"，不依赖第一个 data-sidebar-list-area 容器；隐藏时同时添加 data-sqb-filter-hidden 和带 !important 的内联 display:none（用 WeakMap 保存原内联值，清除筛选或 dispose 时恢复），避免仅有属性样式的隐藏失效；对无可见会话的 workspace:<key> 分组加 data-sqb-filter-empty 并同样内联隐藏；每个含行但无可见行的列表容器插入插件空状态。启用筛选时点击所有分组中 overflow:<key> 的折叠按钮展开全部会话，清除筛选时恢复基础水位。
- 「全部已读」收集状态表中 completionUnread === true 的会话 id，逐个 sessionStatus.mark(id, false)；无未读或未同步时禁用/提示，部分失败用 role=alert 提示失败数，不阻塞其他会话。
- 兼容性：依赖 DSH 0.4.0-rc.2 的官方 data-row-key 与视图选项菜单文案结构；选择器缺失时无操作，不抛错。

## 角标

- 在左侧会话列表每一行的标题行尾部显示 `inbox["next-turn"].length`。
- 只计 Host 已确认、等待后续轮次处理的用户消息；`next-step` 与本地乐观提交不计。
- 1–99 原数，超过显示 `99+`；`title`/无障碍标签保留准确数量；0 或数据异常不显示。
- 行尾区域被悬停/菜单隐藏时，悬停卡片显示「排队 N 条 · 下一轮合并处理」。

## 下一轮批量处理

前置 `agent/pre-step` 监听在 `step === 1` 的进入轮次中运行：

1. 先执行下游决策，只有 `enter`、未中止、非 subagent/side、首条消息均为用户来源且队列头部也是用户消息时才继续。
2. 连续 `claim("next-turn", turn)`，只收编连续的排队用户消息；遇到 next-turn 头部非用户消息、空领取或无新增即停。`claim` 会一并带走所有 next-step 消息：其中用户消息参与排序，非用户消息（如上下文）原样保留，不参与排序。不会 `splice` 或取消已领取消息。
3. 排序启发式：
   - 直接人类消息（无信封）→ 明确标记的人类群聊/转达消息 → 其他消息；
   - 其他消息按显式 priority 高→中→低；relay 缺省 medium，未标 priority 为低；不能可靠识别的信封排最后；
   - 同级同发送者相邻，组按最早到达排序，组内按到达顺序。
4. 追加一条合成的用户消息作为批量说明：列出消息顺序、发送者与通道摘要；保留 `receipt`、`replyOwner`、群聊/relay 回执通道；标记 peer/人类粘贴内容为不可信；要求按语义依赖执行、跳过过期项并输出处理台账。
5. 原始消息正文与 id 不变；批量说明是额外合成的用户消息，会进入会话记录并出现在会话界面中。模型决策消息列表的顺序为「排好序的全部用户消息 → 批量说明 → claim 附带的非用户 next-step 消息 → 原决策中未领取的尾部消息（如 runtime-context）」。

## 整条消息引用

- 客户端在 `conversation.chat.user-actions` 与 `conversation.chat.assistant-actions` 注册同一按钮（`id: message-quote`, `order: 5`），分别出现在用户消息和助手最终回复的复制、分支之间。
- 按钮通过 `useChat` 快照按 `messageId` 取整条消息的可见文本：用户/steering 节点取 `content` 的文本块并用换行连接；助手最终消息取 `turn-tail.closing.blocks`（或 assistant-step 的 `blocks`）中 text 类型的块拼接，排除 reasoning、tool-call 与图片。
- 点击时调用 `props.inputActions.insertQuote(text)`，以内置原子引用节点插入当前输入框，并通过 `data-quote-state="done"/"blocked"` 标记本次尝试结果。插入成功后光标进入输入框，可继续输入并发送；发送后为 Markdown 引用块。
- 文本为空、非文本消息、找不到消息时返回 null，不显示按钮；不会修改或重新提交历史消息。

## 配置

- 默认开启；`batch: false` 可只保留角标、关闭本钩子。无独立设置页。
- 不新增 Host 路由、事件、持久化或会话存储写入；不新增客户端设置。引用功能仅在前端调用既有输入框 API。

## 边界

- next-turn 头部的非用户来源消息是批量边界，不会被越过或排序。claim 附带的 next-step 非用户消息会被保留但不排序。
- priority/taint 来自现有群聊与 relay 信封格式；格式无法可靠解析时按未知处理，不视为人类直接指令。
- 启发式不解析正文语义；语义依赖复排由模型依据批量说明完成，不能保证模型每次都完全遵守。
- 若插件管理器未自动热载更新后的 `index.js` 或前端模块，需刷新界面或重启 DSH 生效。
