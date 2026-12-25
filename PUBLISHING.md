# 发布清单（GitHub + npm + 插件市场）

目标：把这五个插件发布到 npm 并提交到 awesome-dsh-plugin 列表，使其它机器可以在 dsh-market 中搜索安装。

## 当前状态

- 五个包的发布副本、`package.json` 元数据、`LICENSE`、README、release 条目 YAML 已准备好。
- 当前机器没有 GitHub 登录态（`gh` 未安装、SSH 公钥未注册），npm 登录态也无效（`npm whoami` 返回 401）。因此还未执行 GitHub 建仓/推送、`npm publish` 和列表 PR。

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
```

## 提交 awesome-dsh-plugin

每个入口文件在 `release/awesome-dsh-plugin/`。fork `awesome-dsh-plugin/awesome-dsh-plugin`，在 `data/plugins/` 下加入这 5 个 YAML 后提 PR（单 PR 超过 3 条时拆成两组：3+2）。
