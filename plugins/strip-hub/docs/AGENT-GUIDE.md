# 巡查条底座（dsh-strip-hub）Agent 使用指南

适用版本：**1.0.0**（2026-12-29）。插件 id `strip-hub`，npm 包名 `dsh-strip-hub`。本文正文由插件内置（`docs/AGENT-GUIDE.md`）。

## 1. 它做什么

在**会话内容区顶部**（`conversation.hero.frame` 槽位）统一呈现巡查条，一行一条 strip。外观只有一套（由底座 CSS 管理），插入方不能带 HTML/CSS，只给「文档内容」。

两个入口：

| 方式 | 谁用 | 入口 |
|---|---|---|
| A. Host 工具 | 任意 Agent，临时/静态一条 | 工具 `strip_hub`（action=set/remove/list） |
| B. 插件接口 | 有自己数据源的插件（如 ind / rev / vis 巡查条插件） | client 里 `ctx.stripHub.register(def)` |

不要直接改底座文件；同 id 时 B（插件）优先，A 写入的条被忽略。

## 2. 文档格式 StripDoc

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

## 3. 方式 A：`strip_hub` 工具（任何 Agent 可调）

参数：

| 参数 | 说明 |
|---|---|
| `action` | `set` / `remove` / `list`（必填） |
| `id` | strip 标识；`^[a-z0-9][a-z0-9-]{0,31}$`；set/remove 必填 |
| `order` | 行序（0–1000，默认 100，小者靠上）；set 省略时沿用旧值 |
| `doc` | 见第 2 节；set 时必填 |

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
- 同 id 再次 set 就是覆盖；不再需要时自己 remove，避免顶部堆旧条。

## 4. 方式 B：插件接口 `ctx.stripHub.register`

底座在浏览器端 `ctx.provide('stripHub', service)`，服务为 `{ register(def) → unregister, list() }`。provider 插件在自己 client bundle 里注册，**轮询与渲染由底座统一做**，provider 只提供 `load` 和 `transform`：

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
3. 删掉自己原来的 `conversation.hero.frame` 槽位注册和自己的 `<style>` CSS（外观全部归底座；否则会和底座重复出两条）。
4. `transform` 里仍用自己的 locale 字典组织文案；`load` 每次返回原始数据，不要把 fetch 间隔写在 `load` 里（底座负责轮询、页面可见时立即刷新、重入时 abort 上一轮）。

底座行为：`load`/`transform` 抛错或返回非法 doc → 该行显示「{title} 暂不可用」（警示色，悬浮为错误文本），并保留上次成功的数据；从未成功则只有失败状态芯片。注册成功到首轮结果前显示状态 `…`。

## 5. 外观约定（由底座统一管理，不可自定义）

- 整层：`display:flex; column`，`padding:6px 28px 4px 20px`，每条一行 `.strip-hub__row`（可折行），`font-size:15px/22px`，`tabular-nums`。
- 状态芯片 `.strip-hub__state` 16px/600（`--dsw-alias-label-primary`）；`warn` → 红色。
- `chip` 方框（边框/圆角/背景 `--dsw-alias-border-l2` / `--dsw-alias-bg-layer-2`）；`lead` 纯文本省略号；`group` 有右侧分隔线 + 12px 标签，子项 `tone=plus` 加粗放大。
- `time` 12px 三级色；`flags` 12px caption 色。
- 响应式：`tier 2` ≤1280px 隐藏，`tier 3` ≤1700px 隐藏。
- 不允许：HTML、自定义 CSS、图标、链接、多行文本（`state.text` 等中的换行会被当普通字符压缩为单行空白）。

## 6. 常见问题

- **条不显示**：先 `strip_hub list` 看是否写入；id 要过正则；`state.text` 必须非空；同 id 若已有插件注册，工具写入会被忽略、只显示插件行。
- **要更新的数据多久刷新**：工具条与插件条都是 15 秒一轮，页面重新可见立即刷新（`http-equiv` 的 no-store GET）。
- **失败行**：`{title} 暂不可用`。看悬浮文字里的错误；`load` 抛错 message 原样显示。
- **清除**：工具条 `strip_hub remove`；插件条调 `register` 返回的 unregister（或插件卸载）。
- **发布**：底座本身是 npm 包 `dsh-strip-hub`（发布后 DSH 从 npm 安装，不得用本地 link）；改写 provider 插件后同样发布新版本，发布留档统一在 `D:\股票\股评\dsh_plugins_release\plugins\<包名>`。
