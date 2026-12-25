# 会话任务组 (dsh-ui-session-groups)

DSH Web / Desktop 插件：把会话按「任务组」归到组长会话名下，仅作**界面列表分组**，不会把成员会话变成真正的 DSH subagent（不修改 session header / history / origin）。

## P0：分组界面

- **会话 `···` 菜单**：「并入其它会话…」打开页内选择器，搜索并选择组长会话 A；确认后 B 归入 A 的任务组。默认组名为「A 标题 的任务组」。
- **侧栏「任务组」入口**：自定义侧栏面板（`sidebar.panellist` + `main` 键控页面），显示可折叠的任务组：组长会话 + 组员会话；显示运行状态点；可打开会话、移出成员、添加成员、重命名、解散、折叠。
- **会话行徽标**：已归组的会话在 `sidebar.session.row.trailing` 显示小 `组` 徽标，悬停显示组名。
- 不替换内置会话列表 / WorkspaceBrowser；原会话列表照常可用。

## P1：组长工具（仅组长可调用）

- `session_group_members()`：返回当前会话作为组长的任务组、组员会话列表（尽量带标题）。
- `session_group_send({sessionId, message, mode?})`：向本组组员会话发送消息，通过 `ctx.get("sessionController").prompt()` 投递；`mode: "queue"`（默认，等当前回合结束）或 `"steer"`（下一个 step 插入）。消息会带上「会话组消息 · 组长 → 组员」来源说明，并注明不是人类直接输入。
- 仍然不是 subagent：不会终止/接管成员会话、不继承权限、不共享上下文、不自动回传结果；成员回复留在其自身会话。

## 数据与规则

- 数据文件：默认 `~/.dsh/session-groups.json`（可用插件配置 `dataFile` 指定），原子写入；结构 `{version:1, groups:[{id,name,leaderSessionId,memberSessionIds,collapsed,createdAt,updatedAt}]}`。
- 一个会话最多属于一个组；不支持组嵌套；组长不出现在成员中；移出最后一名成员自动删除空组；不删除/归档会话。
- 找不到的会话仍保留在组数据里，界面标题回退为会话 id；不会自动清理。

## Host 路由（同源鉴权）

- `GET /api/session-groups`
- `GET /api/session-groups/sessions`（从 sessionController.list 读取当前可见会话）
- `POST /api/session-groups/assign` `{sessionId, leaderSessionId, name?}`
- `POST /api/session-groups/remove` `{sessionId}`
- `POST /api/session-groups/rename` `{groupId, name}`
- `POST /api/session-groups/dissolve` `{groupId}`
- `POST /api/session-groups/collapse` `{groupId, collapsed}`

## 安装

```bash
dsh plugin --profile <profile> add dsh-ui-session-groups
```

或在 DSH 插件页 **添加插件** 选择本目录 / 在 dsh-market 安装。

## 自测

```bash
node --check index.js
node --check client.js
node selftest.mjs
```

## 许可

MIT © dc165015
