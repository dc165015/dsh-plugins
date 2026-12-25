# 宏观环境巡查条 (dsh-vis-env-strip)

DSH Web 客户端插件：在会话内容区顶部（标签页下方第一行，整宽）常驻显示盘中环境指标（每条一个横条、不换行、15px 字号），
数据来自 `D:\股票\学习\盘中环境.json`（只读），由 Host 插件路由 `GET /api/vis-env` 提供同源自带的精简 JSON。
挂载位置：`conversation.hero.frame`（hoc 层、scope=root，`id: vis-env-strip`、`order: 5`），层内返回 `[环境条, children]`；三条顶条由同级 hoc 层按 order 嵌套：**本环境条** → ind 板块巡查条（order 20）→ rev 个股巡查条（order 30）。不再占 `conversation.header.leading`，也不再声明 `rev.header.strips` 子槽。

## 显示

每条指标一个圆角横条垫底（`bg-layer-2` + `border-l2`），宽度随内容，全部排在同一行（`flex-wrap:nowrap`）；整条 `width:100%`、左 20px 右 28px 留白；间距 4px；字号 15px，状态条 16px 加粗；时间不垫底、12px 小字：

```
环境 冰点  涨停 29  跌停 15  涨比 17%  量比 0.75  额 7414亿  昨停 36  晋级 14%  高 5  MA20 46%  沪 -0.18%  深 -0.69%  创 -1.04%  11:30
```

- 每 15 秒取一次；页面隐藏时不取。
- 生成超过 900 秒标「·过期 N 分 / N 秒」——交易时段内（09:30–11:30、13:00–15:00）用红字，午休/收盘/周末用灰色（正常过期，不是故障）；非当日标「·非当日」并用 `MM-DD HH:MM` 时间。
- 读不到文件且**没有**上一拍缓存时显示「环境 —」，悬停 title 给原因；已有上一拍缓存时保留上一次数值并追加「·离线 上次 HH:MM」，title 首行给错误原因，15 秒后自动重试恢复。
- 位置：标签页之下第一行（`conversation.hero.frame` 的 hoc 层，order 5），标题行/标签页不再为其让位；窄屏逐级隐藏时宽度随之变短。
- 加/减分红绿：与 `盘中环境.json` 的 `auto` 五项打分（-1/0/+1）联动——量比←量价（缩量跌/放量涨 +1）、涨比←赚钱效应、涨停←涨停强度（60日分位）、跌停←亏钱效应、MA20←趋势；该项 score>0 红字（`--dsw-alias-state-error-primary`），score<0 绿字（`--dsw-alias-state-success-primary`），0 为默认色。Host 的 `buildSnapshot` 增加输出 `auto:[{name,score}]`。指数三项（沪/深/创）不参与打分，保持默认色。
- 窄屏逐级隐藏：≤1700px 隐藏沪/深/创；≤1280px 隐藏涨比/昨停/晋级/高/MA20；≤980px 只留状态、涨停、跌停、量比、额、时间。
- 悬停可看 `state_note` 归因与生成时间；每个指标条也各自带 `title` 解释口径（见 `DICT.zh.tip_*` / 英文 `tip_*`）。
- 较昨日同刻箭头（2026-12-23 加）：每个数值指标后跟 `↑`/`↓`——`↑` 红（`--dsw-alias-state-error-primary`）＝高于昨日同刻、`↓` 绿（`--dsw-alias-state-success-primary`）＝低于昨日同刻；相等或缺基准不显示。箭头悬停给「较昨日 HH:MM：昨 x → 今 y」。不参与打分、只看数值高低（红↑绿↓不是好坏）。
- 对比来源：Host 路由同时只读 `D:/股票/学习/vis/环境分快照/对比_最新.json`（`env_score_snap.py` 每拍写），仅当 `cmp.date`、`cmp.generated` 与当前快照一致时才挂到 `snap.cmp = {base_date, base_ts, base_source, values}`；`values` 含 `zt/dt/up_ratio/amount/amount_ratio/prev_zt/cont/height/ma20_ratio/index{sh,sz,cyb}`。基准时刻＝当前交易分钟向下取整到 15 分钟网格（13:45 比昨日 13:45）：今日用 `分钟数据/环境时点_YYYYMMDD.jsonl` 的 15 分钟时点行 + `环境读数_历史.csv` 的 `prev_zt` + `lc1` 指数分钟线；明天起优先用昨日快照同一分钟行（精确同刻）。< 09:45（minute<15）无基准、不出箭头。

## 环境分快照（对比来源）

`C:/Users/PC/Documents/deepseek-harness/default-workspace/dsh-vis/scripts/env_score_snap.py`（vis 侧，不属本插件）：
- 每拍（`盘中环境.json` 的 `generated` 变了，由 `intraday_watch.py` 调 `capture`）落一行到 `D:/股票/学习/vis/环境分快照/环境分快照_YYYYMMDD.jsonl`（按 `generated` 去重）；字段：`ts, generated, date, minute, state, state_base, state_note, zt, dt, up_ratio, amount, amount_ratio, prev_zt, cont, height, ma20_ratio, index{sh,sz,cyb}, auto_score, auto_den, auto[{name,score}]`。
- 保留：只留最新 5 个日文件（`KEEP_DAYS=5`，用户定），更早的日文件由 `prune()` 删除；只删本目录 `环境分快照_*.jsonl`。`分钟数据/环境时点_*.jsonl` 是另一份规格（长期保留、禁止 prune），本模块只读它。
- 对比：基准日＝今天之前最近一个有数据的日；`对比_最新.json` = `{date, generated, minute, base_date, base_minute, base_ts, base_source, values}`。

## 边界

- root 槽位：该 DSH 实例的所有会话顶部都会出现，不只当前会话。
- 不改 `交易面板服务.py` / 不连 8898 / 不写盘 / 不外连。
- schema 依赖 `盘中环境.json` 现有字段：`generated, date, state, state_note, state_base, state_changed, volprice.label, metrics.{zt,dt,up_ratio,amount,prev_zt,cont,height,ma20_ratio,amount_ratio,same_window.r20}, metrics.index.{sh,sz,cyb}.pct, auto[].{name,score}, auto_score, auto_den`（顶层无 `index`）。

## 安装

```bash
dsh plugin --profile <profile> add dsh-vis-env-strip
```

也可以在 DSH 的 **插件 → 添加插件** 中搜索 `dsh-vis-env-strip`，或在 dsh-market 中安装。从源码目录安装时，在插件页的 **添加插件** 中选择本目录即可。

> **运行前提**：插件读取固定的本地路径 `D:\股票\学习\盘中环境.json 与 D:/股票/学习/vis/环境分快照/对比_最新.json`（定义在 `index.js` 顶部常量）。没有这些数据文件时会按界面设计显示为空/离线状态；换机器使用时，请保证路径和数据文件一致，或按需修改常量后重新打包。
