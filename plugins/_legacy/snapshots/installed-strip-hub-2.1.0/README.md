# dsh-strip-hub · 巡查条底座

DSH 插件（插件 id `strip-hub`）：把「巡查条」放进一个在会话页面全局悬浮的小窗口，一行一条；外观由底座统一管理，插入方只填内容，不带 HTML/CSS。

## 功能（2.1.0）

- **全局悬浮小窗**：不占用会话内容区顶部；窗口可拖动（按住标题栏空白处）、可收起到页面顶部小标签、可点击 × 关闭。位置与收起状态保存在当前浏览器本地，窗口打开后自动收进视口内。
- **显示设置**：DSH 设置 → 通用 → 会话偏好 →「显示巡查条小窗」开关；关闭与窗口 × 按钮共用同一份 Host 偏好 `%USERPROFILE%\.dsh\strip-hub\preferences.json`（默认显示）。设置项在 DSH 重启/刷新后仍生效，窗口关闭期间不轮询巡查数据。
- **内置三条巡查条**：宏观环境（`vis-env-strip`，默认 order 5）、中观板块（`ind-patrol-strip`，默认 order 20）、个股巡查（`rev-patrol-strip`，默认 order 40）。不再需要安装独立的 `dsh-vis-env-strip` / `dsh-ind-patrol-strip` / `dsh-rev-patrol-strip`。个股巡查标题与默认状态不再带 `Rev` 前缀（即使旧配置标题写 `Rev 个股巡查`，Host 也会去掉开头的 `Rev`）。
- **在 hub 配置**：通过 DSH profile 的 `cordis.patch.yml` 中 `id: strip-hub` 条目的 `config.builtins.<id>` 配置 `enabled`、`order`、`title` 和数据路径；默认三条全部启用。
- **Host 工具 `strip_hub`**：任何 Agent 可调（`set` / `remove` / `list`），写入 `%USERPROFILE%\.dsh\strip-hub\strips.json`，浏览器每 15 秒 GET `/api/strip-hub`。
- **扩展接口 `ctx.stripHub.register(def)`**：其它插件仍在 client bundle 里注册 `{id, order, title, pollMs, load, transform}`，轮询与渲染由底座统一做。同 id 时插件优先。

内置巡查条由 Host 提供数据路由 `/api/strip-hub/data/<id>`，主接口 `/api/strip-hub` 返回 `{ok, version, strips, builtins, preferences}`；偏好接口 `POST /api/strip-hub/preferences` 接收 `{floatingWindow: boolean}`。client 按 `builtins` 描述同步 provider，配置中禁用后自动移除该条。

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

`enabled` 默认 true；`title` 为空时用内置标题（环境巡查 / 中观巡检条 / 个股巡查）；`order` 范围 0–1000，小者靠上；路径留空或未写时用默认路径。可选 `preferencesFile` 覆盖偏好文件位置（通常不用）。

## 文档字段（StripDoc）

`state { text ≤60（必填）, tip?, warn? }`、`items ≤24`（`chip`/`lead`：`text ≤160, tone? plus|minus|warn, tier? 1|2|3, tip?`；`group`：`label ≤40, items ≤6` 不可嵌套）、`time ≤40`、`flags ≤120`、`title ≤40`。超限或非法字段 Host 端拒绝并报字段名；未知字段丢弃。`tier 2` 在 ≤1280px 隐藏，`tier 3` 在 ≤1700px 隐藏。

## 开发

```bash
npm run check     # 语法检查全部 JS 并跑 selftest
npm test          # 8 tests
```

## 安装与发布

本插件为 npm 包 `dsh-strip-hub`，DSH 从发布地址安装（`plugin_manager install_bundle dsh-strip-hub@2.1.0`），不使用本地 link。发布留档在 `D:\股票\股评\dsh_plugins_release\plugins\strip-hub`。

## License

MIT（见 LICENSE）
