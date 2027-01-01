# dsh-human-history · 人类历史

给 DeepSeek Harness 的左侧栏加**一个**「人类历史」入口，点开后是一个带**两个 Tab** 的对话框：

- **人话历史**：按**会话标题**分组列出你本人发过的全部发言，顶部搜索框可全文检索，点「定位」直接跳回原对话的那一行。
- **人批历史**：列出 `dsh-topic-card` 选题卡的提问记录（提出方、matter、背景、状态 `待答/已答/已关闭/超时/已中止`、选中项与补充说明、附件名与大小），只读，待答卡片每 5 秒自动刷新。

> 只读插件：只读会话日志与全文索引，不写入、不修改、不外发任何会话数据。

## 界面

1. **入口**：侧栏导航列表里的一行「人类历史」（槽 `sidebar.panellist`，`order: 1`）——位置在**「新会话」之下、插件菜单之上**；点开后在主区域打开同名的 `main` 面板（不是弹窗），侧栏收起时只显示图标。入口只有这一个：`dsh-topic-card` 自己的侧栏行默认关闭（其配置 `sidebarEntry: true` 可单独恢复旧入口）。
2. **对话框**：全屏遮罩上的居中面板，结构为
   - Tab 栏：`人话历史` / `人批历史` 两个页签（默认「人话历史」），切换不丢各自状态；
   - 标题栏：`人类历史` + 搜索框（仅「人话历史」页显示；输入即搜，320ms 防抖，回车立即搜，✕ 清空）+「关闭」；
   - 列表区：每个会话一块，块头显示会话标题、工作目录名、创建日期、条数；点块头展开该会话的人类发言；
   - 每条发言：时间、`seq`、字数、`复制`、`定位`，正文默认 6 行截断（「展开全文」可放长）；
   - 搜索态：结果按会话分组，命中的词以黄色高亮显示；
   - 底部：只读声明、已载入会话进度、「加载更多会话」。
3. **交互**：`Esc` 关闭、点遮罩关闭、`定位`成功后自动关闭对话框并把原对话滚到该行（该行套蓝色高亮环约 4 秒）。

## 功能

- **分组**：会话按创建时间倒序排列，组头用会话的最新标题（`session/title` 事件里最后一条非空标题）。
- **只显示人类发言**：只保留 `user/message` 且 `data.source.kind === 'user'` 的消息；系统注入、时间上下文、计划模式、技能目录、定时任务、agent 中转、子代理回执等一律排除。
- **懒加载**：会话列表先取 40 个，展开的会话再按每页 100 条、由新到旧读取，可继续「加载更早的发言」。
- **搜索**：走 Host 的会话全文索引（`ctx.sessionSearch`），字段限定为 `prompt`（人类发言）；跨会话检索先按会话聚合，再逐会话展开全部命中条目；索引不可用时自动降级为逐会话直接匹配，并在界面标注。
- **定位**：`seq → 消息 id → 聊天行 key`，先 `openSession` 再 `loadThrough(seq)` 保证历史已展开，然后按 `data-chat-node-key` 精确匹配、按消息 id 后缀兜底、按正文前 40 字再兜底。

## 只读 HTTP 路由

| 路由 | 说明 |
| --- | --- |
| `GET /api/human-history/groups?limit&offset` | 会话分组（标题、目录、创建时间、已知条数）+ 全文索引能力 |
| `GET /api/human-history/messages?session&before&limit&q` | 单会话人类发言分页（`before` 为游标，`q` 为会话内筛选） |
| `GET /api/human-history/search?q&scope&session&limit` | 人类发言全文检索（`scope=all` 跨会话聚合，`scope=session` 单会话） |
| `GET /api/human-history/locate?session&seq` | `seq` 解析为消息 id 与聊天行 key（附 60 字预览用于兜底匹配） |
| `GET /api/human-history/health` | 服务可用性、索引能力、缓存统计 |
| `POST /api/human-history/diag` | 客户端阶段埋点（写入 `~/.dsh/human-history-diag.log`），排查侧栏入口不显示 |

除 `diag` 外所有路由均为 `GET`，返回 `{ ok: true, ... }` 或 `{ ok: false, error: '<code>' }`；错误码含 `session-required`、`read-session-failed`、`session-query-unavailable`、`search-unavailable`、`query-required`、`internal-error`。

### 排障：侧栏看不到入口

看 `~/.dsh/human-history-diag.log`。客户端在 `apply` 起止、`apply` 抛错、入口渲染抛错四个节点各写一行（`apply-start` / `apply-done` / `apply-throw` / `entry-throw`）；侧栏槽位会吞掉渲染异常，这条日志是唯一能看到真实原因的通道。日志超过 256 KB 自动清空。

## 已知限制

- 全文索引只索引 `prompt` 字段的命中；若某条人类消息尚未入索引（极新会话），搜索结果可能暂时缺它——直接展开该会话仍能看到。
- 跨会话搜索按会话聚合展示，单次最多 8 个会话、总计 40 条命中；需要全量请用「本会话」范围或点击会话进入。
- 单个会话的人类发言一次性在 Host 侧解析并缓存（最多 12 个会话、30 分钟）；超大会话首次展开需要解压日志，可能等待 1–3 秒。
- 定位依赖对话视图已渲染该行；若目标行在更早的历史里且 `loadThrough` 未覆盖，会退化为「已打开会话 + 请在内搜索定位」的提示。

## 安装

```bash
# 从发布地址安装（本机约定：一律用发布包，不用本地 link）
dsh plugin --profile desktop add dsh-human-history@0.2.1
```

安装后重启 DeepSeek Harness 生效（重启本身按运行侧规则执行）。卸载：

```bash
dsh plugin --profile desktop remove dsh-human-history
```

## 开发与测试

```bash
node --test test/*.test.mjs   # 18 项：纯函数 + 5 条路由（假 ctx 与 stub 服务）
node selftest.mjs             # 5 项独立自检，不依赖 Host
```

Host 侧关键约定：`apply(ctx, config)` 通过 `ctx.connection.fetch.register` 注册只读路由，服务经 `ctx.get('sessionQuery')` / `ctx.get('sessionSearch')` 惰性探测，缺失时返回明确错误码而不是崩溃。客户端在 `ctx.inject(['layout'])` 里注册两处：`sidebar.panellist` 的列表行（`order: 1`）+ `main` 的面板（`key: 'human-history'`）；`ctx.inject` 不可用或注册抛错时回退 `sidebar.footer.action` 的弹窗入口，对话框用 `ReactDOM.createPortal` 挂到 `document.body`，无需构建步骤。

## 隐私

- 数据不出本机：所有请求都是同源 `fetch('/api/human-history/...')`。
- 不写盘、不建索引、不改会话；缓存只在内存里，插件卸载即清空。
- 复制与定位都是显式点击行为，不会自动打开会话。
