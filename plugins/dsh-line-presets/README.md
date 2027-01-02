# @dc165015/dsh-line-presets

八条线（vis / eve / ind / rev / dev / tdx / me / sec）的 **agent preset** 与 **persona.md 按需加载**，外加一个全局工具 **`line_replace`** 做「自助换代」：旧会话调一次，就换上同 preset 的新会话并完成改名、群换绑、固定项与计划任务换目标、交底。

## 它解决什么

- 每条线只在 `D:\股票\学习\<线>\persona.md` 维护一份文件：身份、职责、边界、工作流程、检查清单、输出约定，全部合并在这份文件里。
- preset `line-<线>` 里的 `line-persona` 插件只在 system prompt 里注入一条极短的身份卡（约 100–200 token/轮）：告诉模型它是哪条线、persona 文件路径、以及「本会话第一次行动前必须先用 read 工具读取该文件」。persona.md 全文按需读取，不再每轮重复注入。
- 身份卡是静态文本，对前缀缓存友好；改完 persona.md 后下一次读取即生效，不用改 preset、不用重建会话。
- 旧的 `@dc165015/dsh-<线>` 技能插件可以删掉；`persona.md` 取代 `SKILL.md` 作为唯一真相源。

## preset 清单

| preset id | 名称 | persona 文件 |
| --- | --- | --- |
| `line-vis` | 线·vis（宏观环境） | `D:\股票\学习\vis\persona.md` |
| `line-eve` | 线·eve（催化事件） | `D:\股票\学习\eve\persona.md` |
| `line-ind` | 线·ind（中观行业） | `D:\股票\学习\ind\persona.md` |
| `line-rev` | 线·rev（个股股评） | `D:\股票\学习\rev\persona.md` |
| `line-dev` | 线·dev（交易系统开发） | `D:\股票\学习\dev\persona.md` |
| `line-tdx` | 线·tdx（通达信接口） | `D:\股票\学习\tdx\persona.md` |
| `line-me` | 线·me（交易员替身） | `D:\股票\学习\me\persona.md` |
| `line-sec` | 线·sec（团队秘书） | `D:\股票\学习\sec\persona.md` |

每个 preset 的工具插件表克隆自 `dsh-flash-presets` 的 lean v3.5（`cordis.patch.yml` 由 `build.mjs` 生成），只把 persona 行换成 `line-persona`，因此能力与现役精简预设一致。

## 工具 `line_replace`

根上下文注册，**所有会话可见**（首次迁移时旧的 flash 预设会话也能直接调）。

| 参数 | 说明 |
| --- | --- |
| `line` | 可选。`vis/eve/ind/rev/dev/tdx/me/sec`；缺省按调用者在群里的别名判定（读 `$DSH_HOME/group-talk-l/groups.json`）。 |
| `message` | 可选。给新会话的交底消息：交接单路径、进度、开工顺序、边界。发送后新会话立刻接手。 |
| `old_title` | 可选。旧会话改名后的标题，缺省 `<线>.1`。 |

一次调用依次做：

1. 解析线名；
2. 用同一工作区、`agentPreset: line-<线>` 创建新会话（`sessionController.create`）；
3. 新会话改名 `<线>`，旧会话改名 `<线>.1`；
4. 群聊换绑：调用 `group_talk_handover({action:'rebind_session', oldSessionId, newSessionId})`（不传 `group` = 所有含旧会话的活跃群）；
5. 固定项：`workspaceRegistry` 里旧 pin 换新 pin；
6. 计划任务：`target.kind === 'session'` 且 `target.sessionId === 旧会话` 的任务，`target` 改指新会话（`schedule.edit`，actor 为新会话）；
7. 若给 `message`，调用 `session_send_message` 发给新会话。

返回值含 `oldSessionId / newSessionId / renamed / groups / pinned / schedule / messageDelivered / warnings`。任一步失败记入 `warnings` 不中断其余步骤。

已知边界：计划任务的 `involvedSessionIds` 只能加不能删（服务端规则），旧会话会留在 involved 列表里，但投递目标已改到新会话；旧会话本身仍能被手工继续使用或归档。

## 各线怎么用（换代的唯一流程）

1. 旧会话把交接内容落盘（交接单、库、文档指针），更新必要文档。
2. 旧会话调 `line_replace({ message: "交接单 <路径>；<当前进度>；<先做什么>" })`。
3. 返回 `newSessionId`；新会话已被改名 `<线>`、带上群别名、固定/计划任务都指向它，并收到交底消息开始接手。
4. 若返回 `warnings` 非空，旧会话按 warning 逐项补（或转告 sec）。

## 构建与发布

```bash
node build.mjs           # 生成 cordis.patch.yml
node build.mjs --check   # 校验与模板一致
npm publish --access public
```

安装后需重启 DSH（重启前先经人类批准）。安装源必须是发布地址（npm），不得用本地 link。

## 文件

- `index.js` — preset 内 `line-persona` 插件（`inject: ['systemPrompt']`）：动态 section `deployment:line-persona`，`interpolate:false`，文件缺失时给出兜底提示。
- `control.js` — 全局 `line-control` 插件（`inject: ['tools']`）：注册 `line_replace`。
- `build.mjs` — 从 `dsh-flash-presets` 模板生成 `cordis.patch.yml`。
- `cordis.patch.yml` — 生成物：1 个全局行 + 8 个 preset 行。
