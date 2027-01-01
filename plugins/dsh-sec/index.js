import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * dsh-sec / sec
 *
 * 注册 runtime skill `sec`：团队秘书/调度（分工、转达、交接簿）。
 * 正文来自 SKILL.md，队伍名册/分工矩阵/转达协议在 references/，
 * 可执行代码与交接数据在 D:\股票\学习\sec（sec.py / 名册.json / 交接簿.json）。
 */

const NAME = 'sec'

const DESCRIPTION =
  '团队秘书（secretary）。负责团队成员分工、调度、信息转达与交接：维护 7 人队伍名册（eve/vis/rev/dev/tdx/ind/sec）' +
  '的职能边界、产出物与数据落点，按「该找谁」把问题派给正确成员并核对产出是否落盘；' +
  '把各成员的功能职责与其形成的文档/数据记录进交接簿（D:\\股票\\学习\\sec\\交接簿.json），' +
  '并与交接_系统概览.md 双向对账；按需自学习（职责变动或发现问题时）：异常扫描→错题本→提示词升级提案。' +
  '附 scripts/sec.py（status/roster/member/matrix/search/dispatch/handoff/issue/learn/validate/rotate）。' +
  '不做催化判定（eve）、宏观判定（vis）、个股股评（rev）、中观结构（ind）、数据源选型（tdx）、交易系统改代码（dev）。'

const WHEN_TO_USE =
  '用户问「谁负责什么 / 这件事该找谁」「几个成员的进度对一下」「把 X 的产出登记进交接」「今天各线有什么待办/矛盾」，' +
  '或要求调度一次跨成员任务、转达信息、维护团队名册与交接簿、跑一次技能升级时。'

const here = dirname(fileURLToPath(import.meta.url))

function stripFrontmatter(raw) {
  if (!raw.startsWith('---')) return raw
  const end = raw.indexOf('\n---', 3)
  if (end === -1) return raw
  const after = raw.indexOf('\n', end + 4)
  return after === -1 ? '' : raw.slice(after + 1)
}

export const name = 'sec'
export const inject = ['skills']

export function apply(ctx) {
  const path = join(here, 'SKILL.md')
  const content = stripFrontmatter(readFileSync(path, 'utf8')).trim()
  if (content.length === 0) {
    ctx.logger.warn('[dsh-sec] SKILL.md is empty; skill not registered')
    return
  }

  ctx.skills.register({
    name: NAME,
    description: DESCRIPTION,
    whenToUse: WHEN_TO_USE,
    content,
    source: 'bundle:@dc165015/dsh-sec',
    path,
    resourceBase: { kind: 'directory', path: here },
    invocation: { modelInvocable: true, userInvocable: true },
  })

  ctx.logger.info('[dsh-sec] registered skill "sec"')
}
