# 巡查条底座（dsh-strip-hub）Agent 使用指南

适用版本：**2.3.0**（2026-12-30）。插件 id `strip-hub`，npm 包名 `dsh-strip-hub`。本文正文由插件内置（`docs/AGENT-GUIDE.md`）。

## 1. 它做什么

在 **Windows 上是一个独立的原生桌面巡查小窗**：由 Host 启动 PowerShell 5.1/WPF 助手（`native/patrol-window.ps1` + `native/PatrolWindow.cs`），窗口不归属 DSH 主窗，DSH 最小化后仍可显示、收起、关闭、拖动和调大小；顶栏从左到右是 📌 置顶按钮、标题「巡查」、拖动空白区、`—` 收起、`×` 关闭。窗内每条巡查条以卡片样式呈现。**非 Windows、或原生助手不可用/启动失败时**，回退到会话页面内的全局悬浮小窗（`shell.overlay` 槽位）；`GET /api/strip-hub` 的 `nativeWindow.active=true` 时页面回退窗自动隐藏。外观由底座管理，插入方不能带 HTML/CSS，只给「文档内容」。底座统一负责轮询、错误态与渲染；窗口隐藏/关闭时停止轮询巡查数据。

三条内置巡查条（宏观环境、中观板块、个股巡查）已并入底座 **2.3.0**，由 hub 的 `config.builtins` 控制，**不要再安装** 独立的 `dsh-vis-env-strip`、`dsh-ind-patrol-strip`、`dsh-rev-patrol-strip`，否则会重复显示。

三个入口：

| 方式 | 谁用 | 入口 |
|---|---|---|
| A. 内置巡查条 | 底座配置 | profile `cordis.patch.yml` 中 `id: strip-hub` 的 `config.builtins` |
| B. Host 工具 | 任意 Agent，临时/静态一条 | 工具 `strip_hub`（action=set/remove/list） |
| C. 插件接口 | 有自己数据源的外部插件 | client 里 `ctx.stripHub.register(def)` |

同 id 时插件/内置条优先，`strip_hub` 工具写入的同名条被忽略。

## 2. 配置三条内置巡查条

`config.builtins` 是对象，键为内置条 id：

| 内置 id | 数据路由 | 默认顺序 | 默认标题 | 可配数据路径（默认值） |
|---|---|---|---|---|
| `vis-env-strip` | `/api/strip-hub/data/vis-env-strip` | 5 | 环境巡查 | `envPath`（`D:\股票\学习\盘中环境.json`）、`cmpPath`（`D:/股票/学习/vis/环境分快照/对比_最新.json`） |
| `ind-patrol-strip` | `/api/strip-hub/data/ind-patrol-strip` | 20 | 中观巡检条 | `dataDir`（`D:\股票\学习\ind\数据`） |
| `rev-patrol-strip` | `/api/strip-hub/data/rev-patrol-strip` | 40 | 个股巡查 | `patrolRoot`（`D:\股票\股评\盘中巡查`） |

每条的配置字段：

| 字段 | 说明 |
|---|---|
| `enabled` | 布尔，默认 `true`；设为 `false` 不启用该条且不注册其数据路由 |
| `order` | 0–1000，小者靠上；非法/缺省回退默认顺序 |
| `title` | 覆盖行名，trim 后最多 40 字符；为空用内置标题 |
| 路径字段 | 上一张表所列，非空字符串覆盖默认路径，留空用默认路径 |

profile 的 `cordis.patch.yml` 示例：

```yaml
- id: strip-hub
  name: dsh-strip-hub
  config:
    builtins:
      vis-env-strip:
        enabled: true
        order: 5
        title: 环境巡查
        envPath: D:/股票/学习/盘中环境.json
        cmpPath: D:/股票/学习/vis/环境分快照/对比_最新.json
      ind-patrol-strip:
        enabled: true
        order: 20
        title: 中观巡检条
        dataDir: D:/股票/学习/ind/数据
      rev-patrol-strip:
        enabled: true
        order: 40
        title: 个股巡查
        patrolRoot: D:/股票/股评/盘中巡查
```

- 三条内置巡查条默认全部启用；不写 `config.builtins` 时使用默认顺序/标题/路径。个股巡查标题与默认状态不再带 `Rev` 前缀；旧配置写成 `Rev 个股巡查` 时 Host 也会自动去掉开头的 `Rev`。
- 可选顶层配置 `nativeWindow: false` 关闭 Windows 原生窗（调试/测试用，走页面回退）；默认启用。可用 `preferencesFile` 覆盖偏好文件位置（默认 `%USERPROFILE%\.dsh\strip-hub\preferences.json`）。
- 修改 profile 配置前先备份；改动后需要重载/重启 DSH 才会生效，重启 DSH 必须先经人类批准。
- 验证配置：GET `/api/strip-hub` 返回的 `builtins` 数组应只包含启用的条目（字段 `id, stripId, order, title, pollMs, url`）；各条数据路由应在 15 秒轮询内返回 `ok:true`（或按设计返回空/离线状态）。
- 数据说明：vis 读盘中环境 JSON 与对比快照；ind 读 `ind/数据` 下的巡检 JSONL/JSON，可能更新其 `TRACK`/`PREV` 缓存文件（与原独立插件一致）；rev 读 `盘中巡查/<日期>/` 产物。三者不联网。
- 内置条在浏览器 provider 中的 id：`vis-env-strip`、`ind-patrol-strip`、`rev-patrol`（Rev 的供方 id 沿用 `rev-patrol`，外部 provider 不要占用）。

## 2.1 原生巡查窗、页面回退与显示设置

- **Windows 原生巡查窗（2.3.0）**：Host 用系统自带 Windows PowerShell 5.1 启动 WPF 助手（`Add-Type` 编译 `native/PatrolWindow.cs`，无需另装依赖）。窗口是独立顶层窗口，不归属 DSH 主窗，不随 DSH 最小化而消失；展开时在任务栏显示。顶栏从左到右：📌 置顶按钮（默认置顶，点击切换并持久化）→ 标题「巡查」→ 拖动空白区 → `—` 收起 → `×` 关闭。按住顶栏拖动；拖四边/四角改大小（最小 320×140，限制在当前显示器工作区，兼容多显示器与 DPI）；窗内巡查条为卡片，可折行、可滚动，随系统浅/深色主题变化。
- **收起与关闭**：`—` 收起保存展开时位置/大小，缩成当前显示器顶部居中的「巡查 ▾」标签（不占任务栏），点击恢复。`×` 关闭发送 closed 事件，Host 将 `floatingWindow=false` 并退出助手；再从设置打开开关即可重新弹出。助手在 stdin 关闭/父进程退出时自行退出；插件重载/新启动会先停掉旧助手，避免重复窗口。
- **原生数据流**：Host `lib/feed.js` 每 15 秒轮询 `config.builtins` 启用的内置条，合并 `strips.json` 的工具条，转为卡片文档后经标准输入/输出 JSON 行协议推给助手（`lib/native-window.js`）。`floatingWindow=false`/窗口关闭期间停止轮询。
- **页面回退小窗**：非 Windows、`config.nativeWindow:false`、或原生助手不可用时，client 使用页面内 `shell.overlay` 悬浮窗（页面右上方，可拖动、四边/四角调大小最小 320×140、`—` 收起为页面顶部标签、`×` 关闭；位置/尺寸/收起保存在浏览器 localStorage 的 `dsh-strip-hub.float-position.v1` / `float-size.v1` / `float-collapsed.v1`）。`nativeWindow.active=true` 时页面回退窗隐藏；设置开关已开但原生未激活且有错误时，设置行显示错误提示。
- **显示设置**：**设置 → 通用 → 会话偏好 → 显示巡查条小窗**（slot `settings.general.group.display.item`）。开关与窗口 `×` 共用 Host 偏好 `%USERPROFILE%\.dsh\strip-hub\preferences.json`：v2 默认 `{version:2, floatingWindow:true, pinned:true, collapsed:false, bounds:null}`，旧 v1 自动迁移并保留 floatingWindow。开 true 启动/显示原生窗并恢复轮询，false 关闭并停止轮询；两个入口实时同步。
- **偏好接口**：`GET /api/strip-hub` 返回 `preferences` 与 `nativeWindow: {available, active, pinned?, collapsed?, error?}`；`POST /api/strip-hub/preferences` 提交 `{"floatingWindow": true|false}`（其他字段忽略），返回 `{ok, preferences, nativeWindow}`，非法类型返回 400。
- 偏好读写失败时设置行显示失败提示，不会假装已切换；偏好文件与 `strip_hub` 工具的 `strips.json` 分开存放。

## 3. 文档格式 StripDoc

一行 strip 的内容都写在一个 doc 对象里：

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| `state` | object | **必填** | `{ text ≤60（必填）, tip? ≤200, warn?: boolean }`——行首状态芯片（16px/600）；`warn:true` 把状态与 flags 标成警示色；`tip` 悬浮文字 |
| `items` | array | ≤24 项 | 要点列表：chip / lead / group |
| `time` | string | ≤40 | 行尾时间标签（如「最近 14:32」） |
| `flags` | string | ≤120 | 行尾弱化后缀（如「·非当日 ·停更 30 秒」；`state.warn` 时变警示色） |
| `title` | string | ≤40 | 该条名字（失败时显示「{title} 暂不可用」，缺省取 strip id） |

`items` 的三种 kind：

| kind | 字段 | 说明 |
|---|---|---|
| `chip`（缺省） | `text ≤160`（必填），`tone?`, `tier?`, `tip?` | 方框芯片 |
| `lead` | `text ≤160`（必填），`tone?`, `tier?`, `tip?` | 纯文本要点，过长省略号（max-width 280px） |
| `group` | `label ≤40`（必填），`items ≤6`，`tier?` | 标签 + 若干子项（子项只能 chip/lead，不能再套 group） |

公共修饰：`tone` = `plus`（红：涨/强）/ `minus`（绿：跌/弱）/ `warn`（警示）；`tier` = 1 常显 / 2 在 ≤1280px 隐藏 / 3 在 ≤1700px 隐藏。

未知字段会被丢弃；超长或非法字段会被拒绝并报出字段名（Host 端校验）。

## 4. 方式 B：`strip_hub` 工具（任何 Agent 可调）

参数：

| 参数 | 说明 |
|---|---|
| `action` | `set` / `remove` / `list`（必填） |
| `id` | strip 标识；`^[a-z0-9][a-z0-9-]{0,31}$`；set/remove 必填。不要用三条内置巡查条的 id |
| `order` | 行序（0–1000，默认 100，小者靠上）；set 省略时沿用旧值 |
| `doc` | 见第 3 节；set 时必填 |

示例：

```json
{"action":"set","id":"my-patrol","order":80,"doc":{
  "state":{"text":"巡检 运行中"},
  "items":[
    {"kind":"lead","text":"最新一拍 银行 +2.3%","tone":"plus","tier":1},
    {"text":"宽 12.3%","tier":2},
    {"kind":"group","label":"最快","items":[{"text":"银行","tone":"plus"}]}
  ],
  "time":"最近 14:32","flags":"·停更 30 秒"
}}
```

- 删除：`{"action":"remove","id":"my-patrol"}`。
- 查看：`{"action":"list"}`（返回 `{ok,strips:[{id,title,order,doc,updatedAt}]}`）。
- 数据落在本机状态文件 `%USERPROFILE%\.dsh\strip-hub\strips.json`（Host 端读，浏览器每 15 秒 GET `/api/strip-hub`）。
- 同 id 再次 set 就是覆盖；不再需要时自己 remove，避免悬浮窗里堆旧条。

## 5. 方式 C：扩展接口 `ctx.stripHub.register`

底座在浏览器端 `ctx.provide('stripHub', service)`，服务为 `{ register(def) → unregister, list() }`。外部 provider 插件在自己 client bundle 里注册，**轮询与渲染由底座统一做**，provider 只提供 `load` 和 `transform`：

```js
const def = {
  id: 'my-strip',           // 必填，规则同 strip_hub id
  order: 30,                // 行序，默认 100
  title: '我的巡查条',       // 失败行显示「我的巡查条 暂不可用」，默认取 id
  pollMs: 15000,            // 可选（≥1000），默认 15000
  load: async ({ signal }) => {
    const res = await fetch('/api/my-strip', { cache: 'no-store', credentials: 'same-origin', signal })
    if (!res.ok) throw new Error('HTTP ' + res.status)
    const data = await res.json()
    if (!data || data.ok === false) throw new Error((data && data.error) || 'invalid payload')
    return data
  },
  transform: (data) => ({
    state: { text: '巡检 运行中', tip: '最近扫描 14:32' },
    items: [{ kind: 'lead', text: '最新一拍 银行 +2.3%', tone: 'plus' }],
    time: '最近 14:32',
  }),
}
ctx.effect(() => ctx.stripHub.register(def), 'my-strip: strip')
```

接线要求：

1. client 的 `return { inject: [...] }` 里加 `'stripHub'`（与 `locale`、`slots` 并列；不需要再 inject `slots` 除非还有别的槽位）。
2. 该插件 `package.json` 的 `dsh.client.inject` 数组加 `"dsh-strip-hub"`（保证底座 client bundle 先装载）。
3. 删掉自己原来的页面顶部槽位注册和自己的 `<style>` CSS（外观全部归底座；否则会和底座重复出两条）。注册 provider 后，巡查条会出现在全局悬浮小窗内。
4. `transform` 里仍用自己的 locale 字典组织文案；`load` 每次返回原始数据，不要把 fetch 间隔写在 `load` 里（底座负责轮询、页面可见时立即刷新、重入时 abort 上一轮）。
5. **Windows 原生窗只显示 Host 端的 `config.builtins` 内置条和 `strip_hub` 工具条**；浏览器端 `ctx.stripHub.register` 的 provider 只在页面回退窗显示，`nativeWindow.active=true` 时不会出现在原生窗中。

底座行为：`load`/`transform` 抛错或返回非法 doc → 该行显示「{title} 暂不可用」（警示色，悬浮为错误文本），并保留上次成功的数据；从未成功则只有失败状态芯片。注册成功到首轮结果前显示状态 `…`。

## 6. 外观约定（由底座统一管理，不可自定义）

- Windows 原生窗（2.3.0）：独立无边框窗口，圆角/细边框/浅阴影卡片，跟随系统浅/深色主题；标题栏含 📌 置顶、标题「巡查」、拖动区、`—`、`×`；每条巡查条渲染为卡片（标题、状态芯片、要点/分组、时间/标记，悬停提示），条目自动折行，内容超出可滚动；展开时显示在任务栏。
- 页面回退悬浮窗：固定在视口内（`position:fixed; z-index:60`，默认宽 `min(620px,100vw-24px)`），圆角细边框，使用 DSH 主题变量（`--dsw-alias-*`），随浅色/深色主题变化；标题栏可拖动；四边/四角可拖拽调整大小（最小 320×140）。未设显式尺寸时内容区最大高 `min(60vh,420px)`；设定尺寸后内容区占用剩余高度并在内部滚动。
- 行/卡片：窗内每条一行 `.strip-hub__row`（可折行），`font-size:15px/22px`，`tabular-nums`；在悬浮窗内每条渲染为独立卡片：圆角 12px、`1px solid var(--dsw-alias-border-l2)` 边框、`background: var(--dsw-alias-bg-layer-2)` 表面与轻微阴影，卡片间 8px 间距。
- 状态芯片 `.strip-hub__state` 16px/600（`--dsw-alias-label-primary`）；`warn` → 红色。
- `chip` 方框（边框/圆角/背景 `--dsw-alias-border-l2` / `--dsw-alias-bg-layer-2`）；`lead` 纯文本省略号；`group` 有右侧分隔线 + 12px 标签，子项 `tone=plus` 加粗放大。
- `time` 12px 三级色；`flags` 12px caption 色。
- 响应式（页面回退窗）：`tier 2` ≤1280px 隐藏，`tier 3` ≤1700px 隐藏；Windows 原生窗不按窗口宽度隐藏 tier，始终显示全部条目。
- 不允许：HTML、自定义 CSS、图标、链接、多行文本（`state.text` 等中的换行会被当普通字符压缩为单行空白）。

## 7. 常见问题

- **窗口不见了**：检查设置 → 通用 → 会话偏好 →「显示巡查条小窗」是否关闭；原生窗被 `×` 关闭后该开关会变成关闭，打开即可重新弹出；若只是收起，找当前显示器顶部居中的「巡查 ▾」标签点击恢复（页面回退窗则找页面顶部标签）。再确认 profile 里 `strip-hub` 配置没有把该内置条 `enabled:false`，且 profile 没有残留独立巡查插件；GET `/api/strip-hub` 看 `preferences`、`nativeWindow` 与 `builtins`（`nativeWindow.available=false` 表示非 Windows 或 `config.nativeWindow:false`，会走页面回退窗；`error` 给出原生助手失败原因）。
- **某条不显示/重复显示**：卸载独立 `dsh-vis-env-strip` / `dsh-ind-patrol-strip` / `dsh-rev-patrol-strip`，只保留 `dsh-strip-hub@2.3.0`；再核对 `enabled` 与 `builtins` 描述。
- **要更新的数据多久刷新**：原生窗由 Host 每 15 秒推送内置条与 `strip_hub` 工具条；页面回退窗的插件条同样 15 秒一轮，页面重新可见立即刷新（`no-store` GET）；窗口隐藏/关闭期间不轮询。
- **失败行**：`{title} 暂不可用`。看提示里的错误；`load` 抛错 message 原样显示。内置条数据文件缺失或分析器暂不可用时也会显示失败/离线状态。Windows 原生助手启动失败时自动回退页面窗，并在设置行提示错误。
- **清除工具条**：`strip_hub remove`；外部插件条调 `register` 返回的 unregister（或插件卸载）；内置条在 `config.builtins` 设 `enabled:false`。只想暂时隐藏整个窗口用设置开关或 `×`。
- **发布**：底座本身是 npm 包 `dsh-strip-hub`（发布后 DSH 从 npm 安装，不得用本地 link）；改写后发布新版本，发布留档统一在 `D:\股票\股评\dsh_plugins_release\plugins\strip-hub`。
