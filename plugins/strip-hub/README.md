# dsh-strip-hub · 巡查条底座

DSH 插件（插件 id `strip-hub`）：在会话内容区顶部统一呈现「巡查条」，一行一条，外观只有一套；其它 Agent 或插件只填内容，不带 HTML/CSS。

- Host 工具 **`strip_hub`**：任何 Agent 可调（`set` / `remove` / `list`），写入 `%USERPROFILE%\.dsh\strip-hub\strips.json`，浏览器每 15 秒 GET `/api/strip-hub`。
- 插件接口 **`ctx.stripHub.register(def)`**：provider 插件在 client bundle 里注册 `{id, order, title, pollMs, load, transform}`，轮询与渲染由底座统一做。同 id 时插件优先。

Agent 使用指南见 [docs/AGENT-GUIDE.md](docs/AGENT-GUIDE.md)（中文），副本 `D:\股票\股评\巡查条底座_Agent使用指南.md`。

## 文档字段（StripDoc）

`state { text ≤60（必填）, tip?, warn? }`、`items ≤24`（`chip`/`lead`：`text ≤160, tone? plus|minus|warn, tier? 1|2|3, tip?`；`group`：`label ≤40, items ≤6` 不可嵌套）、`time ≤40`、`flags ≤120`、`title ≤40`。超限或非法字段 Host 端拒绝并报字段名；未知字段丢弃。`tier 2` 在 ≤1280px 隐藏，`tier 3` 在 ≤1700px 隐藏。

## 开发

```bash
node --check index.js && node --check client.js && node --check lib/doc.js
node selftest.mjs        # 5 tests
npm test                 # 同 selftest
```

## 安装与发布

本插件为 npm 包 `dsh-strip-hub`，DSH 从发布地址安装（`plugin_manager install_bundle dsh-strip-hub@<version>`），不使用本地 link。发布留档在 `D:\股票\股评\dsh_plugins_release\plugins\strip-hub`。

## License

MIT（见 LICENSE）
