# TQ 接口（tqcenter / tqserver）

> 本机 tqcenter 版本 1.3.4（2026-11-20），源码 D:\通达信\通达信AI测试版v7.82_20261127\PYPlugins\sys\tqcenter.py
> 官方文档：https://help.tdx.com.cn/quant/docs/ ｜ 接口说明 PDF：https://www.tdx.com.cn/products/userdoc/TdxQuant接口说明文档.pdf

## 0. 首选通道：客户端内置 MCP（127.0.0.1 本地口）

**2026-12-08 发现并实测**：通达信客户端在 `127.0.0.1:17709` 起了一个 **JSON-RPC(MCP) 服务**，
方法名就是 tqcenter 的函数名，**不需要 initialize、不需要 token**，直接 POST 即可。

```bash
curl -s http://127.0.0.1:17709/ -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"get_market_snapshot","params":{"stock_code":"600000.SH"}}'
```

已实测可用（15 个）：

| 方法 | 用途 | 备注 |
| --- | --- | --- |
| get_market_snapshot | 快照 | 返回 Amount/LastClose/Max/Min/Buyp… |
| get_market_data | K 线 | |
| get_stock_list / get_sector_list / get_user_sector / get_stock_list_in_sector | 列表与成分 | 自定义板块读回实测为空，见坑 |
| get_stock_info / get_more_info | 基础/扩展信息 | |
| get_trading_dates / get_divid_factors | 日历/除权 | |
| get_financial_data / get_gpjy_value | 财务/交易数据 | |
| formula_get_all / formula_get_info | 公式列表/详情 | 技术指标 445 条、选股 249 条（含 DSH_QS/DSH_XG） |
| formula_set | 写/删公式 | 写入有效；del_flag=1 返回成功但公式仍在（未生效） |
| formula_zb / formula_xg / formula_by_src | 公式计算 | |
| create_sector / send_user_block | 建板块/推成分 | **立即生效，无需重启客户端** |
| formula_process_mul_zb | 批量算指标 | |

不支持（实测 `MCP不支持该tqcenter方法名`）：subscribe_quote、get_version。

### 主力净额口径对照（2026-12-09 实测，600000.SH / 20261208）

`data mainfund 600000.SH`（exday 四档）与系统原路径 `formula_process_mul_zb`（指标「主买卖额」）**完全对上**：

| 指标 | exday 四档 | 指标「主买卖额」 | 差 |
| --- | --- | --- | --- |
| 主力主买 | 13,363.64 万 | 133,636,320 元 = 13,363.63 万 | 0.01 万（浮点） |
| 主力主卖 | 16,670.40 万 | 166,704,000 元 = 16,670.40 万 | 0 |
| 主买卖差额 | 32,595.29 − 37,075.37 = −4,480.08 万 | −44,800,928 元 = −4,480.09 万 | 0.01 万 |
| 成交额 | 69,672.05 万 | `.day` amount 696,748,288 元 = 69,674.83 万 | 2.78 万（0.004%） |

**结论**：`Amo` 的 4 列 = **买入 / 卖出 / 主买 / 主卖**，单位万元；`Amo[0..1][2]` 是特大+大的主买，
`Amo[0..1][3]` 是特大+大的主卖，主力净额 = (A0[2]+A1[2]) − (A0[3]+A1[3])。
用 exday 算主力净额，与系统现有 L2_AMO 路径等价，且**不需要 formula_process_mul_zb**（少一次客户端计算）。

坑：
- 收盘后 MCP 快照的 `Zjl` 可能为 0（盘中才有值），别用它做盘后校验；盘后校验用 exday 或指标公式。
- `Amo` 第 0/1 列各自合计都等于当日成交额（买盘/卖盘两套分法），别把两列相加当总额。

### 分钟数据（MCP）实测口径（2026-12-10，dev 对账）

- `get_market_data(period="1M", count=1210)` 一次拿 6 个交易日分钟线；单只约 0.26 s，命中本地缓存约 1 ms。
- `Amount` 单位 **万元**；与本地 lc1 求和 /1e4 逐日完全相等，可混算（000592 三日：77927.64 / 184467.03 / 151676.19）。
- 单日量比分母的取法：lc1 优先；缺当日或不足 6 天 → 只对该只补一次 MCP，结果缓存按日复用；两边都失败才 pending，不拿 .day 冒充。

### MCP 接口参数速查（2026-12-10 实测）

| 用途 | 方法 | 参数 | 返回 |
| --- | --- | --- | --- |
| 自定义板块列表 | get_user_sector | `{}` | `{"ErrorId":"0","Value":[{"Code":"AIAQ","Name":"AI安全"}]}` |
| 自定义板块成分 | get_stock_list_in_sector | `{"block_code":"AIAQ","block_type":1,"list_type":0}` | 代码数组（带后缀）；**必须用 ID，传中文名返回空** |
| 系统板块成分 | get_stock_list_in_sector | `{"block_code":"通达信88","block_type":0}` | 88 只 |
| 基础/股本/行业 | get_stock_info | `{"stock_code":"600000.SH"}` | 63 个平铺字段：`Name`、`J_zgb`/`ActiveCapital`（万股）、`J_zzc`（万元）、`rs_hyname` |
| 板块归属 | get_relation | `{"stock_code":"600000.SH"}` | `Value[{BlockCode,BlockName,BlockType,GPNume}]`，含行业/地区/自定义 |
| 主力净额 | formula_process_mul_zb | `{"formula_name":"主买卖额","stock_list":["600000.SH"],"stock_period":"1d","count":1}` | 主力主买额/主卖额/差额（元） |
| 市值换算 | — | — | 亿元 = 股本(万股) × 现价 / 10000 |

不支持（实测 -32601）：`get_misc_data`、`subscribe_quote`、`get_version`。指数成分（880672）取不到。

### 盘中能力边界（2026-12-11 实测）

| 需要 | 能否盘中拿到 | 证据 |
| --- | --- | --- |
| 实时快照（Now/Max/Min/Amount/内外盘/五档） | ✅ | MCP get_market_snapshot(_batch) |
| 当日分钟线 / 分时 | ❌ | 1m/1M 都只返回到前一交易日 15:00；start_time=当日返回空；lc1 盘中不落盘 |
| 逐笔 tick / 分时明细 | ❌ | MCP -32601（get_transaction_data / get_tick_data / get_time_data / get_minute_data） |
| 公式引擎实时分钟 | ❌ | formula_process_mul_zb 在 1m/1M 周期返回 null |
| 封板后是否打开过 | ❌ | 只能两态：当前是否封住（Now/Max 触板）+ 已打开；厂/一字/T 待收盘 lc1 细分 |

结论：盘中判封板类型只标「涨停·封板中 / 涨停·已打开」，细分留到收盘；不要用最低价或 Max/Min 反推开板（竞价即板会误判）。

### 参数坑
- `send_user_block` 的字段是 **stock_list**（不是 stocks）。传错字段会得到
  `Add/Clear User Block Completed` 但板块被清空——我第一次就把测试板块清空了。
- `get_stock_list_in_sector` 对自定义板块（DSHT 等）实测返回空 `Value`，要读成分请直接读 `.blk`。

### 意义
这条通道证明**客户端侧 TQ 服务是活着的**；tqcenter 的 `initialize` 失败属于 Python 宿主侧的对接问题，
与「服务没开」无关。

## 1. 两条通道

| 通道 | 依赖 | 能力 | 初始化 |
| --- | --- | --- | --- |
| tqcenter（tq） | 通达信客户端 | 行情/财务/板块/公式/交易/客户端交互 | tq.initialize(__file__) |
| tqserver（tqs，即 tdxaidata） | 只依赖 TdxAiData 库 | 行情/财务/公式计算，直连服务器 | from tdxaidata import tqs；需 TdxAiData.ini 里的 Key |

tqserver **不支持**自选板块等本地个人数据，也不提供交易与客户端交互。

### tqserver / tdxaidata 数据函数（2026-12-09 实测通，**2026-12-10 已停用**：积分消耗过快，用户停用；仅留档）

| 命令 | 底层函数 | 返回 |
| --- | --- | --- |
| `data server --codes 600000.SH --count 3` | get_market_data | 多股票 OHLC DataFrame |
| `data tick 600000.SH --date 20261208 --num 20` | get_tick_data(stock_code, date, startxh, wantnum) | 逐笔表：`BSFlag / Price / Time / Volume`（Time=HHMMSS） |
| `data minute 600000.SH --date 20261208` | get_minute_data(stock_code, date) | 分时：`Average / Price / Volume` 等数组 |
| `data auction 600000.SH --date 20261208` | get_call_auction(stock_code, type, date) | 竞价表：`LeaveQty / Price / Time / Volume` |
| `data global` | get_global_data(type) | 市场整体：`A000300_Now/ZAF/Zjl/Amo…` 按指数代码前缀 |
| `data misc 600000.SH` | get_misc_data(stock_code) | 中文键：行业地位/地区/主营/所属板块/所属主题/质押/解禁/公告 |
| `data exday 600000.SH --count 3` | get_exday_data(stock_code, count) | 日线统计：`Amo`（四档成交额 4×4）、`BOrder/BCancel/SOrder/SCancel`、`BuyAvp`、`CJBS` |

观察（未逐字段验证，按实测样本记）：
- tick 的 `BSFlag=8` 出现在 09:15 集合竞价时段；0/1/2 的买卖含义待验证。
- auction 的 `LeaveQty` 有正有负，疑似未匹配买/卖量。
- exday 的 `Amo` 是 4×4 嵌套数组（按价位档 × 买卖），做「主力净额/大单」前要先对齐口径。

坑：pip 包 `tdxaidata` 读的是**它自己包内**的 ini，与客户端 `PYPlugins\TdxAiData.ini` 不是同一份；
本技能统一用客户端的 `tqserver.py` 模块（`PYPlugins\sys`）。

## 2. 初始化

~~~python
import sys
sys.path.insert(0, r"D:\通达信\通达信AI测试版v7.82_20261127\PYPlugins\sys")
from tqcenter import tq
tq.initialize(__file__)   # 内部走 TPythClient.dll -> InitConnect
~~~

- 依赖 numpy、pandas（本机 2.5.5 / 3.1.1，Python 3.14）。
- 失败会抛 RuntimeError。**2026-12-25 根因（已解决）**：TPythClient.dll InitConnect 用 ANSI GetPrivateProfileIntA("PYMP","Port",14571, …) 读 TMTconfig.ini；安装目录含中文时 Python 传入的 UTF-8 DLL 路径被 ANSI 当 GBK → ini 路径乱码 → 端口取默认 14571 → 报「请确认是否打开通达信客户端」。
- **修法**：纯英文 junction + dll_path 参数（tdx.py 的 tq_ascii_alias() / tq_initialize() 自动处理；相对路径无效）：
~~~python
tq.initialize(__file__, dll_path=r"D:\tdxpl_341de4\PYPlugins\TPythClient.dll")
~~~
- 实测：专业版外部 INIT_OK 0.03 s run_id 2；客户端 TQ 策略管理器内 run_id 1；python tdx.py tq ping --home 专业研究版 通（pro tqcenter 1.0.16 无 get_version → 改快照探活）。
- 错误码 6/7 表示连接失效，库内部会自动 _reInitialize。

## 3. 代码格式

六位代码 + 市场后缀：600000.SH / 000001.SZ / 830799.BJ / 00700.HK / AAPL.US。
市场号：SZ=0、SH=1、BJ=2、US=74、HK=31、CSI=62、CNI=102。

## 4. 行情与基础

| 函数 | 说明 |
| --- | --- |
| get_market_data(field_list, stock_list, period, start_time, end_time, count, dividend_type, fill_data) | K 线；开高低收单位元，量最小单位，额万元；需先下载盘后数据 |
| get_market_snapshot(stock_code, field_list) | 快照；总成交额万位（曾用名 get_full_tick/get_report_data） |
| get_market_snapshot_batch / get_stock_info_batch / get_more_info_batch | 批量 |
| get_stock_info(stock_code, field_list) | 基础财务（股本/资产/负债/利润/现金流，万位） |
| get_financial_data / get_financial_data_by_date | 专业财务（Fn193…），需先下专业财务数据 |
| get_gpjy_value / get_bkjy_value / get_scjy_value | 股票/板块/市场交易数据（GP1…） |
| get_divid_factors | 除权除息 |
| get_gb_info / get_gb_info_by_date | 股本 |
| get_trading_dates / get_trading_calendar | 交易日 |
| get_stock_list(market, list_type)、get_sector_list(list_type)、get_stock_list_in_sector | 列表与成分 |
| get_kzz_info、get_ipo_info、get_relation、get_zdt_data、get_exday_data | 可转债/新股/关联/涨跌停/扩展 |
| refresh_cache、refresh_kline、download_file | 缓存与下载 |

list_type：0 自选，1 持仓，2 条件股，5 全部A股，10 所有板块指数，11 行业板块，12 概念板块，13 风格，14 地区，15 行业+概念，16/17/18 研究行业一/二/三级。

## 5. 公式

| 函数 | 说明 |
| --- | --- |
| tdx_formula(formula_type, formula_name, formula_arg, xsflag) | 调已装公式 |
| formula_zb / formula_xg / formula_exp | 技术指标 / 选股 / 专家系统 |
| formula_process_mul_zb / _xg / _exp | 批量算已装公式（多股票） |
| formula_by_src(formula_src, stock_list, …) | **临时源码计算，不保存**（回测/试算首选） |
| formula_by_file(formula_file, stock_list, …) | 从文件读临时公式 |
| formula_get_all(formula_type) / formula_get_info | 公式列表/详情 |
| formula_set(formula_src, formula_name, formula_type, draw_type, del_flag, at_once) | 写入/删除公式 |
| formula_set_data / formula_set_data_info / formula_get_data | 给公式喂股票参数（自定义序列） |

formula_process_mul_zb 就是 A 股系统里算「主买卖额/主力净额」用的那条路。

## 6. 板块与自选

| 函数 | 说明 |
| --- | --- |
| create_sector(block_code, block_name) | 建自定义板块 |
| delete_sector / rename_sector / clear_sector | 删/改名/清空 |
| send_user_block(block_code, stocks, show) | 推送股票到板块（block_code 空=临时条件股） |
| del_user_block | 从板块删 |
| get_user_sector(block_bond)、get_sector_list、get_stock_list_in_sector | 读 |

推送前代码要带后缀；板块不存在时先 create_sector 再推（官方 push 示例即此流程）。

## 7. 交易与订阅

stock_account、query_stock_asset、query_stock_positions、query_stock_orders、query_history_trade、order_stock、cancel_order_stock；
subscribe_quote / subscribe_hq(回调) / unsubscribe_hq / get_subscribe_hq_stock_list。

### 订阅实测（2026-12-25，专业版 tqcenter 1.0.16 + 客户端内策略）
- `subscribe_quote(...)` 两个版本的 docstring 都写「订阅单股行情数据回调 暂无实际功能」→ **别用**。
- 用 **`subscribe_hq(stock_list=[...], callback=fn)`**：返回 `{"ErrorId":"0","Msg":"订阅600000.SH,000001.SZ更新成功.","run_id":"1"}`；上限 100 只（超过抛 ValueError「订阅数大于100」）。
- callback 收到的是**通知**不是行情：`{"Code":"600000.SH","ErrorId":"0"}`（bytes 或 str）→ 收到后自己 `get_market_snapshot(code)` 取全量快照。盘后订阅也会在约 5 秒内推一轮初始通知（实测 2 只 6 秒内 2 次）。
- `get_subscribe_hq_stock_list()` / `unsubscribe_hq(stock_list=[...])` 管理订阅集合；回调在 DLL 线程里跑，别在回调里做重活（入队 + 主循环取数）。
- 常驻桥：`scripts/samples/TQ策略_订阅桥.py`（客户端策略名 `DSH_TQ订阅桥`，AutoRun=1）；产物 `D:\股票\学习\tdx\sync\tq_live\`（status/latest/ticks/cb/watch/request-result）。外部只读调用：写 `request.json` `{"op":"call","method":"get_market_data","kwargs":{...}}` → 读 `result.json`。启动时自隐藏控制台窗口（`--run_tdx` 时 GetConsoleWindow + SW_HIDE）。

## 8. tqserver（tdxaidata）要点

- 安装：pip install tdxaidata；from tdxaidata import tqs。
- 后台数据模式需在 TdxAiData.ini 里配 Key（通达信个人版商城 → 积分和 Key 管理 → 数据服务 Key）。
- 与 tqcenter 同名的函数一大票（get_market_data、get_market_snapshot、get_financial_data、formula_by_src、
  formula_process_mul_zb/xg/exp、get_sector_list_ds…），用法相同。
- 独有：get_global_data（市场整体）、get_misc_data、get_tick_data、get_minute_data、get_exmin_data、
  get_zzgz_stocklist、get_call_auction(_batch)、get_domain_sorthq、subscribe/unsubscribe。

## 9. 排障清单

1. 客户端必须**已登录**且该版本支持 TQ（AI 版/专业研究版/量化模拟版/期货通）。
2. Python 位数、权限要与客户端一致（同用户、同 UAC）。
3. DLL 路径：TPythClient.dll 在 PYPlugins\ 下，tqcenter.py 在 PYPlugins\sys\，两者相对关系不能改。
4. 报 ErrorId 6/7 → 关掉重开客户端与脚本。
5. **报「请确认是否打开通达信客户端」且约 1 s 超时** → 多为 ini 端口读失败（默认 14571），不是客户端没开：用 ANSI 安全路径走 dll_path（纯英文 junction），tdx.py tq ping 验证。
6. 仍不通 → 走文件/界面路线（板块文件、formula stage）。

### 涨速与「5 分钟前现价」（2026-12-17 实测）

`get_market_snapshot` 里与急拉相关的四个字段：

| 字段 | 含义 | 实测口径 |
|---|---|---|
| `Zangsu` | 涨速(%) | ≡ `(Now/Before5MinNow−1)×100`，324 只样本 max 偏差 0.01–0.02（两位四舍五入） |
| `Before5MinNow` | 5 分钟前现价 | 09:30–09:35 退化为昨收；11:30–13:00、15:00 后静止 |
| `TickDiff` / `ZAFPre3` | 现价−最新价 / 3 日涨幅 | 与急拉无关 |

- **封板归零**：涨停封板后 `Zangsu=0.00`（12-17 抽 8/8 封板股）→ 不能只靠涨速抓最强票。
- **跨端口相位不同**：同一时刻 `688167` 的 `Before5MinNow` 17709=136.57 / 17710=135.53（差 0.76%）→ 同一批比较必须来自同一端口。
- **盘中 1M 不可用**：`get_market_data(period=1M)` 盘中只到 T−1（`688167` 全部 20261216），5 分钟涨幅只能由快照两次 pct 差算。
- 抽样工具：`python tdx_sync.py speed --sample 350` → `D:\股票\学习\tdx\sync\speed_*.json`；口径详见 `D:\股票\学习\数据源选型说明.md` §9。

## 10. TQ 订阅桥（脚本与产物细节）

- 脚本 `scripts/samples/TQ策略_订阅桥.py`；专业版注册名 `DSH_TQ订阅桥`（Kind=1、AutoRun=1，`strategy install --autoload 1`）；客户端启动即以 `--run_tdx 2` 拉起（run_id 2，实测 25 秒内完成订阅 + 心跳）。
- `--run_tdx` 启动时自隐藏控制台窗口（GetConsoleWindow + ShowWindow(SW_HIDE)）；任务栏不再出现「TPyth - DSH_TQ订阅桥」cmd 窗。
- 产物 `D:\股票\学习\tdx\sync\tq_live\`：`status.json`（5 秒心跳：sub/cb/trig/fetched/err）、`latest.json`、`ticks_<D>.jsonl`、`cb_<D>.jsonl`、`watch.json`（热加载 15 秒；缺省 000001.SH / 399001.SZ / 399006.SZ / 600000.SH；上限 100 只）、`request.json → result.json`（只读桥：op=call 白名单读方法 / snap / sub_list）、`策略日志.txt`；`--selftest` 可外部自测。

## 11. 客户端 MCP 端口与探测

- 端口：专业研究版 **17709**、AI 测试版 **17710**（AI 版 `TPyth.dll` 已补丁 17709→17710），两版可同时跑。
- `scripts/mcp_probe.py`：`RPC_PORTS=(17709,17710)`、1.5 s/端口、**winner 按端口顺序取第一个成功**、TTL 300 s；接口 `url()` / `status()` / `probe(ports)`；命令行 `python scripts/mcp_probe.py [--fresh] [--ports 17999,17710]`。
- `minute_api.py`、`tdx_sync.py` 走它（惰性探测）。`tq_boot.py`：`probe_alive()`（snapshot 探活、端口优先）与 `ready()`（任一端口真实取数即 ready、不排序）分开，任一端口就绪绝不拉专业版；**手起客户端后只 `--check`，别跑 ensure**（未 ready 会再 Popen 一个）。
- AI 版启动先弹「风险提示：本程序为通达信软件AIPC内部测试版本…」对话框（#32770，UIA 无按钮），点「确定」后 17710 才监听。
- 失效形态：端口 LISTENING 但连接 `WinError 10061`（监听队列坏）→ 重启客户端；`get_market_snapshot_batch` 的 stock_code 要 `002086.SZ` 格式（不带前缀），北交 `.BJ`。
- `formula_by_src` 只有 AI 版（17710）支持，专业版 17709 回 -32601 → `_open_amount` 直连 17710，失败回退 `_rpc` 并在 stderr 打 `[open_amount] WARN formula_by_src 17710 失败 k/n 块`（错题集 E15）。
- canonical 规格与 `D:\股票\学习\tq_api.py` 同源，任一边改动必须同步另一边。
