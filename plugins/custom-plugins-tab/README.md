# @dc165015/dsh-custom-plugins-tab

在 DSH 官方 Plugins 页新增一个「自定义」标签，只列出当前 profile 中已安装、包名以 `@dc165015/` 开头的插件。

## 行为

- 通过官方 `plugins.tab` 扩展点注册，标签 id 为 `custom`。
- 数据来自 `ctx.remote.pluginManager.listBundles({})`，不读取或修改 DSH 内部文件。DSH 的 Remote 返回 `{ ok: true, value: BundleInfo[] }` 或 `{ ok: false, error }` 结果信封；插件解包 `value`，失败时显示宿主返回的 code/message。
- 归属判据只有包名前缀 `@dc165015/`，同时要求该 bundle 在本 profile 已安装；不按 `official`、标题、描述或作者猜测。
- 支持按包名、显示标题、描述搜索，支持手动刷新；监听 `plugin-manager/changed` 与 `connection/reset` 自动刷新。
- 点击条目调用官方 `openPackage(name)` 打开插件详情。本插件不安装、不卸载、不启停任何插件。
- 字段缺失、`ok:true` 但 `value` 非数组、或 `ok:false` 错误信封都会显示明确错误与重试按钮；刷新失败不会把旧列表当作最新成功结果。

## 安装

```bash
dsh plugin --profile desktop add @dc165015/dsh-custom-plugins-tab@1.0.1
```

安装后需要重启 DSH 才会加载客户端 bundle；重启须经人类批准。

## 开发与验证

```bash
npm test
npm pack --dry-run
npm publish --access public
```

`lib/core.cjs` 是唯一逻辑源；`node scripts/build-client.mjs` 把它内联进手写的 `client.js`，`npm test` 先运行 `--check`，防止产物与源码不一致。

## 边界

- 不修改 DSH 官方包，不修改其他插件。
- 仅读插件清单，不改 profile 依赖或插件状态。
