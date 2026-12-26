# DSH plugins by dc165015

八个自用的 DeepSeek Harness（DSH）Web / Desktop 插件（其中 `@dc165015/dsh-session-groups` 是 westformula1 的 `dsh-session-groups` 兼容 fork，MIT）：

| 包名 | 作用 |
| --- | --- |
| `dsh-session-queue-badge` | 侧栏排队角标；下一轮把排队消息按优先级批量交给模型；每条消息操作栏「引用整条消息」 |
| `dsh-vis-env-strip` | 宏观环境巡查条：会话顶部 A 股盘中环境快照（读取本地盘中环境数据） |
| `dsh-rev-patrol-strip` | 会话顶部个股盘中巡查状态条（读取本地巡查产物） |
| `dsh-ind-patrol-strip` | 会话顶部中观板块巡查状态条（读取本地板块巡检数据） |
| `dsh-topic-card` | 页内选题卡签批对话框：出题者/事项/来龙去脉/选项（默认推荐）、10 分钟计时，超时请 sec 转告 |
| `@dc165015/dsh-group-chat` | 跨会话群聊：@别名 / #角色 / * 路由、群发言规范、三档优先级与回执、一对一传话、敏感度与限额；Host + Web Client，详见 [plugins/group-chat/README.md](plugins/group-chat/README.md) |
| `dsh-ui-session-groups` | 会话任务组：会话菜单「并入其它会话…」、可折叠任务组视图、组长工具（查看组员/派消息）；纯 UI 分组，不是 subagent |
| `@dc165015/dsh-session-groups` | 左侧会话树（westformula1 的 `dsh-session-groups` @0.3.0 的兼容 fork，MIT）：每个工作区内部可嵌套会话分组、拖拽排序、撤销重做、导入导出；适配 DSH 0.3 系列 |

## 安装

在 DSH 里用 `dshmarket` 插件市场搜索对应包名安装，或命令行：

```bash
dsh plugin --profile <profile> add dsh-session-queue-badge
dsh plugin --profile <profile> add dsh-vis-env-strip
dsh plugin --profile <profile> add dsh-rev-patrol-strip
dsh plugin --profile <profile> add dsh-ind-patrol-strip
dsh plugin --profile <profile> add dsh-topic-card
dsh plugin --profile <profile> add dsh-ui-session-groups
dsh plugin --profile <profile> add @dc165015/dsh-group-chat  # 刚发布 24 小时内写版本号，如 @dc165015/dsh-group-chat@2.6.0
dsh plugin --profile <profile> add @dc165015/dsh-session-groups@0.3.0-compat.1
```

从源码安装也可在 DSH 插件页的 **添加插件** 中选择 `plugins/<name>` 目录。

## 测试版本

在 DeepSeek Harness Desktop / Web `0.3.0-rc.5` 上开发和自测。每个插件都在 `package.json` 中声明 `dsh.bundle`，并带 `cordis.patch.yml`。

## 数据依赖（三个股票条）

`dsh-vis-env-strip`、`dsh-rev-patrol-strip`、`dsh-ind-patrol-strip` 不联网，只读取本机固定路径下的 JSON/JSONL 数据：

- `dsh-vis-env-strip`：`D:\股票\学习\盘中环境.json` 与 `D:/股票/学习/vis/环境分快照/对比_最新.json`
- `dsh-rev-patrol-strip`：`D:\股票\股评\盘中巡查\<日期>\`
- `dsh-ind-patrol-strip`：`D:\股票\学习\ind\数据\`

换机器使用时需保证这些路径存在相同格式的数据文件，或者在 `plugins/<name>/index.js` 顶部修改常量。没有数据时会按插件设计显示为空/离线状态。

`dsh-session-queue-badge`、`dsh-topic-card` 与 `dsh-ui-session-groups` 不依赖本地数据文件。

## 目录

- `plugins/`：八个可独立安装的包，各有 `package.json`、`cordis.patch.yml`、`README.md` 和 `LICENSE`（`group-chat` 与 `session-tree` 的代码在 `lib/`，其余在根目录）。
- `release/awesome-dsh-plugin/`：提交到 [awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin) 列表用的 YAML 条目（每个子包一条）。
- `scripts/check-release.mjs`：发布前静态检查。

## 许可

MIT © dc165015。
