# sec · 团队秘书（detail）

完整规程见插件根目录 `SKILL.md`。本页是插件详情页摘要（Marketplace/Host 详情展示用）。

## 它解决什么

7 个智能体（vis / ind / eve / rev / dev / tdx / sec）各自有边界与产出，但**没人管「该找谁」「东西落在哪」「交接有没有写」**。
sec 补的就是这一层：**派单 → 转达 → 核对 → 登记**，并把交接簿与 `交接_系统概览.md` 双向对账。

## 三个核心动作

1. **派单**：按 `references/调度与转达协议.md` 的路由矩阵找归属；派单五要素（任务/归属/输入/验收/时限）齐了才算派出去。
2. **转达**：原文结论 + 出处 + 日期 + 适用前提；冲突登记进 `issues`，不吞。
3. **交接簿**：成员职责/产出/交付/问题/自学习全部落 `D:\股票\学习\sec\交接簿.json`；产出「簿里有路径 + 交接文档有登记」缺一不算交接。

## 自学习（每日自动）

`sec.py learn` 扫超期派单、未核对交付、未登记交接、失效路径、版本漂移、未解冲突；
同类问题 ≥2 次立升级提案，达到门槛即改自己的 SKILL.md 并回写交接 §2G。
自动派生 18:30 工作日定时任务（用户已授权「日常自动学习升级技能提示词」）。

## 命令速览

```bash
SEC="D:/股票/学习/sec"
python "$SEC/sec.py" status
python "$SEC/sec.py" roster
python "$SEC/sec.py" dispatch --to eve --task "评这条催化" --input "..." --accept "verdict.json" --due 今日盘后
python "$SEC/sec.py" handoff --member ind --what "盘前底稿" --path "ind/日报/盘前_2026-12-10.md" --verified
python "$SEC/sec.py" learn
python "$SEC/sec.py" validate
```

## 边界

不代答专业判断：催化→eve、宏观→vis、个股→rev、中观→ind、数据源→tdx、代码→dev；不编交接；不吞冲突；不改别的成员技能正文（只提提案）。
