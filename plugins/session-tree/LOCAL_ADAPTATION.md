# LOCAL_ADAPTATION — @dc165015/dsh-session-groups 0.3.0-compat.5

## 上游来源与校验
- 上游包：`dsh-session-groups@0.3.0`，作者 westformula1。
- 仓库：https://github.com/westformula1/dsh-session-groups.git
- 下载地址：https://registry.npmjs.org/dsh-session-groups/-/dsh-session-groups-0.3.0.tgz
- 下载日期：2026-12-26
- Tarball SHA-256：`404a810498f21e0a836883e7b49f9ae9ce473c45d47d8d452e529ad7d6e97125`
- Registry integrity（已用 tarball 重新计算比对，match=true）：`sha512-lQHrrsE5Uwxuw/E6ae2CLDRsKecTrVYzClm2mXLSHppadoOzoWVcI/pyCMpbewDuOz/p1kRQzYeoNycjKZlakg==`
- 原始文件 SHA-256（解压后、本地修改前）：
  - `package.json`: `2921dabadf309de9debcb879997e2000f3ae44ae83c24e688544bee53b3ac73d`
  - `cordis.patch.yml`: `a1576b87680fb26845c5e7089d3c76c396bfa99403ea25537490331d13e15872`
  - `lib/index.js`: `faa887b2a43c82e547a1c9100b561ba7a4446fd79d30d936305ad2af74bb982f`
  - `lib/client.js`: `14f85280c83ebde1faaa1c40ab33783ef99202d56e638ab44c717bf98e52c8e4`
  - `README.md`: `aed8a072c71aa4901305732e34eb2b748a53f01709e92fffa6eb4622a38c838b`
  - `CHANGELOG.md`: `86fc6a30aa980cdd371e24a9e882fd223e720badc33353d2a49f2f25b7dd1604`
- 备份目录：`D:/股票/股评/_session_tree_backup_20261226_1735`（profile 的 package.json、pnpm-lock.yaml、cordis.patch.yml 与 npm 元数据/tarball）。

## 运行时目标
- DSH Desktop `0.3.0-rc.5`，profile：`C:/Users/PC/.dsh/profiles/desktop`。
- 上游 manifest 声明 `dsh.engines.dsh = >=0.2.2-rc.1 <0.3.0`，README 目标为 0.2.2 系列；本机为 0.3.0 预发布，因此进行最小本地适配。

## 本地改动
1. `package.json`: `version` 由 `0.3.0` 改为 `0.3.0-local.1`，明确这是本地适配版本。
2. `package.json`: `dsh.engines.dsh` 由 `>=0.2.2-rc.1 <0.3.0` 改为 `>=0.2.2-rc.1 <0.3.0 || >=0.3.0-0 <0.4.0`，显式覆盖当前 0.3 预发布及 0.3 系列。
3. 其余 manifest、`cordis.patch.yml` 与上游源码暂不改动；先验证仅放宽引擎声明能否在当前 DSH 的侧栏 DOM 上工作。

## 安装与回滚
- 计划以 `link:D:/股票/股评/session_tree_plugin` 安装到 desktop profile，并在 profile 的 `dsh.profile.bundles` 中包含 `dsh-session-groups`。
- 回滚：移除 `dsh-session-groups` bundle/依赖，或用备份目录中的 `package.json.bak`、`pnpm-lock.yaml.bak`、`cordis.patch.yml.bak` 恢复 profile，并在 profile 目录执行 `pnpm install`；保留 `~/.dsh/session-tree.json` 作为数据备份，除非用户确认删除。
- （历史记录）0.3.0-local.1 阶段不改 npm registry 上的包，仅本地 link 源生效；自 2026-12-26 起本 fork 以公开 npm 包 `@dc165015/dsh-session-groups` 发行，profile 使用公开包而非本地 link。

## 运行时验证结果（2026-12-26）
- 安装已完成：desktop profile 的 `dependencies["dsh-session-groups"]` 为 `link:D:/股票/股评/session_tree_plugin`，`dsh.profile.bundles` 包含 `dsh-session-groups`；插件页显示该插件已启用（无需重启 Desktop）。
- 静态检查：`node --check lib/index.js`、`node --check lib/client.js` 通过，manifest JSON 可解析；`session_tree_plugin/selftest.mjs` 170 项 PASS（0.3.0-compat.2 新增复制 Session ID 快捷键自测）。
- 实测通过：新建顶层分组与嵌套子分组、折叠/展开、重命名；会话右键菜单“移动会话”把“DSH错误修复”移入分组；分组计数 0→1、状态文件 assignments 落盘；Ctrl+Z 撤销移动与 Ctrl+Y 重做均正确；删除分组时子分组提升为顶层、被移入的会话回到未分组，Ctrl+Z 可恢复父子嵌套与归属；F5 刷新后分组计数与组内会话仍恢复。
- 清理：删除全部临时验收分组，最终 `state.workspaces` 为空；没有改动原有会话。实际持久化文件为 `C:/Users/PC/.dsh/storages/dsh-session-tree/state.json`（不是 README 所写的 `~/.dsh/session-tree.json`）。
- 未覆盖：WinCU 合成拖拽未能触发 HTML5 dragstart，因此移动会话改用右键菜单验证；浅/深色主题与 Console 错误未做自动化验证。

## 公开发行版（2026-12-26）
- 本 fork 以 scoped 包公开分发：`@dc165015/dsh-session-groups@0.3.0-compat.1`，保留上游作者 westformula1，fork 维护者 dc165015，MIT。
- 公开源码：https://github.com/dc165015/dsh-plugins/tree/main/plugins/session-tree
- npm：https://www.npmjs.com/package/@dc165015/dsh-session-groups
- 安装命令：`dsh plugin --profile desktop add @dc165015/dsh-session-groups@0.3.0-compat.2`
- 为公开发行新增的改动：`package.json` 的 name/version/repository/homepage/bugs 与 contributors；`cordis.patch.yml` 的 bundle name；`lib/client.js` 的模块 id。engines 保持 `>=0.2.2-rc.1 <0.3.0 || >=0.3.0-0 <0.4.0`；功能代码、内部 host 插件名 `session-tree`、`MARK`、localStorage 键 `dsh-session-tree.state.v1` 与落盘路径 `$DSH_HOME/storages/dsh-session-tree/state.json` 未改，已有分组数据保留。
- 本地 `link:` 安装仅为开发期验证；desktop profile 已改用上述 npm 公开发行包。

## 0.3.0-compat.2（2026-12-27）
- 新增功能：会话标题右侧 `···` 菜单的「复制 Session ID」项显示 `Ctrl+Shift+C` 键帽（macOS `⌘⇧C`），并通过 DSH `shortcuts` 服务注册 `session-tree.copySessionId`；菜单打开时优先复制该标题的会话，菜单关闭时在页面正文复制当前主视图会话；输入框/终端/对话框放行，剪贴板失败回退，结果通过菜单通知或 toast 反馈。
- 不改 host `lib/index.js`、存储键、host 插件名 `session-tree`、`MARK` 与已有分组数据格式。
- 自测：`node --check lib/index.js`、`node --check lib/client.js`、`node --check selftest.mjs` 通过；`node selftest.mjs` 输出 `PASS session_tree_selftest (170 checks)`。
- npm 公开版本：`@dc165015/dsh-session-groups@0.3.0-compat.2`；源码目录 https://github.com/dc165015/dsh-plugins/tree/main/plugins/session-tree 。

## 0.3.0-compat.3（2026-12-28）
- Host 成为分组状态唯一写者：新增纯状态模块 `lib/tree-core.js`（命令校验/排序/恢复/拒绝），重写 `lib/index.js` 的 Host 路由命令层、串行 CAS、`.bak` 恢复、CLI 文件队列（`inbox/`、`outbox/`，约 250ms 轮询）、`requestId` 去重缓存、超时和清理；启动时在 `ctx.skills` 注册运行时技能 `session-tree`（正文来自同一 `docs/AGENT_GUIDE.md`，附 Node 与 CLI 绝对路径）。不新增 Host 工具，不改 `ops-ptc`/`pinnedHostTools`/`ops-tools.user.json`。
- 侧栏 `lib/client.js` 的所有编辑迁到 Host 命令层（`sendUiCommand`）：UI 与 CLI 共用校验、排序与写盘；移除 UI 的整份保存与离线本地写，改为约 2.5s 轮询/前台检查、外部改动清空撤销历史、Host 离线只读提示；旧 localStorage 只通过 `state.import` 迁移一次。
- 新增 CLI `bin/session-tree.mjs`：`group list/show`、`session find/move/remove`；写入只允许已有分组内移动/换位/移出，精确 Session ID，`--position first|last|before|after`；stdout 输出稳定 JSON。操作说明（唯一说明源）：`docs/AGENT_GUIDE.md`。
- 测试：`selftest.mjs` 239 项（含 Host mock 的 UI 命令/撤销/外部同步/离线只读/清理）、`test/test-core.mjs` 172 项（纯命令层/排序/拒绝/sanitize/restore/import）、`test/test-host-cli.mjs` 163 项（临时 `DSH_HOME`、真实 CLI + Host 队列、并发、去重、锚点校验、超时；含 2 项技能正文断言）。均通过。
- 数据兼容：`state.json` 仍为 `version: 1`，存储路径与设置键不变；无数据仍按空状态处理，损坏时优先 `.bak`。
- 未发布 npm 的本地验证版本；发布前先按本文件做本地安装和运行验收。
- 实机修复（2026-12-28，DSH Desktop 0.4.0-rc.1）：运行时技能登记补 `source: 'runtime'`（0.4 的 `validateDefinition` 要求该字段为字符串，否则目录可见但 `skill` 工具加载报 `loaded skill "session-tree" source must be a string`）；技能正文明确推荐 PATH 中的 `node`，给出 PATH 无 `node` 时设置 `ELECTRON_RUN_AS_NODE=1` 用 DSH Electron 运行时的回退（已实测可用）；`dsh.engines.dsh` 增加 `|| >=0.4.0-0 <0.5.0`，覆盖 0.4 预发布与正式版。已通过真实 `tools.skill({name:'session-tree'})` 加载与 CLI 队列验证。
- 验收后本地 link 重装为 `0.3.0-compat.3`（profile dependency 为 `link:D:/股票/股评/session_tree_plugin`）；最终测试结果：`selftest` 239 项、`test-core` 172 项、`test-host-cli` 163 项全部通过。
## 0.3.0-compat.4（2026-12-29）
- 需求（用户）：会话可新建、归档/退档、改名组内所有会话；会话标题菜单的「复制 Session ID」旁显示快捷键 `Ctrl+Shift+C`。复制 Session ID 快捷键提示已在 compat.2 实现，compat.4 补充会话与分组菜单的生命周期/批量入口并复核。
- Host `lib/index.js`：`runtimeFromScope` 接入 `sessionController.create/rename`、`workspaceRegistry.archiveSession/unarchiveSession/archivedSessionIds` 与 `workspace/session-activity` 瀑布；新增 `session.create/rename/archive/unarchive`、`group.batchRename/batchArchive/batchUnarchive` 命令；`/session-tree` RPC 新增 `lifecycle` 方法并返回 `details`。
- 侧栏 `lib/client.js`：会话右键菜单新增重命名与归档/取消归档（复用原生 `uiWorkspace.requestSessionRename/archiveSession/unarchiveSession`）；分组右键菜单新增批量改名对话框与批量归档/取消归档确认（默认包含子分组，调用 Host lifecycle RPC，活动会话单独确认 stop-activity）。
- CLI `bin/session-tree.mjs`：新增对应命令、`--title/--mode/--prefix/--suffix/--start/--digits/--group/--preview/--apply/--recursive/--no-recursive/--include-archived/--stop-activity`；操作说明 `docs/AGENT_GUIDE.md` 与运行时技能描述同步。
- 测试：`selftest.mjs` 308、`test/test-core.mjs` 172、`test/test-host-cli.mjs` 292 全部通过；本地 link 安装，未发布 npm 0.3.0-compat.4。
- 回滚：恢复 compat.3 备份文件或移除本版本；新增命令只调用会话生命周期服务，不改 `state.json` 格式与存储路径。

## 0.3.0-compat.5（2026-12-29）
- 需求（用户）：所有本地插件从发布地址安装，DSH 不得用 link；会话组插件从 link 切回 npm 版本。
- 内容：文档与发布同步，无功能改动。npm 发布包首次完整包含 compat.4 的会话生命周期/批量整理代码（lib、bin）、`docs/AGENT_GUIDE.md`、test、assets；指南加「适用版本」行；README 安装命令改为 compat.5。
- 测试：`selftest.mjs` 308、`test/test-core.mjs` 172、`test/test-host-cli.mjs` 292 全部通过。
- 发布与安装：npm `@dc165015/dsh-session-groups@0.3.0-compat.5`；profile dependency 由 `link:D:/股票/股评/session_tree_plugin` 改为 `0.3.0-compat.5`。
