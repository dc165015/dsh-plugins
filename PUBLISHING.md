# 发布清单（GitHub + npm + 插件市场）

目标：把这六个插件发布到 npm 并提交到 awesome-dsh-plugin 列表，使其它机器可以在 dsh-market 中搜索安装。

## 当前状态

- 五个插件的发布副本、`package.json`、`LICENSE`、README、release 条目 YAML 已就绪，并通过 `scripts/check-release.mjs`。
- GitHub 公开仓库已推送：`https://github.com/dc165015/dsh-plugins`（包含 5 个包）。
- npm 登录账号是 `dc165015`，但 `npm publish` 返回 403：账号的发布策略要求 2FA（或启用 bypass 2FA 的 granular access token），所以 npm 包尚未发布。
- 市场 PR 尚未提交；等 npm 包发布并确认 `npm view` 可见后再 submit（或先作为 GitHub-only 条目提交）。
## 前置登录（只需你做一次）

1. 登录 npm：`npm login`（用你自己的账号；不要把自己的 token 发到对话里）。
2. 登录 GitHub：安装 GitHub CLI 后运行 `gh auth login`，或给当前 Git 配置一个可推送凭证；也可以手动在 GitHub 新建 `dc165015/dsh-plugins` 公开仓库。

## 发布步骤（登录后我可代跑）

```bash
cd D:/股票/股评/dsh_plugins_release
node scripts/check-release.mjs
git init -b main
git add -A
git commit -m "feat: publish DSH UI plugins"
git remote add origin https://github.com/dc165015/dsh-plugins.git
git push -u origin main
for d in plugins/*; do (cd "$d" && npm publish --access public); done
```

发布后确认：

```bash
npm view dsh-session-queue-badge dist-tags.latest
npm view dsh-vis-env-strip dist-tags.latest
npm view dsh-rev-patrol-strip dist-tags.latest
npm view dsh-ind-patrol-strip dist-tags.latest
npm view dsh-topic-card dist-tags.latest
npm view dsh-ui-session-groups dist-tags.latest
```

## 提交 awesome-dsh-plugin

每个入口文件在 `release/awesome-dsh-plugin/`。fork `awesome-dsh-plugin/awesome-dsh-plugin`，在 `data/plugins/` 下加入这 6 个 YAML 后提 PR（单 PR 超过 3 条时分两组）。
