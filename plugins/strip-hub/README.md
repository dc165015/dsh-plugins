# dsh-strip-hub · 巡查条底座

DSH 插件（插件 id `strip-hub`）：在 Windows 上由 Host 启动一个**独立的原生桌面巡查小窗**（不依赖 DSH 主窗口，DSH 最小化后仍可显示/收起/关闭/拖动/调大小）；在没有原生窗口或启动失败时，回退到会话页面内的全局悬浮小窗。巡查条以卡片样式渲染，插入方只填内容，不带 HTML/CSS。

## 功能（2.3.0）

- **独立原生巡查窗（Windows）**：Host 用内置 Windows PowerShell 5.1（WPF/C#，`Add-Type` 编译 `native/PatrolWindow.cs`，无需额外安装）启动独立顶层窗口，不归属 DSH 主窗口。顶栏从左到右为：📌 置顶按钮 → 标题「巡查」→ 拖动空白区 → `—` 收起 → `×` 关闭。置顶默认开启，点击📌切换并持久化；窗口可按住顶栏拖动；四边/四角可调大小（最小 320×140，限制在当前显示器工作区，支持多显示器与 DPI）；展开时在任务栏显示；卡片随系统浅/深色主题变化，内容超出时在窗内滚轮滚动。
- **收起与关闭**：`—` 收起时保存展开时的位置和大小，缩成当前显示器顶部居中的小标签「巡查 ▾」（不占任务栏），点击标签重新展开。`×` 关闭发送关闭事件，Host 将 `floatingWindow=false` 并退出辅助进程；再从 DSH 设置打开开关即可重新弹出。原生窗由 Host 维护，DSH 刷新/重载不会留下重复窗口（启动新助手前会先停止旧实例）。
- **显示设置**：DSH 设置 → 通用 → 会话偏好 →「显示巡查条小窗」开关，与原生窗 `×` 共用 Host 偏好 `%USERPROFILE%\.dsh\strip-hub\preferences.json`（默认显示）。开关只控制原生窗启停；窗口隐藏期间 Host 停止轮询巡查数据。
- **页面回退小窗**：非 Windows、或原生助手不可用/启动失败时，client 回退到页面内 `shell.overlay` 悬浮窗（可拖动、拖边调大小、收起到页面顶部、`×` 关闭、卡片式条目）；`GET /api/strip-hub` 的 `nativeWindow.active=true` 时页面回退窗自动隐藏。设置行会在「开关已开但原生窗未激活且有错误」时显示回退提示。
- **内置三条巡查条**：宏观环境（`vis-env-strip`，默认 order 5）、中观板块（`ind-patrol-strip`，默认 order 20）、个股巡查（`rev-patrol-strip`，默认 order 40）；由 hub 的 `config.builtins` 配置，不再需要安装独立的 `dsh-vis-env-strip` / `dsh-ind-patrol-strip` / `dsh-rev-patrol-strip`。个股巡查标题与默认状态不带 `Rev` 前缀（旧配置标题以 `Rev` 开头也会被 Host 去掉）。
- **在 hub 配置**：DSH profile 的 `cordis.patch.yml` 中 `id: strip-hub` 条目的 `config.builtins.<id>` 配置 `enabled`、`order`、`title` 和数据路径；默认三条全部启用。
- **Host 工具 `strip_hub`**：任何 Agent 可调（`set` / `remove` / `list`），写入 `%USERPROFILE%\.dsh\strip-hub\strips.json`；原生窗与页面回退窗都能显示这些工具条。
- **扩展接口 `ctx.stripHub.register(def)`**：其它插件的 client bundle 注册 `{id, order, title, pollMs, load, transform}`；这类浏览器端 provider 只在页面回退窗显示，原生窗只聚合 Host 端内置条与 `strip_hub` 工具条。

## 接口

- `GET /api/strip-hub` 返回 `{ok, version, strips, builtins, preferences, nativeWindow}`。`nativeWindow` 形如 `{available, active, pinned?, collapsed?, error?}`；`available=false` 在非 Windows 或未启用原生窗时出现。
- `POST /api/strip-hub/preferences` 接收 `{floatingWindow: boolean}`（其它字段忽略）：true 启动/重新显示原生窗并恢复 Host 轮询，false 关闭原生窗并停止轮询；返回 `{ok, preferences, nativeWindow}`。
- 偏好文件升级为 v2：`{version: 2, floatingWindow: true, pinned: true, collapsed: false, bounds: null|{x,y,width,height}}`；旧的 v1 文件自动迁移（保留 `floatingWindow`，补齐默认值）。窗口拖动、缩放、置顶、收起/展开与关闭都由 Host 防抖/串行写回该文件。
- 原生窗助手通过标准输入/输出 JSON 行与 Host 通信（`lib/native-window.js`）；巡查数据由 Host `lib/feed.js` 每 15 秒轮询内置条并合并 `strips.json` 后推送。
- 内置巡查条数据路由不变：`/api/strip-hub/data/vis-env-strip`、`/api/strip-hub/data/ind-patrol-strip`、`/api/strip-hub/data/rev-patrol-strip`。

Agent 使用指南见 [docs/AGENT-GUIDE.md](docs/AGENT-GUIDE.md)，副本 `D:\股票\股评\巡查条底座_Agent使用指南.md`。

## 配置示例（profile 的 `cordis.patch.yml`）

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

`enabled` 默认 true；`title` 为空时用内置标题（环境巡查 / 中观巡检条 / 个股巡查）；`order` 范围 0–1000，小者靠上；路径留空或未写时用默认路径。可选 `preferencesFile` 覆盖偏好文件位置，`nativeWindow: false` 关闭原生窗（调试/测试用，走页面回退）。

## 文档字段（StripDoc）

`state { text ≤60（必填）, tip?, warn? }`、`items ≤24`（`chip`/`lead`：`text ≤160, tone? plus|minus|warn, tier? 1|2|3, tip?`；`group`：`label ≤40, items ≤6` 不可嵌套）、`time ≤40`、`flags ≤120`、`title ≤40`。超限或非法字段 Host 端拒绝并报字段名；未知字段丢弃。

## 开发

```bash
npm run check     # 语法检查 index/client/lib/feed/native-window 并跑 selftest
npm test          # 11 tests
```

原生助手脚本在 `native/patrol-window.ps1`，C# 窗口/渲染代码在 `native/PatrolWindow.cs`（发布包随 `files` 里的 `native` 一起带上）。

## 安装与发布

本插件为 npm 包 `dsh-strip-hub`，DSH 从发布地址安装（`plugin_manager install_bundle dsh-strip-hub@2.3.0`），不使用本地 link。发布留档在 `D:\股票\股评\dsh_plugins_release\plugins\strip-hub`。

## License

MIT（见 LICENSE）。
