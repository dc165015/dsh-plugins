# 个股巡查条 (dsh-rev-patrol-strip)

DSH Web 客户端插件：在会话内容区顶部（标签页之下、消息滚动体之上）常驻显示 rev 盘中巡检的状态（一行）。
挂载位置：`conversation.hero.frame`（hoc 层、scope=root，`id: rev-patrol-strip`、`order: 30`），排在 vis 环境条（order 5）与 ind 板块巡查条（order 20）之下、消息滚动体之前；不再依赖 rev-env-strip 的子槽。
每条指标一个圆角横条垫底（`bg-layer-2` + `border-l2`），15px 字号，状态条 16px 加粗，全部排一行（`flex-wrap:nowrap`）；整条宽度 100%，左 20px、右 28px 留白，从会话左缘起排。
数据来自 `D:\\股票\\股评\\盘中巡查\\<日期>\\`（只读），由 Host 插件路由 `GET /api/rev-patrol` 提供同源自带的精简 JSON。
上游池源（2026-12-29 起）：09:30–11:30/13:00–15:00 读 tdx 实时四池 `D:\\股票\\学习\\tdx_sync\\pools\\pools_latest.json`（`pool_source=tdx_pools`）；09:15–09:30 竞价段用 TQ 全市场快照近似（`pool_source=tq_auction`，provisional）。

## 显示

```
个股 无新线索  涨停 36  炸板 11  大涨 138  急拉 54  候选 13  抓取 3  漏归 0  待查 3  最近 13:22:18  ·停更 3 分
个股 命中 2 只  金海高科 603311 +8.0% 线  中科磁业 301141 +5.9% 分叉  涨停 33 ...  最近 13:26:40
```

- 首格：`个股` + 一个状态词（16px 加粗），按优先级取：`休市`（非当日，或 loop 活着但不在交易窗口）→ `离线`（loop 心跳 > 180 秒没更新）→ `有报错 N` → `命中 N 只` → `无新线索`。
- `最近`：台账最后一拍 `ts`（当日 `HH:MM:SS`，非当日 `MM-DD HH:MM`），放在整条最右，12px 小字、不垫底。
- 命中票：只认**本轮**——`线索_<日期>.json` 的 `ts` 与台账最后一拍相差 ≤30 秒才算（否则上一轮线索文件不泄漏成当前命中）；`line` 排前、`divergent` 排后，最多显示 2 只，再多显示 `+N 只`；悬停 title 给「依据」（note）与第一条股吧引文（quote）。`leads_n>0` 但没有明细时显示「命中 N 只（明细缺失）」。
- 关键读数：涨停/炸板（红/绿 `state-error-primary` / `state-success-primary`）、大涨（tdx 5%+ 池，含涨停）/急拉、候选/抓取、漏归/待查（计数来自台账最后一拍 `tags` 与 `*_n`）。
- 降级标记（不垫底、12px 小字）：`·非当日`、`·停更 N 分`（最后一拍距今 > 600 秒）、`·loop 离线`（心跳 > 180 秒或心跳日期不是当天）、`·离线 上次 HH:MM`（路由请求失败，保留上一拍缓存）。
- 交易时段内（09:15–11:30、13:00–15:00 工作日，含 09:15–09:25 开盘集合竞价）`·停更` / `·loop 离线` 用红字（`state-error-primary`），午休、收盘、周末用灰字；`·非当日` 红字。
- 每 15 秒取一次；页面隐藏时不取；重新可见时补一拍。
- 窄屏（按视口宽）：≤1700px 隐藏候选/抓取；≤1280px 再隐藏大涨/急拉/漏归/待查；≤980px 再隐藏最近时刻与涨停/炸板（只剩状态条、命中票、标记）。
- 悬停主行 title：巡查说明 + loop 心跳（hb_ts / pid / 轮数 / last_eval / 今日报警次数）+ 数据源。
- 悬停：每个指标条都带 `title` 解释口径（见 `DICT.zh.tip_*`；英文见 `DICT.en.tip_*`），状态条 title 为总说明。
- 三条顶条的次序：标题行 → 标签页 → vis 环境条 → ind 板块巡查条 → 本巡查条 → 消息滚动体（各占一行，均挂 `conversation.hero.frame` 的 hoc 层，按 order 5 / 20 / 30 嵌套）。

## 边界

- root 槽位：该 DSH 实例的所有会话顶部都会出现，不只当前会话。
- 不写盘、不改 `rev_intraday.py` / `rev_intraday_loop.py` / `交易面板服务.py`、不外连；只读上述盘中巡查目录。
- 数据源字段：台账 `台账_<日期>.jsonl` 最后一行（`ts, pool_source, tags.{涨停,炸板,大涨,急拉}, candidates_n, fetched_n, leads_n, unmapped_n, pending_n, errors`）、`线索_<日期>.json`（`ts, leads[].{code,name,pct,judge,note,quotes[].text}`）、`_loop_心跳.json`（`ts, pid, day, in_window, last_eval, rounds`）、`_loop_状态.json`（`alerts, last_alert_ts, blocked_streak, dtm_fail_streak`）。
- 日期选择：取 ≤ 今天的最近一个 `YYYY-MM-DD` 子目录（周末显示上一交易日并标 `·非当日`）。

## 安装

已发布到 npm：`dsh-rev-patrol-strip`。在 DSH 插件市场搜索安装，或命令行 `dsh plugin --profile desktop add dsh-rev-patrol-strip`，或工具 `plugin_manager { action: "install_bundle", target: "dsh-rev-patrol-strip@0.1.2" }`。

自测：`node rev_patrol_selftest.mjs`（在 `D:\\股票\\股评` 下跑；导入 `dsh_plugins_release\\plugins\\rev-patrol-strip\\index.js`，含真实文件拼出的 live snapshot）。
