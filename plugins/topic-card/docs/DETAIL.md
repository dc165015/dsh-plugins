# 选题卡实现说明

## Host `index.js`

- `apply(ctx, config)` 依赖 `tools`、`connection`：注册 `topic_card` 工具与四条 fetch 路由（pending / respond / dismiss / attachment）。`normalizeAttachments()` 校验 `attachments`（路径存在且为普通文件、最多 12 个、重复路径去重、`name`/`note` 长度上限、32MB 预览上限），按扩展名给 `kind`（image / pdf / text / other）与 `mime`。结算（resolve/reject）后卡进入 `recent`（15 分钟 TTL，最多 40 张），附件路由对 pending 与 recent 卡都可读。
- 每次 `topic_card` 调用创建内存卡（`pending` Map）：规范化选项（唯一标签、单一推荐项、默认第一项）、设置 `deadlineAt = createdAt + timeoutSeconds*1000`（默认 600s），返回一个等到人类选择/超时/中止的 Promise。
- `GET /api/topic-card/pending` 返回按创建时间排序的活动卡（含 `serverNow`、`deadlineAt`）；`POST|GET /api/topic-card/respond` 校验 `id`/`selected` 后 resolve 工具，并移除卡（GET 走查询参数 `id`、`selected`、`custom`）。`POST|GET /api/topic-card/dismiss` 以 `status: dismissed` 结束卡，`instruction` 要求调用方不要反复弹卡。请求体读不出时返回 400 `missing-body` / `invalid-json`。
- 超时 resolve `{status:'timeout',instruction}`，其中指令要求调用方立即用 `group_talk_relay` 请 sec 转告；不把超时视为同意。信号 abort 时 reject 并移除卡。
- 选项、字段长度等静态规则见 `README.md`；测试用 `selftest.mjs`。

## Client `client.js`

- 根级 `shell.overlay` 注册 `topic-card`；组件以 `fetch` 轮询 pending，显示模态对话框、倒计时、推荐徽标、单选列表、补充说明与提交按钮。
- 对话框使用主题 token（`--dsw-alias-*`、`--dsh-content-font-delta` 等），无第三方导入；客户端不使用 DSH 模块，只依赖全局 `React`（宿主传入）。
- 来龙去脉 `.tc-background` 为独立滚动区（`max-height: min(40vh,360px); overflow-y:auto; overscroll-behavior:contain`）。
- 附件清单渲染在来龙去脉下方；点击后 `fetch` 同源 `/api/topic-card/attachment?card=&index=`，文本用 `<pre>`（前 200000 字，超出标明截断），图片/PDF 用 blob URL，其它类型给 `<a download>`；blob URL 在切换附件、切换卡或卸载时 `URL.revokeObjectURL`。
- 倒计时每秒刷新；超时后 Host 不再返回该卡，客户端下次轮询隐藏；若提交得到 409，则显示过期提示并立即刷新。
- 提交与轮询都带 `AbortSignal.timeout`（12s / 15s）；提交优先 POST，超时或失败自动改用 GET 并记住该方式（localStorage `dsh.topic-card.submit-mode`）。失败时显示具体错误码。
- 「关闭（不作答）」按钮调用 dismiss；成功后刷新。
- 诊断日志：Host 端把 respond/dismiss/pending 变化写入 `os.tmpdir()/dsh-topic-card-diag.log`。
