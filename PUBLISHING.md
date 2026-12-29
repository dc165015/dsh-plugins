# 发布清单（GitHub + npm + 插件市场）

目标：把插件发布到 npm 并提交到 awesome-dsh-plugin 列表，使其它机器可以在 dsh-market 中搜索安装。

## 当前状态

- 当前维护的 5 个包均已发布到公开 npm，源码在 GitHub `https://github.com/dc165015/dsh-plugins`：
  - `dsh-session-queue-badge@1.3.0`
  - `dsh-strip-hub@2.1.0`（2026-12-29 全局悬浮巡查窗 + 设置开关 + 去掉 Rev 前缀）
  - `dsh-topic-card@0.1.0`
  - `@dc165015/dsh-group-chat@2.11.0`
  - `@dc165015/dsh-session-groups`（westformula1 `dsh-session-groups@0.3.0` 的兼容 fork，MIT）
- 三个独立巡查条包 `dsh-vis-env-strip`、`dsh-ind-patrol-strip`、`dsh-rev-patrol-strip` 已由 `dsh-strip-hub`（2.0.0 起）取代，不再放在本仓库；历史 npm 版本不再维护，安装只装 `dsh-strip-hub@2.1.0`。
- 发布副本、`package.json`、`LICENSE`、README 与 `release/awesome-dsh-plugin/` 条目 YAML 已就绪，`node scripts/check-release.mjs` 全部通过。

## 发布或更新流程

```bash
cd D:/股票/股评/dsh_plugins_release
node scripts/check-release.mjs
git add -A
git commit -m "release: <变更说明>"
git push origin main
(cd plugins/<目录> && npm publish --access public --tag latest)
```

npm 登录账号为 `dc165015`（需要 2FA 或具备发布权限的 access token，不要把 token 写入仓库）。

发布后确认：

```bash
npm view dsh-strip-hub version
npm view dsh-session-queue-badge version
npm view dsh-topic-card version
npm view @dc165015/dsh-group-chat version
npm view @dc165015/dsh-session-groups version
```

## 提交 awesome-dsh-plugin

每个入口文件在 `release/awesome-dsh-plugin/`。fork `awesome-dsh-plugin/awesome-dsh-plugin`，在 `data/plugins/` 下加入对应 YAML 后提 PR（单 PR 超过 3 条时分两组）。
