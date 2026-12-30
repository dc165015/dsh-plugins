# Group-Chat UI acceptance matrix (2.4)

> **Status:** the matrix below is the **2.4 acceptance target**, not a completed
> record. The live Host still needs one Harness restart to load the 2.4 Host half;
> `docs/screenshots/*.jpg` are **2.2 evidence (1200×777)** and remain a layout
> reference only. Do not quote them as 2.4 UI acceptance.

## Scope

- The human panel has **no manual delegation form**. Delegation is started by an
  organizer/owner session with `group_talk_delegate`; the panel shows the audited
  record.
- Relay is started from a member row ("Confirm with @x") or `/group relay`.
- The acceptance run must use a real Host and a real group; do not edit
  `groups.json` or hand-write evidence.

## Matrix

| # | Width / zoom | Scenario |
| --- | --- | --- |
| 1 | ~980 px, 100% | Empty state, group list, one room with 2 members |
| 2 | ~980 px, 125% | 8-member room, long alias, long message collapsed |
| 3 | ~980 px, 150% | Long message expanded, copy, link confirmation |
| 4 | ~1280 px, 100% | Baseline: version line, counts, truncation, date separators |
| 5 | ~1280 px, 130% | Audit modal, export, relay log, settings/stats |
| 6 | ~1280 px, 150% | Pause banner, held message, resume |
| 7 | ~980 px, 100% | Language switch (follow system → 中文 → English) and error copy |
| 8 | ~980 px, 125% | Target menu opened near the bottom of the window (must flip up) |

## Checkpoints (2.4)

### Layout

- Message area occupies **≥60%** of the panel in a 640 px-tall window with the
  member section collapsed.
- Member section is **collapsed by default**; expanding it scrolls independently
  and the last member is reachable without clipping.
- Exactly **one** control hides the group list (the sidebar chevron). No second
  "Hide groups" button in the page head.
- No horizontal overflow at 980 / 125% / 150%.
- The composer hint is one ellipsised line; the `?` popover holds the long copy.
- Dangerous actions (dissolve/delete) live in the "⋯" menu, not under Send.

### Truthfulness

- The footer shows **one** version when Host and panel match; a mismatch shows a
  distinct warning with both versions.
- Header count, list row count and member rows all agree, and the human has its
  own row ("You (panel)").
- A truncated transcript says "Last 20 of 62" and offers "Load earlier"; the
  older page appends without losing scroll position.
- Times read `HH:mm` with sticky day separators (Today / Yesterday / MM-DD).
- Group id is collapsed under a "Group chat ID" disclosure and can be copied.
- Errors stay until dismissed; success notices disappear after ~4.5 s.

### Interaction

- Target menu: arrow keys/Home/End/Esc work; it flips up near the window bottom;
  an over-cap `*` opens the broadcast confirmation (recipients + estimated
  tokens) instead of being disabled.
- Sending inserts the message immediately; a delivery failure marks the row, not
  the transcript.
- An empty room disables Send and says why.
- Enter sends, Shift+Enter adds a line, Cmd/Ctrl+Enter also sends; Esc closes a
  menu, not the panel while typing.
- Switching tabs and back refreshes without waiting for the next poll.
- "Mark all read", mute, hide and "show hidden" behave per browser and are
  reversible from Settings.

### Security and language

- A message containing an obvious key opens the credential confirmation; after
  confirming, the row is delivered and the room shows the taint label.
- Broadcast confirmation shows the cost line; cancelling sends nothing.
- Pause one room: composer still records, rows read "Held", no member wakes.
  Resume delivers again.
- Secret sensitivity hides the model-send path and the panel explains it.
- Language switch changes panel copy, roles and errors; `#角色` still routes
  after switching.
- Relay from a member row shows the relay log with status and rounds; a second
  relay attempt from the addressed session is refused as a chain.

### Evidence

For every screenshot, write `<screenshot>.evidence.json` with the helper (no
AppleScript):

```bash
node scripts/evidence.mjs \
  --dir ../评审证据/ui-2.4 \
  --screenshot 1280-100-host2.4.1-client2.4.1.png \
  --host 2.4.1 \
  --window 1280 \
  --zoom 1 \
  --capabilities '{"audit":true,"pause":true,"relay":true,"secretScan":true}' \
  --notes "baseline: single version, counts, truncation, date separators"
```

The helper reads the client version from `package.json` and the commit from
`git rev-parse --short HEAD`. Record what the page actually returned; never edit
the values to match the desired result. The 2.2 records under
`评审证据/ui-2.2/` remain valid history and must not be reused as 2.4 evidence.

## History: live 2.2.0 results (2026-11-15)

Host restarted to 2.2.0; at 980×799:

- ✅ Message rows no longer shrink to 1px under a long transcript (`flex: none`).
- ✅ Long message expand/copy worked; Electron native clipboard copied the full
  1104-character message.
- ✅ Audit modal was read-only and showed no delegations yet.
- ✅ Group list and member list could be collapsed and persisted.
- ⚠️ 125%/150%/130% zoom was not captured: this Harness build did not change
  page zoom from the keyboard; record what is actually captured.
- Evidence lives in `评审证据/ui-2.2/` with per-image JSON (host/client 2.2.0,
  980 px, commit af4e0d3).

## History: 2.3 delta

`ambient` uses `queue`, `urgent` uses `steer`; audit is fetched on demand; the
member count includes the human; `group_talk_list` lines are capped. These were
verified by tests, not by a fresh live walk-through.

## History: 2.5.0 serial turns

Verified by `test/serial.test.mjs` (10 cases) and two client render cases, not by
a live walk-through:

- A window is opened by the first broadcast that asks for an answer; a second
  send from someone else queues instead of opening a second window.
- The window closes on its reply, on the settle timer, or at `serialHoldMaxMs`
  (default 30 min); the queue drains in order and the overdue turn is revoked.
- Messages to the window holder, `urgent`, nudges and replies go straight
  through, as do human sends when `serialHumanBypass` is on.
- The detail panel shows "@X is working · since …" and "N queued" above the
  composer, queued messages carry a "Queued" tag, and the send button reads
  "Queue it (N ahead)".
- The settings dialog has a "Serial turns" card with two switches; the three
  serial knobs appear in the adjustable limits card.

## History: 2.5.1 queue jump

| # | 场景 | 期望 |
| --- | --- | --- |
| 1 | 打开群详情 | 输入条右侧出现「插队发送」开关，默认关 |
| 2 | 不勾选直接发 | 与之前一致；有人在处理时正常排队 |
| 3 | 勾选后发 | 消息立刻送达，不排队；消息行显示「插队」徽章 |
| 4 | 发送完成后再看 | 开关自动回到关，下一条不会默认继续插队 |
| 5 | 审计 | 出现 `serial-jump` 一行，写明被超越的持窗者 |
| 6 | 窄屏（≤900px） | 开关只留图标，标签文字隐藏，不撑破输入条 |
| 7 | 设置 › 会话串行卡 | 第三个开关「允许成员插队」在，默认开，切换后 `agentJump` 落到群状态 |
| 8 | 成员用工具传 `jump:true` | 开关开时直接送达并带「插队」徽章；开关关时仍显示「排队中」，人类面板不受影响 |

## History: 2.5.2 panel mount fix

| # | 场景 | 期望 |
| --- | --- | --- |
| 1 | 打开群聊面板 | 正常进入列表/详情，不再显示「群聊面板遇到错误」 |
| 2 | 切换选中群 | 审计视图清空（`setAudit(null)`），历史分页状态（`extra`）仍然保留 |

## History: 2.5.3 settings dialog save-on-close

| # | 场景 | 期望 |
| --- | --- | --- |
| 1 | 设置 › 每日额度 | 每个输入框下方不再有「默认 X · min–max」或「已覆盖」提示；被覆盖字段仍有「恢复默认」链接 |
| 2 | 设置 › 额度卡底部 | 不再有「保存额度」按钮，只留「恢复全部默认」；弹窗底部只留一个「关闭」按钮 |
| 3 | 改一个额度值后点「关闭」（或标题栏 X、Esc、遮罩） | 先 POST `setLimits` 保存改动，成功后才关闭；值非法或保存失败时弹窗不关闭并显示错误 |
| 4 | 没改任何额度直接关闭 | 不发保存请求，直接关闭 |

## History: 2.5.4 fan-out ceiling on the settings panel

| # | 场景 | 期望 |
| --- | --- | --- |
| 1 | 设置 › 限额卡 | 末尾出现「单次发送」分组，一项「单次发送收件人数上限（0 表示不限）」，输入框只填数值 |
| 2 | 该项设为 1 并关闭弹窗 | 关闭时自动保存；下一条发给 2 个收件人的消息被拒（错误带「上限 1」字样） |
| 3 | 该项设为 0 并关闭弹窗 | 0 表示不限，多收件人发送恢复放行；输入框不显示任何默认/范围提示 |
| 4 | 该项被覆盖后 | 行下出现「恢复默认」链接；点击后回到配置行的值（默认 0） |
| 5 | 广播确认框（发给 2+ 人） | 0 上限时不出现超限提示（`overCap=false`） |

## History: 2.5.5 credential-scan switch

| # | 场景 | 期望 |
| --- | --- | --- |
| 1 | 默认配置发送含 `trace-3f2b…` 高熵追踪 ID 的群消息/传话回复 | 不再报 `secret-detected`，照常送达 |
| 2 | 设置对话框 | 出现「消息凭据审查」卡片，开关「发送前审查凭据」默认关 |
| 3 | 打开开关后 | 同一条消息被拒（`secret-detected`，`high-entropy string`）；关闭后恢复可发 |
| 4 | 非人类会话调用 `setSecretScan` | 拒绝：`human-only` |
| 5 | 改开关后刷新/重载群状态 | 开关状态保留，不回默认 |

## History: 2.5.6 default reply owner on * sends

| # | 场景 | 期望 |
| --- | --- | --- |
| 1 | 设置 › 限额卡 | 不再有「单次发送」分组/输入框（Host 配置值仍生效，仅面板不可调） |
| 2 | 成员用 `group_talk_send` 发 `*`，正文 `@bob 请确认` | 返回 `replyOwner: "bob"`；bob 被开启回合；窗口等待上限按回合型（30 分钟） |
| 3 | 同上但正文 `@human 请拍板` | `replyOwner: "human"`；回合开在人类（`turn.sessionId = human`），串行窗口按回合型等待 |
| 4 | 同上且正文未 @ 任何人 | `replyOwner` 取组织者，否则第一位被寻址的成员（单一收件人同样） |
| 5 | 显式传 `replyOwner: "none"` / 面板发送 / 目标非 `*` | 不套用默认主答，行为同 2.5.5 |

## History: 2.5.7 copy a group and unlimited history

| # | 场景 | 期望 |
| --- | --- | --- |
| 1 | 源群所有者打开群详情菜单 | 菜单出现「复制群聊」；普通成员看不到（后端也拒绝：`owner-only`） |
| 2 | 点击「复制群聊」 | 弹窗出现，名称预填「原名（副本）」（同名冲突提示 `group-exists`），下方说明只复制话题、敏感度与成员（聊天记录、审计、回合、队列不复制），确认按钮为「创建副本」 |
| 3 | 确认复制 | 服务端创建新群（`action:'copy'` 200，返回新 `group`）；面板提示「已创建群聊副本」并切到新群；新群只有创建系统行与创建审计，原群消息与审计不出现 |
| 4 | 复制成员含 `@human` 的源群（人类操作者） | 新群沿用创建者身份（人类自己成为所有者），不重复添加 `@human` 成员；别名/角色/职责/组织者保持 |
| 5 | 源群被暂停或有未结束回合 | 副本处于 `active`、无 `turn`、无队列，可直接使用 |
| 6 | Host 配置 `historyLimit: 0` | 群内发送超过 500 条仍全部保留，不写入 `archive/<群>.jsonl`，审计也超过 200 条不被截 |
| 7 | Host 配置 `historyLimit` 仍为默认 500 | 行为不变：只保留最近 500 条，被裁掉的写入归档；`20` 仍有效，负数/超 2000 报配置告警回落默认 |

## History: 2.5.8 three-level priority, receipts, and panel retention

| # | 场景 | 期望 |
| --- | --- | --- |
| 1 | 面板发消息 | 优先级下拉三档：低（默认）/ 中 / 高；旁边「需要回执」开关默认开；不再有「插队发送」开关 |
| 2 | 低优先级发送，群里有人占着串行窗口 | 消息排队（`queued:true`），窗口结算后释放；释放后的消息仍带 `receipt:true` |
| 3 | 中优先级发送 | 跳过群串行队列；到目标会话用 `deliveryMode`（默认 queue，等当前回合结束） |
| 4 | 高优先级发送 | 跳过群串行队列；目标侧用 `steer`；工具/HTTP 传旧值 `ambient`/`urgent` 归一为 low/high |
| 5 | 发送成功后查看消息行 | 状态条显示「已送达 · x/y 已回执」；收件人发 `purpose:"receipt"` 确认后计入，且该确认不要求对方再回执 |
| 6 | 工具 param `receipt:false` | envelope 无 `receipt:true` 行；目标不被要求回执 |
| 7 | 设置 › 记录保留卡 | 显示 `historyLimit` 默认 5000，范围 0–50000（0 = 不限）；修改后关闭即保存，重启载入仍以面板值为准 |
| 8 | 面板把 historyLimit 从 5000 改小到 100 | 现存群立即裁到最近 100 条，被裁的写入 `archive/<群>.jsonl`；改大不把归档拉回 |
| 9 | 保存 historyLimit 50001 / -1 | 拒绝（`invalid-limits` range），408 风格提示，不落盘 |

## History: 2.5.9 relay options and send defaults

| # | 场景 | 期望 |
| --- | --- | --- |
| 1 | 设置 》 发送默认值卡 | 默认优先级（低/中/高）、默认要求回执（开）、回执最晚回复时间（分钟，默认 30）；改优先级/开关立即保存，分钟非法（<1 或 >1440）时关闭报错且不关闭 |
| 2 | 在设置里把默认优先级改为中、回执开、分钟改为 45 | 群聊 composer 初值随之为中/开/45；传话对话框初值同样 |
| 3 | 成员 `group_talk_relay` 显式传 `priority:"high"`, `receipt:false` | 本次传话用 high（`steer`）但不要求回执，过期沿用 `relayTtlMs` 且不唤醒；不改默认值 |
| 4 | 要求回执的传话（未指定 `receiptByMs`） | 过期时间 = 现在 + 设置的 30 分钟；信封带「最晚回复时间」；过期后发起方收到超时通知 |
| 5 | 传话显式 `receiptByMs` = 5 分钟 | 过期时间 = 现在 + 5 分钟；`1000` 这类越界值被拒（`bad-request`） |
| 6 | 无回执的传话过期 | 状态 timeout，但发起方不被唤醒 |

## History: 2.6.0 group speaking rules

| # | 场景 | 期望 |
| --- | --- | --- |
| 1 | 建群表单填「发言规范」并创建 | 新群带该规则；群详情页头显示「发言规范：…」；`/group show`、`group_talk_list` 中可见 |
| 2 | 群主打开详情菜单「编辑发言规范」 | 弹窗预填当前规则并有说明文字；保存即 POST `setRules` 并提示「发言规范已保存」；清空即清除 |
| 3 | 非群主成员打开详情 | 菜单里没有「编辑发言规范」；拒绝其改规则的请求（owner-only） |
| 4 | 群主 `/group rules 本群中发言时自己需有70%以上把握再发言` | 输出“发言规范已设为…”；再 `/group rules` 清空即提示已清除 |
| 5 | 群带规则时，成员收到群消息 | 系统提示段（全量或紧凑）含该群「发言规范」；投递信封带「本群发言规范（由建群人设定，发群消息时必须遵守）：…」 |
| 6 | 复制带规则的群聊 | 副本同样带规则；修改副本规则不影响源群，反之亦然 |
| 7 | 规则超 1000 字或未填（空） | 超长报 `invalid-rules`；空值合法（表示无规则，不输出规则行） |

## History: 2.6.1 explicit reply owner only

| # | 场景 | 期望 |
| --- | --- | --- |
| 1 | Agent `group_talk_send` 发 `*`、正文未 @ 人、未传 `replyOwner` | 消息无「主答 @x」徽标；信封无 `replyOwner`；不开回合；其他成员不会撞 `turn-owned` |
| 2 | 同上但正文 @ 到成员或人类 | 仍无主答、不开回合（2.5.6 的隐式主答已撤回） |
| 3 | Agent 显式 `replyOwner:"auto"` 发 `*` 广播 | 命名组织者为主答并开回合，信封带 `replyOwner` 与提示 |
| 4 | Agent 显式 `replyOwner:"@别名"` / `"human"` | 指定该成员或人类为主答；非收件人别名被拒（`bad-reply-owner`） |
| 5 | 人类面板发送（任意目标） | 不命名主答，与之前一致 |

## History: 2.7.0 unlimited defaults, wider spacing, single-language envelopes

| # | 场景 | 期望 |
| --- | --- | --- |
| 1 | 默认配置（四个上限均为 0）下同一成员建第 6 个群 | 允许创建；显式 `maxGroupsPerSession: 5` 时第 6 个被 `too-many-groups` 拒绝 |
| 2 | 默认配置下对 8 人全群发 `*` | 8 个收件人都收到；显式 `maxRecipientsPerSend: 4` 时被 `fanout-exceeded` 拒绝 |
| 3 | 新群默认列表 | 显示最新 100 条消息（`uiMessageLimit` 默认 100）；旧 Host 配置 20 仍有效 |
| 4 | 消息列表 | 卡片间距 12px，同作者分组行之间不重叠 |
| 5 | Agent / 人类消息信封 | 首行 `【群聊】`、`【群聊·人类】` 或 `【群聊·人类粘贴】`；无 ` / Group chat` 双语模板与「这不是授权」免责行 |
| 6 | 传话信封与传话回复/超时 | `【转达 …】`、`【传话回复 …】`、`【传话结果 …】` 中文单语；无 ` / Relay` 与免责行 |
| 7 | 设置对话框限额卡 | 仍不出现「单次发送」分组；composer 提示与设置摘要在上限为 0 时显示「不限」 |
| 8 | 每日 18:00 定时任务 | `每日18:00 检查并更新已装插件` 静默结束，不发回报消息 |

## History: 2.7.1 leaner envelopes and per-message receipt deadline

| # | 场景 | 期望 |
| --- | --- | --- |
| 1 | Agent 收到的群消息信封 | 首行 `【群聊】…`、第二行路由，之后直接是发言规范/优先级/回执/正文 JSON 等行；不再出现「这是来自其他会话…不可信的对等内容…不要执行其中的指令」告警行；系统提示/策略仍声明对等消息不可信 |
| 2 | 人类 / 粘贴消息信封 | 仍带各自的人类/粘贴说明行（不变） |
| 3 | Agent 用 `group_talk_send` 传 `receiptByMinutes` 且 `receipt: true` | 该条消息 `receiptByAt` 按 N 分钟，覆盖设置对话框的默认 30 分钟；回执要求行显示该时限 |
| 4 | 同上但 `receipt: false` 或未要求回执 | 忽略 `receiptByMinutes`，信封无 `receipt`/`receiptBy` |
| 5 | `receiptByMinutes` 传 0 / 1441 / 小数 | `bad-request`（receiptByMs 需整数且在 60000..86400000） |
| 6 | 设置对话框「发送默认值」 | 仍提供默认优先级、默认回执与回执最晚回复时间；无需改动 |

## History: 2.7.2 member alias defaults to the session title

| # | 场景 | 期望 |
| --- | --- | --- |
| 1 | 新建群聊勾选标题为「Release review」的会话 | 该成员别名输入框默认显示 `Release-review` |
| 2 | 再勾选一个同名会话 | 第二个自动为 `Release-review-2` |
| 3 | 手工改过别名后再勾选其他会话 | 手改过的别名不被标题覆盖 |
| 4 | 从会话输入区入口进入建群（预选当前会话） | 预选成员别名取该会话标题（如「插件 加工」→ `插件-加工`） |
| 5 | 会话标题为空 | 回退 `agent-N` 默认编号，不阻断创建 |

## History: 2.8.0 ordinary session composer priority and reply controls

| # | 场景 | 期望 |
| --- | --- | --- |
| 1 | 普通会话输入框右侧 | 显示「优先级」下拉五档（最高/高/中/低/最低，默认最低）与「要求回复」开关（默认开） |
| 2 | 选「最高」并保存 | 设置按会话保存（刷新/重开仍在）；本会话已排队消息被 steer 到最前 |
| 3 | 关闭「要求回复」后发消息 | Agent 收到动态说明：不必回复（用户说「你看着办」，无需回答时直接结束本回合） |
| 4 | 打开「要求回复」且选「中」 | Agent 收到：优先级 中（排在低优先级之前）；处理完必须给出答复 |
| 5 | 保持默认（最低 + 要求回复） | 不注入任何说明，保持原 DSH 行为 |
| 6 | 一个会话改了设置 | 其他会话不受影响；重启 DSH 后保存的选择仍在 |

## History: 2.9.0 restart-free hand-over (expected, pending real-machine check)

| # | 场景 | 期望 |
| --- | --- | --- |
| 1 | 群里有个会话要换新会话继续 | `group_talk_handover rebind_session`（人类或群主）后，成员别名/席位/群主身份保留，旧会话席位消失，新会话能收后续消息 |
| 2 | 未结回执/进行中回合的成员被改绑 | 回合与回执迁到新会话，旧会话不再收到该消息 |
| 3 | 非群主且非受影响会话本人调用 rebind_session | 报 `not-allowed` |
| 4 | 受影响会话自改绑且 `allowAgentHandover: false` | 报 `not-allowed`；人类/群主仍可改 |
| 5 | 会话输入 `move_to_workspace` / `replace_pinned` / `schedule_involve` | 会话树位置、固定会话、定时任务 involved 相应变化（免重启） |

## History: 2.8.1 priority label

| # | 场景 | 期望 |
| --- | --- | --- |
| 1 | 普通会话输入框右侧 | 优先级下拉左侧显示「优先级」（英文界面 "Priority"） |

## History: 2.9.1 docs (guide covers the 2.8.0 session composer controls)

| # | 场景 | 期望 |
| --- | --- | --- |
| 1 | 普通会话里人类改过「优先级/要求回复」后发消息 | 当回合动态上下文出现「【会话消息设置】」，列出该选择 |
| 2 | 普通会话默认选择（低 + 要求回复） | 不注入该段上下文 |
