/**
 * line-control — 全局工具 line_replace：一条线自助换代（无重启、无人工手抄 steps）。
 *
 * 调用者是旧会话（正在运行的这条线）。一次调用完成：
 *   1. 判定调用者属于哪条线：显式 args.line，否则按群别名（groups.json）匹配；
 *   2. 以同一 preset（line-<线>）与同一工作区创建新会话；
 *   3. 新会话改名 <线>，旧会话改名 <线>.1（或 args.old_title）；
 *   4. 群聊换绑：经 group_talk_handover 工具（rebind_session）在所有群把旧会话换成新会话；
 *   5. 固定项：workspaceRegistry 里旧 pin 换新 pin；
 *   6. 计划任务：target.kind==='session' 且指向旧会话的任务，target 改指新会话；
 *   7. 可选 args.message：经 session_send_message 给新会话发交底，新会话立刻接手。
 *
 * 工具挂载在根上下文，对全部会话可见；因此首次迁移时旧的 flash 预设会话也能直接调用。
 */
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const name = 'line-control'
export const inject = ['tools']

const LINES = ['vis', 'eve', 'ind', 'rev', 'dev', 'tdx', 'me', 'sec']
const LABELS = {
  vis: '宏观环境（Vision）',
  eve: '催化事件（Event）',
  ind: '中观行业（Industry）',
  rev: '个股股评（Review）',
  dev: '交易系统开发（Develop）',
  tdx: '通达信接口（Tongdaxin）',
  me: '交易员替身（Me）',
  sec: '团队秘书（Secretary）',
}

const OUTPUT = {
  schema: { type: 'object', additionalProperties: true, properties: {} },
  render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
}

function errText(error) {
  return error instanceof Error ? error.message : String(error)
}

function groupsPath() {
  const home = process.env.DSH_HOME || join(homedir(), '.dsh')
  return join(home, 'group-talk-l', 'groups.json')
}

/** 从群聊存储里按会话 id 反查线名（别名 = 线名）。 */
function lineFromGroups(sessionId) {
  try {
    const data = JSON.parse(readFileSync(groupsPath(), 'utf8'))
    const groups = data?.groups ?? data
    for (const g of Object.values(groups ?? {})) {
      const members = Array.isArray(g?.members) ? g.members : []
      for (const m of members) {
        if (m?.sessionId === sessionId && LINES.includes(m?.alias)) return m.alias
      }
    }
  } catch {
    // 读不到群存储时退回显式参数
  }
  return undefined
}

/** 在同一作用域取工具定义（优先带 agent 作用域，退回全局）。 */
function lookupTool(tools, toolName, agent) {
  if (typeof tools?.get !== 'function') return undefined
  try {
    const scoped = tools.get(toolName, agent)
    if (scoped) return scoped
  } catch {
    // 忽略作用域不匹配，试全局
  }
  try {
    return tools.get(toolName) ?? undefined
  } catch {
    return undefined
  }
}

export function apply(ctx) {
  const tool = {
    name: 'line_replace',
    description:
      '一条线的自助换代（无重启）。旧会话先写好交接单/文档，再调用本工具：用同一 preset（line-<线>）与同一工作区创建新会话，新会话改名 <线>、旧会话改名 <线>.1，群聊别名换绑到新会话，固定项与计划任务投递目标换成新会话，并把可选 message 作为交底发给新会话立刻接手。' +
      '线名缺省按群别名自动判定；当前不是任何线时需显式传 line。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        line: {
          type: 'string',
          enum: LINES,
          description: '要换代的线（vis/eve/ind/rev/dev/tdx/me/sec）。缺省按调用者所在群别名判定。',
        },
        message: {
          type: 'string',
          description: '给新会话的交底消息（可选）：交接单路径、当前进度、开工顺序、边界。发送后新会话立刻接手。',
        },
        old_title: {
          type: 'string',
          description: '旧会话改名后的标题；缺省为 <线>.1。',
        },
      },
    },
    output: OUTPUT,
    timeoutMs: 120000,
    async execute(args, exec) {
      const caller = exec?.agent
      if (!caller?.id) throw new Error('line_replace requires a calling Agent')
      const oldId = caller.id
      const line = (typeof args?.line === 'string' && args.line.trim()) || lineFromGroups(oldId)
      if (!line) {
        throw new Error('无法判定调用者属于哪条线（群别名里找不到），请显式传 line：' + LINES.join('/'))
      }
      if (!LINES.includes(line)) throw new Error(`未知的线：${line}（可用：${LINES.join('/')}）`)
      const preset = `line-${line}`

      const sessionController = ctx.get('sessionController') ?? ctx.sessionController
      const workspaceRegistry = ctx.get('workspaceRegistry') ?? ctx.workspaceRegistry
      if (!sessionController) throw new Error('line_replace: sessionController 服务不可用')

      const workspace = workspaceRegistry && typeof workspaceRegistry.resolveBySession === 'function'
        ? workspaceRegistry.resolveBySession(oldId)
        : undefined

      const created = await sessionController.create({
        ...(workspace ? { workspaceId: workspace.id } : { cwd: caller.session?.workingDirectory?.() }),
        agentPreset: preset,
      })
      const newId = created?.sessionId
      if (!newId) throw new Error('line_replace: 新会话创建未返回 sessionId')

      const result = {
        line,
        preset,
        oldSessionId: oldId,
        newSessionId: newId,
        workspaceId: workspace?.id ?? null,
        renamed: {},
        groups: null,
        pinned: null,
        schedule: [],
        messageDelivered: false,
        warnings: [],
      }

      // 3. 改名：旧会话先退位（<线>.1），新会话再拿到 <线> 这个名字。
      const oldTitle = typeof args?.old_title === 'string' && args.old_title.trim() ? args.old_title.trim() : `${line}.1`
      try {
        const r = await sessionController.rename({ sessionId: oldId, title: oldTitle })
        result.renamed.oldTitle = r?.title ?? oldTitle
      } catch (error) {
        result.warnings.push(`旧会话改名失败：${errText(error)}`)
      }
      try {
        const r = await sessionController.rename({ sessionId: newId, title: line })
        result.renamed.newTitle = r?.title ?? line
      } catch (error) {
        result.warnings.push(`新会话改名失败：${errText(error)}`)
      }

      // 4. 群聊换绑：复用 group_talk_handover 工具（不传 group = 所有含旧会话的活跃群）。
      const handover = lookupTool(ctx.tools, 'group_talk_handover', caller)
      if (handover) {
        try {
          result.groups = await handover.execute(
            { action: 'rebind_session', oldSessionId: oldId, newSessionId: newId },
            { agent: caller, signal: exec.signal ?? new AbortController().signal },
          )
        } catch (error) {
          result.warnings.push(`群聊换绑失败：${errText(error)}`)
        }
      } else {
        result.warnings.push('group_talk_handover 工具不可用，群聊别名未换绑（重启后需手动 rebind）')
      }

      // 5. 固定项换新。
      if (workspaceRegistry && typeof workspaceRegistry.pinSession === 'function') {
        try {
          const pinned = Array.isArray(workspaceRegistry.pinnedSessionIds) ? workspaceRegistry.pinnedSessionIds : []
          const wasPinned = pinned.includes(oldId)
          if (wasPinned) {
            await workspaceRegistry.unpinSession(oldId)
            await workspaceRegistry.pinSession(newId)
          }
          result.pinned = wasPinned
        } catch (error) {
          result.warnings.push(`固定项换新失败：${errText(error)}`)
        }
      }

      // 6. 计划任务：投递目标指向旧会话的，改成新会话（actor=新会话，新会话会进入 involved）。
      const schedule = typeof ctx.get === 'function' ? ctx.get('schedule') : ctx.schedule
      if (schedule && typeof schedule.catalog === 'function') {
        try {
          const tasks = await schedule.catalog()
          const list = Array.isArray(tasks) ? tasks : (tasks?.items ?? [])
          for (const task of list) {
            if (!task || task.target?.kind !== 'session' || task.target?.sessionId !== oldId) continue
            try {
              const res = await schedule.edit({
                id: task.id,
                action: 'update',
                patch: { target: { kind: 'session', sessionId: newId } },
                ...(task.updatedAt !== undefined ? { expectedUpdatedAt: task.updatedAt } : {}),
              }, newId)
              result.schedule.push({ id: task.id, code: res?.code ?? 'ok' })
            } catch (error) {
              result.schedule.push({ id: task.id, error: errText(error) })
            }
          }
        } catch (error) {
          result.warnings.push(`计划任务换目标失败：${errText(error)}`)
        }
      }

      // 7. 交底：给新会话发一条用户消息，新会话立刻接手。
      const message = typeof args?.message === 'string' ? args.message.trim() : ''
      if (message) {
        const send = lookupTool(ctx.tools, 'session_send_message', caller)
        if (!send) {
          result.warnings.push('session_send_message 工具不可用，交底消息未发送')
        } else {
          try {
            await send.execute(
              { session_id: newId, message },
              { agent: caller, signal: exec.signal ?? new AbortController().signal },
            )
            result.messageDelivered = true
          } catch (error) {
            result.warnings.push(`交底消息发送失败：${errText(error)}`)
          }
        }
      }

      return result
    },
  }

  ctx.effect(() => ctx.tools.register(tool), 'line-control: line_replace')
}
