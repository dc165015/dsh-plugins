# Changelog

## 0.1.0 — 2026-12-31

首个版本。

- 左侧栏底部新增「人话历史」入口（`sidebar.footer.action`，侧栏收起时只显示图标）。
- 全屏对话框按会话标题分组列出人类发言：会话块头显示标题、工作目录名、创建日期、条数，点开展开。
- 仅收录人类发言：`user/message` 且 `data.source.kind === 'user'`；系统注入、时间上下文、计划模式、技能目录、定时任务、agent 中转、子代理回执一律排除。
- 分页：会话列表每批 40 个；会话内按每页 100 条由新到旧加载，可继续「加载更早的发言」。
- 搜索：限定 `prompt` 字段（人类发言），跨会话按会话聚合，单会话范围直查；索引不可用时自动降级为逐会话直接匹配并在界面标注。
- 定位：`seq → 消息 id → 聊天行 key`，`openSession` + `loadThrough(seq)` 后按 `data-chat-node-key` 精确匹配，消息 id 后缀与正文前 40 字两级兜底；命中行加蓝色高亮环约 4 秒。
- 五条只读路由：`/api/human-history/{groups,messages,search,locate,health}`；服务经 `ctx.get` 惰性探测，缺失返回明确错误码。
- Host 侧会话解析结果内存缓存（12 个会话 / 30 分钟），标题缓存 2 分钟。
- 文案中英双语（`locale/zh.json`、`locale/en.json`；客户端 `DICT` 同步）。
- 测试：`node --test test/*.test.mjs` 18 项全通过；`node selftest.mjs` 5 项全通过。
