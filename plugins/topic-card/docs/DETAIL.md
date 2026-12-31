# 选题卡实现说明

## Host `index.js`

- `apply(ctx, config)` 依赖 `tools`、`connection`：注册 `topic_card` 工具与四条 fetch 路由（pending / respond / dismiss / attachment）。`normalizeAttachments()` 校验 `attachments`（路径存在且为普通文件、最多 12 个、重复路径去重、`name`/`note` 长度上限、32MB 预览上限），按扩展名给 `kind`（image / pdf / text / other）与 `mime`。结算（resolve/reject）后卡进入 `recent`（15 分钟 TTL，最多 40 张），附件路由对 pending 与 recent 卡都可读。
- 每次 `topic_card` 调用创建内存卡（`pending` Map）：规范化选项（唯一标签、单一推荐项、默认第一项）、设置 `deadlineAt = createdAt + timeoutSeconds*1000`（默认 600s），返回一个等到人类选择/超时/中止的 Promise。
- `GET /api/topic-card/pending` 返回按创建时间排序的活动卡（含 `serverNow`、`deadlineAt`）；`POST|GET /api/topic-card/respond` 校验 `id`/`selected` 后 resolve 工具，并移除卡（GET 走查询参数 `id`、`selected`、`custom`）。`POST|GET /api/topic-card/dismiss` 以 `status: dismissed` 结束卡，`instruction` 要求调用方不要反复弹卡。请求体读不出时返回 400 `missing-body` / `invalid-json`。
- 超时 resolve `{status:'timeout',instruction}`，其中指令要求调用方立即用 `group_talk_relay` 请 sec 转告；不把超时视为同意。信号 abort 时 reject 并移除卡。
- 选项、字段长度等静态规则见 `README.md`；测试用 `selftest.mjs`。

### 默认提问通道（系统提示注入）

- `normalizeAskDefault(config.askDefault)` → `{ enabled, mode: 'prefer'|'only', exceptions }`；`buildAskPolicy()` 生成中文规则段（默认用 `topic_card`、不用内置 `ask_user_question`、选项须恰好一个 `recommended`、`timeout` 不等于同意、超时后 `group_talk_relay` 请 sec、`only` 模式不得改用内置、`exceptions:false` 时不设例外）。
- 仅当 `enabled === true` 且 `ctx.systemPrompt.context` 可用时注册；段名 `topic-card:ask-policy`，order 取 `ctx.systemPrompt.getSectionOrder('TEAM_POLICY')`（拿不到时 900），`interpolate: false`，`text({agent})` 在无 agent 时返回空串。
- `GET /api/topic-card/policy` 回显 `{ available, enabled, mode, exceptions, order, text }`，用于排查"系统提示里实际写了什么"。

### 人批历史（store + 路由）

- 内存 `history` 数组（上限 300）由 `loadHistory()` 在每次 `apply()` 时从 `historyPath()` 读回：默认 `~/.dsh/topic-card/history.json`，可用环境变量 `DSH_TOPIC_CARD_HISTORY` 覆盖（selftest 用临时目录）。
- `recordOpening(card)` 在 `pending.set(id)` 之后落一条 `status:'pending'` 记录；`recordSettled(card, result)` 在 `card.settle`/`card.fail` 中把状态改为 answered / dismissed / timeout / aborted，并带 `selected`、`custom`、`settledAt`、`waitedSeconds`。
- `saveHistory()` 用 `writeFileSync(.tmp)` + `renameSync` 原子替换，失败只写诊断日志不抛。读回时把仍为 `pending` 的记录改记为 `aborted`（`lostAfterRestart:true`）——重启后没有 live 对话框，不能让它长期挂在侧栏徽标上。
- `GET /api/topic-card/history?status=pending|settled|all&limit=`（limit 1–300，默认 100）返回倒序条目，`background` 截 400 字、`options` 不进列表、待批项带 `remainingMs`；`counts` 汇总 pending/answered/dismissed/timeout/aborted/total。

## Client `client.js`

- 根级 `shell.overlay` 注册 `topic-card`；组件以 `fetch` 轮询 pending，显示模态对话框、倒计时、推荐徽标、单选列表、补充说明与提交按钮。
- 侧栏底部槽位 `sidebar.footer.action` 注册「人批历史」入口（id `topic-card-history`、order 10，`wide === false` 时只显示图标），每 5s 轮询 `GET /api/topic-card/history?limit=1` 取 `counts.pending` 显示徽标。
- 清单对话框（portal 到 body，同样用 `.tc-layer`/`.tc-dialog`）分「待批」「已批」两段，3s 刷新、500ms 走秒；点击待批行调用模块级 `requestFocus(id)`：`focusListeners` 广播给 `TopicCardOverlay`，overlay 的 `active` 变为 `cards.find(id) || cards[0]`，因此多张待批时也能直接弹出被点的那张，并关闭清单。
- 对话框使用主题 token（`--dsw-alias-*`、`--dsh-content-font-delta` 等），无第三方导入；客户端不使用 DSH 模块，只依赖全局 `React`（宿主传入）。
- 来龙去脉 `.tc-background` 为独立滚动区（`max-height: min(40vh,360px); overflow-y:auto; overscroll-behavior:contain`）。
- 附件清单渲染在来龙去脉下方；点击后 `fetch` 同源 `/api/topic-card/attachment?card=&index=`，文本用 `<pre>`（前 200000 字，超出标明截断），图片/PDF 用 blob URL，其它类型给 `<a download>`；blob URL 在切换附件、切换卡或卸载时 `URL.revokeObjectURL`。
- 倒计时每秒刷新；超时后 Host 不再返回该卡，客户端下次轮询隐藏；若提交得到 409，则显示过期提示并立即刷新。
- 提交与轮询都带 `AbortSignal.timeout`（12s / 15s）；提交优先 POST，超时或失败自动改用 GET 并记住该方式（localStorage `dsh.topic-card.submit-mode`）。失败时显示具体错误码。
- 「关闭（不作答）」按钮调用 dismiss；成功后刷新。
- 诊断日志：Host 端把 respond/dismiss/pending 变化写入 `os.tmpdir()/dsh-topic-card-diag.log`。
