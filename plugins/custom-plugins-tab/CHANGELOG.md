# Changelog

## 1.0.1 - 2026-12-31

- 修复「读取插件清单失败：Invalid plugin bundle response: expected an array」。
- 按 DSH Remote 的真实响应形状解包 `{ok, value}` 结果信封；`ok:false` 时显示宿主返回的 code/message，`ok:true` 但 `value` 非数组时仍报明确类型错误。
- 单测的 fake remote 改为真实信封形状，并新增成功信封、失败信封、非法 value 的覆盖。

## 1.0.0 - 2026-12-31

- 首个版本：在官方 Plugins 页用 `plugins.tab` 扩展点新增「自定义」标签。
- 仅列出已安装且包名以 `@dc165015/` 开头的插件，严格前缀匹配，不依赖 `official` 或标题猜测。
- 提供搜索、手动刷新、插件变更/连接重置后刷新、点击条目打开官方详情。
- 覆盖空态、搜索空态、错误重试、缺失/停用/可更新标记。
