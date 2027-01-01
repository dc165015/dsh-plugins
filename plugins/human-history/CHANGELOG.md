## 0.2.5

- 修复致命缺陷：客户端 `apply` 首行调用 `report('apply-start')`，但 `report` 从未定义，导致每次激活都在第一步抛 `ReferenceError`，插件纤程被判失败、侧栏永不出现该行。现补上 `report(phase, detail)`（只写 localStorage，`dsh-app://` 源下的 beacon 打不到宿主）。
- 该缺陷自 0.2.2 起一直存在，之前归因于「行没进客户端清单」的判断作废：行一直都在清单里，只是 apply 立刻抛错。

## 0.2.4

- `package.json` 的 `exports` 增加 `"./package.json"`：客户端模块扫描要按包名解析清单，之前该子路径未导出会解析失败（`ERR_PACKAGE_PATH_NOT_EXPORTED`）。
- 宿主半边在 `apply` 起始处写一行开机标记到 `%TEMP%/hh-host-boot.log`（时间、pid、入口行数、含 `human` 的入口名）。只用于诊断「宿主到底有没有装载本插件」，失败也静默。

## 0.2.3 — 2027-01-02

- 加 localStorage 探针（`hh:boot` / `hh:boot:<phase>`），因为 0.2.2 上线后侧栏仍无该行，而 `dsh-app://app` 源下 `fetch('/api/...')` 打不到宿主路由，宿主日志里看不到任何客户端足迹。探针写入 Electron 配置目录的 LevelDB，可直接从磁盘读，不需要打开 DevTools。
- 探针点：bundle 首行 `sink` → `apply-start` → `apply-done`（记录落到的槽位）/ `panel-register-failed` / `panellist-never-registered`；`entry-present|entry-missing` 沿用。

## 0.2.2 — 2027-01-01

- **入口改用 `sidebar.panellist` 列表行**（`order: 1`，与 插件/群聊/视觉创作 同一槽位家族），落在「新会话」之下、插件菜单之上。上一版挂 `sidebar.session.action` HOC 完全不渲染（重启后侧栏无该行，截图实证）。
- **改为面板形态**：点击后在 `main` 槽打开 `key: 'human-history'` 的面板（`ctx.inject(['layout'])` + `layout.selectPanel('human-history')`，与 `dsh-group-chat` 完全同一手法），对话框抽出 `inline` 变体复用同一份 body（`.hh-panel-inline` 撑满面板、去掉遮罩与圆角）。原来的弹窗保留给 footer 回退路径。
- 注册顺序：`registerPanelEntry()` 失败（`ctx.inject` 不存在/抛错）→ `registerFooterFallback()`；3 秒后仍未注册再回退一次。诊断字串改为 `slot-registered sidebar.panellist` / `panel-register-failed` / `panellist-never-registered`。
- 测试：`test/client-shape.test.mjs` 断言 page 级只 inject `main` + `sidebar.panellist`、`sidebar.session.action` 已消失、inline frame 与 `.hh-rail-icon` 存在；22 项通过，`selftest.mjs` 5/5。

## 0.2.1 — 2027-01-01

- **改名去 scope**：`@dc165015/dsh-human-history` → **`dsh-human-history`**（与 `dsh-topic-card` 同族命名）。旧 scoped 包已 `npm deprecate`，profile 里的旧包须 `remove`。
- **入口上移到侧栏最上方**：改挂 `sidebar.session.action`（HOC，槽位即 `newSessionRow`，新会话按钮所在），组件返回纵向容器 —— 上面是本插件的「人类历史」行，下面原样透传 `children`（新会话按钮）。效果顺序：品牌 → 人类历史 → 新会话 → 插件菜单。
- `sidebar.footer.action` 降级为**注册失败时的回退**（`tryRegister` 先 HOC 后 footer，成功即锁 `registeredIn`），不再双挂。
- 新增 `.hh-top` / `.hh-top-btn` / `.hh-top-rail` 样式；`wide=false`（56px rail）只渲染图标并居中。
- 测试：`test/client-shape.test.mjs` 改为断言「只 inject `sidebar.session.action`」「HOC 注册恰好 1 次」「footer 回退恰好 1 处」「children 透传」；全量 22 项通过，`selftest.mjs` 5/5。

## 0.2.0 — 2027-01-01

- **合并入口**：侧栏只保留一行「人类历史」，对话框内分两个 Tab ——「人话历史」（原能力全部保留：分组、搜索、复制、定位）与「人批历史」（新增，只读取 `dsh-topic-card` 的 `/api/topic-card/history`：条数统计、提出方、matter、背景 3 行截断、状态徽标、选中项与补充说明、附件名与大小；有待答卡片时每 5 秒自动刷新）。
- 与 `dsh-topic-card@0.2.5` 配合：该插件侧栏行默认关闭（`sidebarEntry: false`），其 `topic_card` 工具与接口不变。
- 数据源不可用（未装/未启用）时 Tab2 显示「选题卡插件未启用或不可用」，Tab1 不受影响。
- 新增 `test/client-shape.test.mjs`：文本级冒烟，断言 Tab、卡片面板与 `/api/topic-card/history` 等关键标记未被误删。
- 未改 host：`/api/human-history/*` 五个只读路由与 18 项 host 测试保持不变。

## 0.1.12 — 2027-01-01

- **开机看门狗自证明**：宿主侧新增 `webserver/index-inject` 注入的内联脚本 `WATCHDOG`。它包住 `window.__ModuleLoader__.load` 记录所有被接受的模块 id，挂 `error` / `unhandledrejection`，并在页面 load 后 800ms 用 `sendBeacon` 向 `POST /api/human-history/loaded` 上报 `{registered,hasTarget,bootKeys,bootHasTarget,urls}`。意义：本插件的 client 半若**完全不执行**，常规诊断（靠 client 自己 POST）永远静默；看门狗在 client 之外，能回答“loader 有没有收到我们这行”“`__DSH_BOOT__` 的预载批次里有没有 human-history 的 URL”。
- 宿主侧 `ctx.on('webserver/index-inject', …)` 带 `typeof ctx.on === 'function'` 守卫与 `ctx.off` 清理，测试的假 ctx 不受影响（18/18 仍通过）。
- 无 UI 改动。

## 0.1.11 — 2027-01-01

- `inject` 精简为单依赖 `@deepseek-ai/dsh-client-ui-workspace`（只用到 `slots`）；`apply` 改成先注册、注册抛错时只告警不整体失败，并补 3 秒兜底重试与 `.hh-entry` 存在性自检回写。

## 0.1.10 — 2027-01-01

- 移除 `@deepseek-ai/dsh-client-locale` 依赖：侧栏行文案改为内联中英双语文案，`apply` 不再调 `ctx.locale.register`（此前该服务按 `uiRuntime?` 注入顺序激活，先于 opinion 插件 apply 时 `ctx.get('locale')` 为 undefined，等于整段 apply 静默失败）。

## 0.1.9 — 2027-01-01

- **修 client 不加载**：`dsh.client.inject` 补 `@deepseek-ai/dsh-client-ui-layout`（与 dsh-topic-card 同一组：layout → locale → workspace）。缺 layout 时客户端模块在图里排到 react 分片之后，`require('react')` 直接失败，模块既不执行也不报错（表现为：host 有 `HOST apply-done`、client 一行日志都没有）。
- 仍无 UI 改动；外观点评的修复见 0.1.7。

## 0.1.8 — 2027-01-01

- **加 host 侧落盘标记**：`index.js` 在模块 import 时写一行 `HOST import pid=…`，`apply` 开头写 `HOST apply-start keys=[…]`、结尾写 `HOST apply-done routes=6`，异常时 `HOST apply-throw <stack>`。此前所有诊断都由 client 通过 `POST /api/human-history/diag` 回写，host 没挂载时整条链路静默，无法区分“client 没加载”与“host 没挂载” —— 这一版把这两种情况分开。
- 无功能改动、无 UI 改动。

## 0.1.7 — 2027-01-01

- **侧栏项改成和「人批历史」同一条长条**：直接照抄 topic-card 的 `.tc-hist-entry` 度量（`padding 6px 8px`、`gap 6px`、`border 1px solid transparent`、`border-radius var(--dsw-radius-md,8px)`、`font-size 13px`、`color var(--dsw-alias-label-secondary)`、hover 才 `var(--dsw-alias-bg-layer-2)`），去掉此前的 `opacity:.86`、固定 `18px` 图标盒与任何自带底色 —— 之前那版看起来像“圆形边角的短方块”。
- 图标改 `font-size:14px` 无固定宽度（与 tc 的 🗂 同一度量），所以左侧起点与「人批历史」对齐；💬 作为人话历史的图形。
- **删掉浮动胶囊入口**（`shell.overlay` 那段与 `hh-floating` 样式一并移除）：它只在侧栏行挂载前自检失败时出现，正是那块“圆形短方块”的来源；入口可靠性改由 inject 注册 + 3 秒兜底重试保证。
- 自检选择器简化回 `.hh-entry`，自检点保留 2s/6s/12s/30s 仅用于留痕。

## 0.1.6 — 2027-01-01

- **外观对齐侧栏自身行**：`padding 7px/10px → 6px 8px`、`gap 8px → 6px`、去 `opacity:.86`，颜色改用主题令牌 `var(--dsw-alias-label-secondary)`／hover `var(--dsw-alias-label-primary)` + `var(--dsw-alias-bg-layer-2)`，圆角 `var(--dsw-radius-md,8px)`，图标 18px → 16px 并换成 💬（与人批历史的 📄 同一视觉语言）；窄侧栏（图标模式）走 `.hh-narrow` 居中。之前那一版因为自带圆角/内边距/半透明，看起来像多出来的一个按钮。
- 侧栏 order 20 → 30：与 `人批历史`（order 10）同列时稳定排在它下面。
- 浮动入口改用 `.hh-floating` 类样式（主题底色 + 细边框 + 阴影的胶囊），不再靠内联样式硬编码外观。

## 0.1.5 — 2027-01-01

- **会话标题修好**：`readTitleSnapshots` 的返回不保证与请求顺序一一对应（也可能直接给 `{sessionId,title}`），原实现按位置取值，导致全部会话退化成「（未命名会话）」。现按 `entry.sessionId || entry.id || 请求位置` 归位，并补 `value` 直取与 `listSessions` 自带 `title` 兜底。
- 浮动入口加了**双向对账**：自检点从 2s/6s 扩到 2s/6s/12s/30s，查到侧栏行就收起浮动按钮、查不到才显示；自检选择器改为 `.hh-entry:not(.hh-floating)`，避免把浮动按钮自己当成侧栏行。

## 0.1.4 — 2027-01-01

- 侧栏入口改回 **`slots.inject('sidebar.footer.action')` + 声明时注册**（与 topic-card 同一手法；0.1.3 的“重试直接注册”在插槽已挂载后注册，返回 disposer 但没人渲染，实测 `entry-missing`）。另留 3 秒兜底：inject 从未触发才直接注册一次。
- 新增**浮动入口**兜底：同时注册 `shell.overlay`，若 2 秒 / 6 秒两次自检都查不到 `.hh-entry`，自动在左下角显示「人话历史」圆角按钮（`position:fixed; left:16px; bottom:88px`），点击打开同一对话框 —— 侧栏行没挂上也能用。
- 自检事件带 `after=2000ms|6000ms`；新增 `slot-inject-never-fired`。

## 0.1.3 — 2027-01-01

- **根因**：`sidebar.footer.action` 由侧栏条目的 children 表声明，`register` 在侧栏就绪前会抛 `slot "…" is not declared (a parent entry's children table must declare it)`；0.1.2 的 `slots.inject` 兜底又会在声明之前触发，注册成功但没人渲染（日志实证：`slot-inject-fire` → `slot-registered-inject` 之后侧栏仍无入口，历史 18:40 那次直接注册反而 `entry-present`）。
- 改为**重试式直接注册**：每 250ms 试一次，最多 60 次（15 秒），成功即停；每次留下 `slot-registered-direct attempt=N` 或 `slot-register-direct-failed attempt=N <msg>`，并新增 `slot-register-started` / `slot-register-deferred`。
- 不再使用 `slots.inject` 兜底（它会静默产出不渲染的条目）。

## 0.1.2 — 2027-01-01

- 侧栏入口改为「先直接 `slots.register`、失败再退回 `slots.inject`」，并把每一步写成诊断事件（`slot-registered-direct` / `slot-register-direct-failed` / `slot-inject-fire` / `slot-registered-inject` / `apply-done` / `entry-present|entry-missing`）。
- `report()` 不再吞掉结果：同一份事件另存 `window.__hhDiag`，HTTP 失败写 `window.__hhDiagFailed`（`phase:404` 或 `phase:network`），宿主路由缺失时仍能看出是哪一步。
- 挂载后 1.5 秒自检 `.hh-entry` 是否真的进了 DOM，直接给出「注册成功但没渲染」与「根本没注册」的区分。

# Changelog

## 0.1.1 — 2026-12-31

修复「装上后侧栏看不到入口」。

- 客户端 `inject` 收敛为 `['slots','locale']`：原先把 `sessions`、`uiWorkspace` 当硬依赖，这两个服务不在本插件声明的 client inject 包里，服务未就绪时整个客户端插件不会被激活，槽位注册因此从未执行，界面上没有任何报错。`ctx.sessions` / `ctx.uiWorkspace` 改为点击定位时的惰性读取（缺失时给出明确提示）。
- 新增自诊断：客户端在 `apply` 起止、`apply` 抛错、入口渲染抛错四个节点 POST 到 `/api/human-history/diag`，host 追加写入 `~/.dsh/human-history-diag.log`（256 KB 自动清空）。侧栏槽位吞掉渲染异常，这条日志是唯一能看到真实原因的通道。
- 入口渲染包一层 try/catch：即使渲染失败也保留一个可点的占位按钮，不再整条消失。
- `dsh.client.immediately: true`，与其他 sidebar 插件一致地立即装载。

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
