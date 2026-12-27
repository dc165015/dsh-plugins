# 发布清单（GitHub + npm + 插件市场）

目标：把插件发布到 npm 并提交到 awesome-dsh-plugin 列表，使其它机器可以在 dsh-market 中搜索安装。

## 当前状态

- 以下 7 个插件均已发布到公开 npm，并推送源码到 GitHub `https://github.com/dc165015/dsh-plugins`：
  - `dsh-session-queue-badge@1.2.0`
  - `dsh-vis-env-strip@0.1.0`
  - `dsh-rev-patrol-strip@0.1.1`
  - `dsh-ind-patrol-strip@0.1.0`
  - `dsh-topic-card@0.1.0`
  - `@dc165015/dsh-group-chat@2.7.0`
  - `@dc165015/dsh-session-groups@0.3.0-compat.2`（westformula1 `dsh-session-groups@0.3.0` 的兼容 fork，MIT）

发布副本、`package.json`、`LICENSE`、README 与 `release/awesome-dsh-plugin/` 条目 YAML 已就绪，`node scripts/check-release.mjs` 全部通过。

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
npm view dsh-session-queue-badge dist-tags.latest
npm view dsh-vis-env-strip dist-tags.latest
npm view dsh-rev-patrol-strip dist-tags.latest
npm view dsh-ind-patrol-strip dist-tags.latest
npm view dsh-topic-card dist-tags.latest
npm view @dc165015/dsh-group-chat dist-tags.latest
npm view @dc165015/dsh-session-groups dist-tags.latest
```

## 提交 awesome-dsh-plugin

每个入口文件在 `release/awesome-dsh-plugin/`。fork `awesome-dsh-plugin/awesome-dsh-plugin`，在 `data/plugins/` 下加入对应 YAML 后提 PR（单 PR 超过 3 条时分两组）。
