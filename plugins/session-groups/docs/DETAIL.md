# 会话任务组实现说明

## Host `index.js`

- `createStore(dataFile)`：同步读写 JSON（原子写：临时文件 + rename）；载入时清洗：一个 leader 一个组、成员唯一、leader 不在 members、空组丢弃。
- `assign(body)`：禁止同一会话、禁止把已有组长的会话归入其它组、禁止把已是组员的会话作组长（不嵌套）；若成员已在别的组则迁移（旧组空则删除）；返回 `{group, movedFrom}`。
- `remove/rename/dissolve/collapse`：按组操作；路由通过 `ctx.connection.fetch.register` 注册（`requestBody: "buffered"`），同源鉴权；错误统一 `{ok:false,error,message}` 与 400/404/409/500。
- 工具：`session_group_members`、`session_group_send` 通过 `ctx.tools.register`（普通对象定义，与已安装 group-chat 相同方式，不依赖 profile 里缺失的 `@deepseek-ai/dsh-tools`）。调用者通过 `exec.agent.id` 判定为组长，非组长直接抛错。
- `session_group_send`：用 `ctx.get("sessionController").prompt({ requestId, sessionId, mode, content:[{type:"text",text}] }, AbortSignal.timeout(30000))` 投递；消息正文包裹来源与「非人类直接输入」说明。

## Client `client.js`

- 模块 id = 包名 `dsh-ui-session-groups`；注册 `sidebar.panellist`（任务组图标）+ `main` key 页面、`sidebar.workspaces.session.menu.item`「并入其它会话…」、`sidebar.session.row.trailing` 组徽标、`shell.overlay` 选择器模态框。
- 轮询 `GET /api/session-groups`（2 秒），打开/变更时拉取 `/api/session-groups/sessions`；选择器支持搜索、显示已有组、确认归组/加成员。
- 页面使用 `uiWorkspace.openSession(sessionId)` 打开会话；组长/组员/未分组列表均只展示普通会话（排除 subagent/side 和空白会话的未分组列表）。
- 折叠、重命名、解散、移出等操作写 Host 路由并刷新。页面图标、行徽标和选择器全部使用自有 `sg-*` 样式与主题 token，不导入 DSH 客户端包。

## 边界

- 非 subagent；不会改变 `origin`/`parentSession`/`delegationDepth` 或 subagent 管理关系。
- P1 消息到组员后不会自动回传给组长；需要回传时由成员按正常流程回复/群聊 relay。
- Host 重启不丢数据；会话被归档/删除时组元数据保留；`session_group_send` 对归档/缺失会话的投递结果取决于 sessionController。
