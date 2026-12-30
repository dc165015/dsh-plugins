# Changelog

## 0.3.0-compat.9 — 2026-12-30

### Changed
- 验收通过后移除临时诊断条 `copy-diag`（`copyDiagBox()`、`const diag`、`diag.*` 字段、`seenLabels`/`rowCount` 计数、注入回调诊断与 `window.__DSH_ST_COPY_DEBUG__`）；`activeCopyMenuTarget`、`session`/`sessionHeader` 装饰、locale 回退标签与 `resolveCopySessionId` 保持不变。
- 版本号 `0.3.0-compat.9`；不改 `state.json` 格式、存储路径、Host/CLI 协议或快捷键行为。

### Tests
- `selftest.mjs` 312 项、`test/test-core.mjs` 172 项、`test/test-host-cli.mjs` 421 项全部通过。

## 0.3.0-compat.8 — 2026-12-30

### Fixed
- **「复制 Session ID」菜单项不显示快捷键标注 / 快捷键不认侧栏菜单目标**（DSH 0.4.0）：左侧会话行「…」菜单与右键菜单的 context menu target kind 为 `session`（`ui-workspace` 的 `session-actions/context-menus.tsx` 以 `session.id` 注册复制项，无 commandId），会话标题「…」菜单才是 `sessionHeader`。`lib/client.js` 的 `decorate()` 与快捷键解析此前只认 `sessionHeader`，遇到 `session` 直接提前返回，因此 copy-diag 显示 `active:"session"` 而 `menus/rows/matched` 仍为 0。现新增 `activeCopyMenuTarget(menus)` 同时接受两种 kind（均带 `value.sessionId`），`decorate()` 与 `resolveCopySessionId` 共用它；其它 kind（如 `workspace`）仍清提示。当 `workspace` locale 查不到 `menu.sessionId` 时，标签匹配回退到内置双语标签「复制 Session ID」/「Copy Session ID」；locale 可用时仍只匹配其返回值（避免错配其它菜单项）。

### Changed
- 诊断条 `copy-diag`（左下角）与 `diag.*` 字段保留在本版供验收；验收通过后下一版移除。
- 版本号 `0.3.0-compat.8`；不改 `state.json` 格式、存储路径或 Host/CLI 协议。

### Tests
- `selftest.mjs` 312 项（原 308：把「session 菜单不装饰」改为装饰断言，新增 kind `session` 装饰、kind `workspace` 清提示、`session` 目标在 editable/sidebar 上下文下优先复制菜单会话 id）、`test/test-core.mjs` 172 项、`test/test-host-cli.mjs` 421 项全部通过。

## 0.3.0-compat.7 — 2026-12-29

### Fixed
- **孤儿会话移动失败（无需重启）**：当会话已被 DSH 重新绑定、不在当前工作区 `sessionIds` 中，但 session-tree 的分组 `state.json` 仍保留其归类时，`session move` 等命令原先直接返回 `session_not_in_workspace`；手工改 `workspace.json` 后 Host 内存不刷新，只能重启。现 Host 保留 tree-core 的严格成员校验：单会话 `move/remove/rename/archive/unarchive` 与侧栏 UI 命令（`session.assign`、`session.order`、带 `assignSessionId` 的 `group.create`）先预演校验分组、目标与位置，通过后调用 DSH 工作区 `attachSession(sessionId)` 持久化补登记归属，再以最新工作区成员执行树命令；成功后仅在本次发生补登记时返回 `workspaceAttached:true`。跨工作区会话拒绝并返回 `session_in_other_workspace`（`details.ownerId` / 可用 `details.owner.title`）；未知会话、失败预演、无变更 no-op、批量与只读操作不补登记。DSH API 缺失返回 `workspace_attach_unavailable`，补登记后仍不可见返回 `workspace_attach_failed`，均不写树状态。

### Changed
- `lib/index.js`：`runtimeFromScope` 封装工作区 `attachSession` 与错误映射；`ensureSessionAccounted` / `previewSessionIds` 复用于 CLI 与 UI 命令。运行时技能 `session-tree` 的描述、whenToUse 与 `docs/AGENT_GUIDE.md` 补充自动补登记、错误码与边界说明；README、LOCAL_ADAPTATION 同步至 compat.7。
- 版本号 `0.3.0-compat.7`；不改变 `state.json` 的 `version: 1` 格式、存储路径或工作区外数据。

### Tests
- `selftest.mjs` 308 项、`test/test-core.mjs` 172 项、`test/test-host-cli.mjs` 421 项全部通过（新增 workspace mock `get/attachSession` 及孤儿 move/rename/archive/unarchive/remove、UI RPC、跨工作区拒绝、API 缺失、补登记后不可见、预演失败/no-op/批量不补登记等覆盖）。

## 0.3.0-compat.6-diag.1 — 2026-12-29

### Added
- 诊断预发布（临时，非正式版）：会话标题「…」菜单的「复制 Session ID」快捷键（Ctrl/Cmd+Shift+C）未显示快捷键标注、按下无反应。本构建在页面左下角显示诊断条 `copy-diag {...}`（同时写入 `window.__DSH_ST_COPY_DEBUG__`），字段 where/svc/register/runtime/platform/registered/regErr/expected/catalog/active/menus/rows/matched/labels，用于定位服务注入、register 抛错、菜单快照或 DOM 匹配问题。定位后正式修复版会移除诊断条。

## 0.3.0-compat.5 — 2026-12-29

### Changed
- 发布同步（无功能改动）：npm 发布包补全 compat.4 已有的会话生命周期/批量整理代码（lib、bin）、Agent 操作手册 docs/AGENT_GUIDE.md 与 test；指南标注适用版本 @dc165015/dsh-session-groups@0.3.0-compat.5；README 安装命令与 LOCAL_ADAPTATION.md 同步到本版本。
- 安装方式：profile 依赖由 link:D:/股票/股评/session_tree_plugin 改为发布版 0.3.0-compat.5（人类 2026-12-29 规：本地插件一律从发布地址安装）。

### Tests
- selftest.mjs 308 项、test/test-core.mjs 172 项、test/test-host-cli.mjs 292 项全部通过（与 compat.4 相同，无代码改动）。

## 0.3.0-compat.4 — 2026-12-29

### Added

- **会话生命周期 Host/CLI**：`session create [--group G]` 新建真实会话并可入已有组；`session rename` 清理控制字符、120 UTF-8 字节上限、相同标题 no-op；`session archive` 默认拒绝活动工作、`--stop-activity` 才停止并归档；`session unarchive` 取消归档。`session find` 增加 `archived` 字段。
- **组内批量操作**：`group rename-sessions`（`affix` 前后缀 / `sequence` 前缀+补零序号，start/digits 可配，支持 `--preview`；默认跳过已归档，`--include-archived` 纳入）、`group archive-sessions` / `group unarchive-sessions`（默认递归含子分组，`--no-recursive` 仅当前组；先检查活动会话，需停止而未传 `--stop-activity` 时整体拒绝零写入；执行返回 done/failed 部分失败明细）。批量改名逐行校验，任一行标题为空或超长则整批不写。
- **侧栏右键菜单与对话框**：会话菜单新增「重命名会话…」「归档会话/取消归档」（复用 DSH 原生 uiWorkspace 对话框与活动确认）；分组菜单新增「批量重命名会话…」「归档组内会话…」「取消归档组内会话」。批量改名对话框带前后缀/编号序列切换、实时预览与错误列表；批量归档先确认目标数量，活动会话另弹确认。中英文文案同步。
- **Host lifecycle RPC**：`/session-tree` 新增 `method:"lifecycle"` 入口，仅允许生命周期与批量方法；错误返回 `details`（如 `session_active.details.sessions`）供 UI 展示。`makeRpcHandler` 纳入测试导出。

### Tests

- `selftest.mjs` 扩至 308 项（新增工作区/分组菜单新建会话并归组断言，以及会话/分组菜单、单会话改名/归档/取消归档、批量改名对话框 affix/sequence 预览与错误禁用、批量归档活动会话二次确认、批量取消归档及空目标提示），`test/test-core.mjs` 172 项保持通过；`test/test-host-cli.mjs` 扩至 292 项（真实 Host + CLI 子进程 + mock 会话服务），覆盖新建/改名/长度与空标题拒绝、批量 affix/sequence 预览与写入、过长整批拒绝、递归含子组、归档/恢复过滤与重复 no-op、活动会话整体拒绝与 `stopActivity` 转发、RPC lifecycle 成功与错误 details、以及超时/去重回归。

## 0.3.0-compat.3 — 2026-12-28

### Added

- **Agent 管理现有分组**：新增 CLI `bin/session-tree.mjs`（`group list`、`group show`、`session find`、`session move`、`session remove`）与 Host 运行时技能 `session-tree`，说明文件 `docs/AGENT_GUIDE.md`；CLI 经 `$DSH_HOME/storages/dsh-session-tree/inbox|outbox` 原子 JSON 文件与 Host 通信，Host 约 250ms 轮询、串行处理并缓存 `requestId`；CLI 等待 15 秒，超时退出 1 且不自动重试。
- **Host 命令层**：`lib/tree-core.js` 提供唯一状态操作（工作区/分组/会话/折叠/导入/恢复校验与排序）；侧栏与 CLI/技能共用。Host 侧 `load` / `command` 路由、`expectedRevision` CAS、`.bak` 恢复、`storage_corrupt` 零写入。
- 侧栏约 2.5 秒轮询 Host 修订（`visibilitychange` / `focus` 立即检查），外部窗口或 Agent 改动会同步并清空撤销历史；首次把旧 localStorage 分组迁移到 Host 后打标记。

### Changed

- 侧栏所有编辑（分组增删改/排序/折叠/外观/移动、会话归类/排序、导入、清空、撤销重做、管理面板批量操作）改为提交 Host 命令；移除浏览器本地写和整份 `save`（旧 `save` 返回 `use_command`）。Host 不可用时侧栏只读并提示，不再降级为 localStorage 写入。
- Agent 写权限限定为已有分组内：移入已有分组、组内换位、移出到未分组；不支持创建/改名/删除分组、删除会话或跨工作区移动。
- 兼容性范围扩展至 DSH 0.4 系列（在 0.4.0-rc.1 验证，manifest engines 增加 `|| >=0.4.0-0 <0.5.0` 覆盖 0.4 正式版）；内部存储键、存储路径、`version:1` 数据格式保持不变。
- Fixed：运行时技能补 `source: 'runtime'`，修复 0.4 注册表加载报 `loaded skill "session-tree" source must be a string`；技能正文与 `docs/AGENT_GUIDE.md` 明确优先用 PATH 的 `node`，并给出禁用 PATH node 时 `ELECTRON_RUN_AS_NODE=1` 的 Electron 回退；Host `sessionController.list` 超时由 4s 放宽到 8s，避免偶发空标题。

### Tests

- `selftest.mjs` 239 项（含 Mock Host 的 UI 命令、撤销重做、外部更新、离线只读、清理），`test/test-core.mjs` 172 项，`test/test-host-cli.mjs` 163 项（含 2 项技能正文回归断言），全部通过。
- 实机加载验证（DSH Desktop 0.4.0-rc.1）：`tools.skill({name:'session-tree'})` 成功返回正文；`node "<CLI>" group list` 返回工作区 `team` rev189 的 9 个分组；PATH 无 `node` 的替代路径 `ELECTRON_RUN_AS_NODE=1` + DSH Electron 可执行文件实测返回同一 JSON。

## 0.3.0-compat.2 — 2026-12-27

### Added

- **会话标题菜单「复制 Session ID」快捷键**：通过 DSH `shortcuts` 服务注册命令 `session-tree.copySessionId`，在 Windows/macOS 的桌面端与 Web 默认绑定 `Ctrl+Shift+C`（macOS `⌘⇧C`），Linux 不设默认绑定。打开会话标题右侧 `···` 菜单时，`复制 Session ID` 一行右侧显示 DSH 快捷键目录中的实际键帽（`aria-hidden`，不干扰按钮文本与点击），`button[aria-keyshortcuts]` 同步可访问名称；改键、冲突、解绑或目录尚未就绪时提示自动刷新。
- 快捷键判定：标题菜单打开时优先复制该标题对应会话（无论当前主视图是哪个会话），复制前关闭菜单；否则仅在 `page` 区域且无模态框时复制当前主视图会话；输入框、终端、普通对话框或无主视图会话时交还 DSH（`pass`）。
- 复制结果：优先 `contextMenus.notify` 显示成功/失败通知，服务不可用或抛错时退回插件 toast；剪贴板写入失败时使用临时只读 textarea + `execCommand("copy")` 回退并恢复原焦点。
- `selftest.mjs`：基于 Node VM 与最小 DOM mock 的 170 项自测，覆盖快捷键注册/默认键/可访问性、标题菜单优先、主视图回退、区域与模态门控、剪贴板成功/回退/失败、菜单项匹配与幂等装饰、改键/冲突/解绑、英文 locale、cleanup 与注册失败不影响侧栏树等。

### Changed

- `package.json` 版本升至 `0.3.0-compat.2`，`exports`、发布配置与内部存储键不变；`README.md`、`LOCAL_ADAPTATION.md` 同步快捷键说明与自测记录。

## 0.3.0 — 2026-11-28

### Added

- **R1 撤销 / 重做**：内存历史栈（上限 50，不落盘、不跨窗口），`Ctrl+Z` / `Ctrl+Shift+Z` / `Ctrl+Y`；「新建分组 + 改名」合并为一步，删除分组可完整复原子分组、会话归属、组内顺序与折叠状态；撤销/重做有 toast。导入（替换/合并）、`reset()`、清空分组、批量操作同样记录为可撤销的一步；只有跨窗口同步到达时清空历史。
- **R3 未分组一等公民**：未分组会话可以排序（`sessionOrder` 新增未归类会话序号，加载时保留）；虚拟「未分组」行支持右键新建会话 / 折叠 / 恢复默认顺序；未分组会话为 0 时不再渲染「未分组 0」；拖动会话到工作区空白处临时显示「未分组」投放目标；「在此分组新建会话」在未分组上创建后保持未分组。
- **R2 组内会话拖拽排序**：会话行注册插件私有 MIME 的 `dragstart`，同组行悬停显示插入指示线，drop 后整组 `sessionOrder` 重排为 `0..n-1`；跨组/跨工作区仍走归类语义，平铺视图官方拖拽不受影响。
- **R5 导入合并与预览**：导入对话框支持「替换 / 合并」两种模式，合并按 `workspaceId+groupId` 幂等、同名新分组自动去重，并预览「新增 N 组 / 更新 M 组 / 归类变更 K 条」；空文件在替换模式下仍可确认清空。
- **R7 自动展开策略**：每工作区 `autoExpand`（`always` 缺省 / `never` / `groupedOnly`），工作区右键「自动展开会话」子菜单切换；`never` 时只提示一次被隐藏的分组会话。
- **R8 树键盘导航与语义**：分组行 ↑/↓/←/→/Home/End + roving tabindex，Shift+F10 / 菜单键打开右键菜单；补 `aria-level` / `aria-posinset` / `aria-setsize`。
- **R11 无障碍**：对话框焦点陷阱（Tab 循环）、`aria-labelledby`、关闭后焦点归还触发元素；toast 改为 `role="status"` / `aria-live="polite"` 的容器，多条排队而不是互相替换。
- **R4 分组管理面板**：工作区右键「管理分组…」，树状总览、名称过滤、批量展开/折叠/移动/删除（一次确认并列出数量）、按名称排序，Esc 关闭，改动可撤销。
- **R6 分组颜色 / 图标**：`color`（8 色）与 `icon`（6 个）可选字段，右键「外观」子菜单切换，导出/导入往返保留，未知值加载时回默认。
- **R10 触摸设备入口**：`@media (hover: none)` 下操作按钮常显，长按分组标题 500ms 打开迷你菜单，长按后的点击被抑制。
- **R13 移动会话菜单**：分组 ≤12 保持扁平并把当前分组置顶勾选；>12 按首字符分桶为两级级联；缩进由全角空格改为两个空格。
- **R14 空分组与首次引导**：空分组图标变淡、名称弱化，并在 title 中使用 `emptyGroup` 文案；工作区没有分组时鼠标悬停出现「＋新建分组」入口；README 增加「三步上手」。
- **R9 深色主题**：全部颜色改用 DSH `--dsw-*` token（替换不存在的 `--dsw-alias-bg-elevated`，对话框改用 `bg-layer-2`、toast 改用 hovercard 调色板、遮罩改用 `bg-mask-1`），并补 `body[data-ds-dark-theme]` 兜底块；新增 `test-theme.mjs` 主题契约与对比度测试。

### Changed

- 撤销/重做、导入、合并、批量操作都通过统一的 `withHistory` 记录为“一次用户操作”。
- 导入与重置改为**可撤销**：替换/合并/`reset()` 各记录为一步，`Ctrl+Z` 可恢复导入前的分组；跨窗口同步到达时仍清空历史。
- 自动回收插件自己创建但从未使用的空工作区条目（“新建分组→取消”不再留下空条目），加载旧数据时同样清理；只有自动展开偏好或未分组折叠状态的工作区会被保留。
- 移动会话 / 会话排序 / 分组排序 / 恢复默认顺序 / 删除分组各用独立、含目标名称的 toast 文案（R12）。
- 分组行 `aria-level` 反映深度；`data-dsh-st-empty` 等状态通过 class / dataset 暴露，便于样式与排查。

### Tests

- 客户端回归 **332 项**、宿主 **40 项**、主题契约 **17 项** 全部通过；新增 R1（撤销/重做/键盘）、R3（未分组排序与投放）、R2（拖拽重排）、R9（主题 token 与对比度）、R5（合并/预览）、R7（策略）、R8（键盘与 aria）、R11（焦点陷阱/toast 队列）、R6、R10、R13、R14、R4 专项用例，导入/重置可撤销与空工作区回收用例，以及生产 `state.json` 副本（revision 394）的加载 → 排序 → 撤销/重做 → 导出往返回归。
- 新增 `D:\DSH-review\test-theme.mjs`：真实主题 token 命中、浅深取值不同、主题恒定语、7 组对比度、深色块覆盖与「通用按钮规则不得覆盖语义按钮」检查。
- 视觉验证（无头 Chromium + 真实 DSH 主题 CSS 渲染真实插件代码）：侧栏浅/深、删除确认框、导入合并预览、管理面板、toast 队列截图见 `D:\DSH-review\visual\shot-*.png`。
### Compatibility

- `state.json` 仍为 `version: 1`；新增字段 `workspaces[*].autoExpand`、`groups[*].color` / `icon` 以及 `sessionOrder` 中的未归类会话序号全部可选，旧文件加载不报错，旧版本插件忽略未知字段。

## 0.2.3 — 2026-11-28

### Fixed

- **B1 组内排序产生重复序号**：组内成员排序改为基于 `assignments` 的全量数据（原生工作区顺序兜底），不再只重排 DOM 中渲染出的行；`sanitizeState` 加载时自动检测同组重复 `sessionOrder`，按原序号排序后重编号 `0..n-1`，历史脏数据自愈且不改变归类关系。
- **B3 双窗口同 revision 竞态**：宿主 `save` 支持可选 `expectedRevision` 并做比较并交换，落后于磁盘修订时返回 `session-tree/stale-revision`（含 `serverRevision`）；旧客户端不传该字段时行为不变。客户端收到 stale 后重新 `load`：磁盘较新则采纳并提示，本地较新则用磁盘修订重试一次保存。
- **B2 apply 重入丢调度**：应用布局期间收到 DOM 变更会置位 `applyQueued`，在 `finally` 中再调度一轮；观察器在应用期间也不再丢弃变更。
- **B5 自动展开无上限**：每个工作区增加 10 次尝试上限，超限后放弃并 `console.warn`；兜底 overflow 扫描在找不到 section 时向上查找工作区行，仅对确有分组的工作区点击。
- **B4 宿主水合只尝试一次**：`load` 失败按 1s / 4s / 16s 退避重试三次，成功沿用原有“本地较新则推送”合并逻辑；仍失败才提示宿主持久化不可用。
- **B6 保存失败提示只弹一次**：保存成功后重置 `hostSaveWarned`，再次失败会重新提示。
- **B7 宿主读文件先整读后查大小**：`readDocument` 先 `stat` 检查大小，超过 4MB 直接拒绝，不把超大文件读入内存。
- **B8 路由重复注册被静默吞掉**：宿主将 `duplicate route` 识别为“已挂载”并复用，其他注册失败升级为 error 日志；客户端在宿主不可用且重试耗尽后给出提示。
- **B10 双击分组先折叠两次**：单击折叠延迟 200ms 并检查 `event.detail`，双击取消待执行的折叠，只进入重命名。
- **B11 `contextMenus` 缺失时右键降级为改名**：改为提示“右键菜单不可用”，不再误触发重命名。
- **B12 空导入被拒、无 GUI 清空路径**：合法但为空的分组文件经确认后清空全部分组；工作区右键菜单新增“清空分组”（带确认），只清空该工作区。
- **B13 重命名体验缺口**：blur 改为取消（仅 Enter 提交）；同级重名自动去重（排除自身）；空名提示 `nameRequired` 且不改名；改名 / 会话排序 / 分组排序 / 移动会话统一轻量 toast。
- **B15 拖拽失败全静默**：跨工作区分组/会话拖拽、非法 payload 均给出对应 toast。
- **B16 README 树形图与实现不一致**：README 示意图改为实际渲染顺序（子分组先于本组会话），并补充说明。
- **B9 MutationObserver 范围过宽**：观察范围收缩到侧边栏树容器（`role="tree"` 父级），过滤纯文本节点与插件自身容器的突变；侧边栏就绪后自动重新挂载。

### Tests

- 客户端回归 117 项、宿主回归 40 项全部通过；新增 B1 生产 `state.json` 副本自愈回归（revision 递增、归类关系不变），以及 B2/B3/B4/B5/B6/B7/B8/B9/B10/B11/B12/B13/B15 的专项用例。

## 0.2.2 — 2026-11-15

### Fixed

- 修复重启 DSH 后分组会话全部落在原生“展开其余”中、分组计数为 0 的问题：自动展开只在原生 `aria-expanded="false"` 时点击，全部显示后立即停止，不再把原生切换按钮反复展开/折叠。
- 冷启动时等待原生 overflow 行和宿主状态加载完成后再展开，并支持部分展开后的重试。

## 0.2.1 — 2026-11-12

### Added

- 工作区右键 **新建会话**：在当前工作区创建并打开新会话。
- 分组右键 **在此分组新建会话**：新会话创建后直接归入该分组，并自动展开分组和上级。

### Fixed

- 桌面端分组数据未落盘：宿主侧改为通过 `webServer` 注册已认证的 `/session-tree` 路由（`load` / `save`），使用 Connection 的 `requestRejection` 校验浏览器凭证；保留结构校验、原子写入和 `.bak` 备份。
- 宿主路由失败时客户端继续使用 `localStorage` 缓存，不阻塞侧边栏。

## 0.2.0 — 2026-11-11

- 首个公开版本：工作区内的可嵌套会话分组树、分组/会话排序、移动、导入导出和本地落盘。
