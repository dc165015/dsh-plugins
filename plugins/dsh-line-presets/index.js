/**
 * line-persona — C 方案：常驻只注入一条极短的「身份卡 + 加载指令」。
 *
 * 完整 persona.md 不进每轮 system prompt（省掉每轮数 k token）；新会话按身份卡要求，
 * 第一次行动前先用 read 工具读取 persona.md，读到之后按其中的身份/职责/技能正文工作。
 * 身份卡是静态文本，内容不变、对前缀缓存友好；换人不换 preset，改 persona.md 即时生效。
 */
export const name = 'line-persona'
export const inject = ['systemPrompt']

const SECTION_NAME = 'deployment:line-persona'

export function apply(ctx, config) {
  const line = String(config?.line ?? '').trim()
  const file = String(config?.file ?? '').replaceAll('/', '\\').trim()
  const label = String(config?.label ?? line).trim()
  if (!line || !file) throw new Error('line-persona requires config.line and config.file')

  const text = [
    `你是「${label}」线的智能体（line: ${line}）。`,
    `你的唯一身份、职责、边界与技能正文在：${file}`,
    '本会话第一次行动前，必须先用 read 工具读取该文件；未读之前不得执行任何任务、不得回答业务问题。',
    '读完后按文件规定工作；职责、技能或规则变动时，由你自己更新该文件（下一会话自动生效）。',
    '向人类提出任何问题（含确认、征询、信息补全、选择、拍板）一律调用 topic_card 选题卡，不得用纯文本问句或内置 ask_user_question。',
    '若该文件不存在或读取失败：向人类报告并暂停，不要凭猜测行动。',
  ].join('\n')

  ctx.effect(() => ctx.systemPrompt.section({
    name: SECTION_NAME,
    order: ctx.systemPrompt.getSectionOrder('DEPLOYMENT_PERSONA_PREFIX'),
    text,
    interpolate: false,
    complete: false,
  }), 'line-persona: persona card section')
}
