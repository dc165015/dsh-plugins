# 中观巡检条 (dsh-ind-patrol-strip)

DSH Web 客户端插件：在**会话内容区顶部**（标题/标签页之下、消息滚动体之上，常驻不随消息滚动）显示 ind 盘中板块异动巡检的状态。
数据来自 `D:\股票\学习\ind\数据\`（只读：`盘中巡检.jsonl`、`盘中巡检_心跳.json`、`盘中巡检_状态.json`），由 Host 插件路由 `GET /api/ind-patrol` 提供同源自带的精简 JSON。

## 位置（槽位）

- 挂 `conversation.hero.frame`（kind=hoc、scope=root，`id: ind-patrol-strip`、`order: 20`），层内返回 `[ind 条, children]`，即条在会话滚动体（`data-conversation-scroll`）之前、`.body` 纵向流里占一行。
- 三条顶条按 order 嵌套：vis 环境条（rev-env-strip，order 5）→ **本板块巡查条（order 20）** → rev 个股巡查条（rev-patrol-strip，order 30）→ 消息滚动体；都在标签页下方。
- 全实例所有会话可见（含 hero 空白首页）；不占 `conversation.header.leading`。

## 显示

每条指标一个圆角横条垫底（`bg-layer-2` + `border-l2`），15px 字号，状态条 16px 加粗，全部靠主题 token 上色；整条 `flex-wrap:wrap`（必要时多占一行）。

```
板块 运行中  一拍 最强 银行 +0.81% 最弱 港口 +0.12% │ 全天 最强 光刻机 +2.17% 最弱 航运与运河 +0.30%  热 82  宽 90.5%  停 0/42  额比 2.19%  概念 光刻机 +1.16%  环节 航运与运河 +0.58%  异动 32  反 港口 −0.87%  最近 13:30:47
```

- 首格：`板块` + 一个状态词（16px 加粗）：`运行中`（心跳新鲜且 in_window）→ `休市`（非当日，或非交易时段）→ `过期`（今日、心跳新鲜、但最近扫描距今 > 720s）→ `离线`（交易时段内心跳 >90s 不新鲜）→ `—`（无数据）。
- `最近`：`last_eval` 最新扫描时刻；非当日显示 `MM-DD HH:MM`；放在整条最右，12px 小字、不垫底。
- `反 <板块> <涨幅>`：**最近一笔反向异动**（今日 jsonl 里 `layer: "reverse"` 最新一行），跌速最快且 ≤ −0.30%/分（与上行的 +0.30%/分 涨速对称），同一板块 60 分钟冷却；悬停给全名、跌速、宽度、涨停、热度。只看今日最新一笔（更早的在 jsonl 里）；出现时 ind_watch.py 会按 `fresh` 同等规则写进 jsonl 并唤醒 ind 会话主答。
- **四强四弱**（2026-12-25 增）：`一拍最强`（`latest.top`）、`一拍最弱`（`latest.bottom`）、`全天最强`（`day.top`）、`全天最弱`（`day.bottom`）——都在**触发记录集**内按 `heat` 取极值（最弱 ≠ 全市场跌幅最大，悬停口径已写明）；取短名（环节用 `seg_name`）、涨幅两位小数；涨红跌绿（`state-error-primary` / `state-success-primary`）。UI 按 `一拍` / `全天` 分两组（`.ind-patrol-strip__rank`，组间右边框分隔、组头 12px 灰字），强=**大条**（`.ind-patrol-strip__item--strong`，16px 加粗、padding 3px 12px）、弱=**小条**（`.ind-patrol-strip__item--weak`，13px、padding 1px 8px）；悬停各给全名/时间/涨幅/宽度/涨停/额占比/热度/原因的口径（`tip_top` / `tip_low_latest` / `tip_top_day` / `tip_low_day`）。最新一拍只有 1 条触发记录时最强与最弱为同一板块（如实显示）。
- `热`/`宽`/`停`/`额比`：该最强条目的热度（整数）、宽度（上涨家数占比）、`涨停 zt/成员数 n`、成交额占比（两位小数）；`速` 仅在 `speed` 非空时出现。
- `概念`：今日触发记录里 `题材/概念` 热度最高者（`day.theme`）；`环节`：今日 `环节` 热度最高者（`day.segment`，短名）；两者悬停给全名、时间、涨幅、宽度、涨停、额占比、热度、原因。
- `异动`：今日触发涉及的板块数（`today.boards`），悬停给今日触发总次数（`today.n`）。
- 悬停全条 title：状态、最近扫描（及距今分钟）、心跳时刻/pid/in_window、今日触发次数与板块数、数据源；每个指标条也各自带 `title` 解释口径（见 `DICT.zh.tip_*`）/ 英文 `tip_*`。
- 降级标记（12px 小字、不垫底）：`·非当日`、`·停更 N 分/秒`（最近扫描距今 >720s）、`·loop 离线`（心跳不新鲜或心跳日不是今日）、`·离线 上次 HH:MM`（路由请求失败时保留上一拍缓存）。交易窗口内（09:25–11:35、13:00–15:05 工作日）`·停更` / `·loop 离线` 用红字（`state-error-primary`）；盘后/午休/非当日不红。
- 每 15 秒取一次；页面隐藏时不取；重新可见时补一拍。
- 窄屏（按视口宽，与 rev 条同断点）：≤1700px 隐藏 `额比`/`环节`；≤1280px 再隐藏 `热`/`宽`/`概念`/`异动`（只剩状态、最近、四强四弱、停；四强四弱不带 `t2/t3` 类，任何宽度都显示）。
- 数据口径：全部来自巡检 jsonl 原始记录，不改写、不汇总；`heat` 为巡检自带热度，`up` 为宽度，`amt_share` 为成交额占比。

## 边界

- 只读 `D:\股票\学习\ind\数据\` 三个文件，不写盘、不连 8898、不外连。
- 心跳新鲜阈值与巡检脚本 `HB_FRESH = 90` 一致；扫描节拍 420s，停更阈值 720s；jsonl 最多读尾部 4MB / 最近 4000 行。
- 不改 `ind_watch_loop.py` / `交易面板服务.py`；`ind_watch.py` 仅由本线 2026-12-23 增了 `layer: "reverse"` 反向异动块（阈值 `REVERSE_SPEED_MIN = -0.30`、冷却 `REVERSE_COOLDOWN_MIN = 60`，基准 `state["all"]` 为上一拍全板块中位涨幅）；不动 `rev_env_strip/*`、`rev_patrol_strip/*`。

## 安装

```bash
dsh plugin --profile <profile> add dsh-ind-patrol-strip
```

也可以在 DSH 的 **插件 → 添加插件** 中搜索 `dsh-ind-patrol-strip`，或在 dsh-market 中安装。从源码目录安装时，在插件页的 **添加插件** 中选择本目录即可。

> **运行前提**：插件读取固定的本地路径 `D:\股票\学习\ind\数据\`（定义在 `index.js` 顶部常量）。没有这些数据文件时会按界面设计显示为空/离线状态；换机器使用时，请保证路径和数据文件一致，或按需修改常量后重新打包。
