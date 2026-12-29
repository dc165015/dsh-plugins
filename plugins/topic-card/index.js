import { appendFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import os from 'node:os'
import path from 'node:path'

export const name = 'topic-card'
export const inject = ['tools', 'connection']
export const DEFAULT_TIMEOUT_SECONDS = 600
const MAX_OPTIONS = 12
const LIMITS = { proposer: 120, matter: 400, background: 8000, label: 160, description: 800, custom: 1500 }

const DIAG_PATH = path.join(os.tmpdir(), 'dsh-topic-card-diag.log')

function diag(event, data) {
  try {
    appendFileSync(DIAG_PATH, JSON.stringify({ time: new Date().toISOString(), event, ...data }) + '\n')
  } catch {}
}

function cleanText(value, max) {
  if (typeof value !== 'string') return ''
  return value.replace(/\r\n?/gu, '\n').trim().slice(0, max)
}

/** Validate and normalize the options offered on a topic card. */
export function normalizeOptions(input) {
  if (!Array.isArray(input) || input.length === 0) throw new Error('topic_card requires at least one option')
  if (input.length > MAX_OPTIONS) throw new Error('topic_card accepts at most ' + MAX_OPTIONS + ' options')
  const options = []
  const seen = new Set()
  for (const raw of input) {
    if (!raw || typeof raw !== 'object') throw new Error('each option must be an object with a label')
    const label = cleanText(raw.label, LIMITS.label)
    if (!label) throw new Error('each option requires a non-empty label')
    if (seen.has(label)) throw new Error('duplicate option label: ' + label)
    seen.add(label)
    const description = cleanText(raw.description, LIMITS.description)
    options.push({
      label,
      ...(description ? { description } : {}),
      recommended: raw.recommended === true,
    })
  }
  let recommendedIndex = options.findIndex((option) => option.recommended)
  if (recommendedIndex < 0) recommendedIndex = 0
  options.forEach((option, index) => { option.recommended = index === recommendedIndex })
  return options
}

function publicCard(card) {
  return {
    id: card.id,
    proposer: card.proposer,
    matter: card.matter,
    background: card.background,
    options: card.options,
    createdAt: card.createdAt,
    deadlineAt: card.deadlineAt,
    timeoutSeconds: card.timeoutSeconds,
  }
}

function json(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
}

export function apply(ctx, config = {}) {
  const configured = Number(config && config.timeoutSeconds)
  const timeoutSeconds = Number.isFinite(configured) && configured > 0 ? configured : DEFAULT_TIMEOUT_SECONDS
  /** @type {Map<string, any>} */
  const pending = new Map()

  function createCard(args, signal) {
    const proposer = cleanText(args && args.proposer, LIMITS.proposer)
    const matter = cleanText(args && args.matter, LIMITS.matter)
    const background = cleanText(args && args.background, LIMITS.background)
    if (!proposer) throw new Error('topic_card requires a non-empty proposer')
    if (!matter) throw new Error('topic_card requires a non-empty matter')
    if (!background) throw new Error('topic_card requires a non-empty background')
    const options = normalizeOptions(args && args.options)
    const id = randomUUID()
    const createdAt = Date.now()
    const timeoutMs = Math.max(1, Math.round(timeoutSeconds * 1000))
    const deadlineAt = createdAt + timeoutMs
    return new Promise((resolve, reject) => {
      const card = {
        id, proposer, matter, background, options, createdAt, deadlineAt, timeoutSeconds,
        done: false, timer: null, signal, onAbort: null, settle: null, fail: null,
      }
      const cleanup = () => {
        if (card.timer !== null) { clearTimeout(card.timer); card.timer = null }
        pending.delete(id)
        if (signal && card.onAbort && typeof signal.removeEventListener === 'function') signal.removeEventListener('abort', card.onAbort)
      }
      card.settle = (result) => {
        if (card.done) return
        card.done = true
        cleanup()
        resolve(result)
      }
      card.fail = (error) => {
        if (card.done) return
        card.done = true
        cleanup()
        reject(error)
      }
      card.onAbort = () => card.fail(new Error('topic_card was aborted before the user answered'))
      if (signal && signal.aborted) { card.fail(new Error('topic_card was aborted before the user answered')); return }
      if (signal && typeof signal.addEventListener === 'function') signal.addEventListener('abort', card.onAbort, { once: true })
      pending.set(id, card)
      card.timer = setTimeout(() => {
        const minutes = Math.max(1, Math.round(timeoutSeconds / 60))
        card.settle({
          status: 'timeout',
          cardId: id,
          waitedSeconds: timeoutSeconds,
          timeoutSeconds,
          instruction: '用户已超过 ' + minutes + ' 分钟未选择。请立即用 group_talk_relay（或你们平时的转告方式）请 sec 转告人类：重新出这张选题卡，并带上出题者、所需批签事项、来龙去脉和全部选项。超时不等于同意，不要当作已获签批。',
        })
      }, timeoutMs)
    })
  }

  function answerCard(id, selected, custom) {
    const card = pending.get(id)
    if (!card || card.done) return false
    if (!card.options.some((option) => option.label === selected)) return false
    const waitedSeconds = Math.max(0, Math.round((Date.now() - card.createdAt) / 1000))
    card.settle({
      status: 'answered',
      cardId: card.id,
      selected,
      ...(custom ? { custom } : {}),
      waitedSeconds,
      timeoutSeconds: card.timeoutSeconds,
    })
    return true
  }

  const tool = {
    name: 'topic_card',
    description: '向人类弹出页内选题卡（签批对话框），显示在 DSH 页面顶层。需要人类签批、拍板或选择时使用。对话框显示出题者、所需批签事项、来龙去脉和选项，默认选中 recommended 的选项，并倒计时 10 分钟。返回 answered（含 selected 和可选 custom 补充说明）、dismissed（用户主动关闭、未作答）或 timeout；timeout 表示 10 分钟内未答，此时立即用 group_talk_relay 请 sec 转告人类，超时不等于同意。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        proposer: { type: 'string', description: '出题者/请求签批的线或会话名，例如 eve、vis、ind、rev、sec。' },
        matter: { type: 'string', description: '所需批签事项，一句话说清要人类决定什么。' },
        background: { type: 'string', description: '来龙去脉：背景、依据、影响，以及为何需要人类亲自决定。' },
        options: {
          type: 'array',
          description: '供人类选择的选项，1 到 12 项；把推荐项设为 recommended: true（恰好一项），界面默认选中它。',
          items: {
            type: 'object',
            additionalProperties: true,
            properties: {
              label: { type: 'string', description: '选项标题。' },
              description: { type: 'string', description: '选项的影响/代价说明（可选）。' },
              recommended: { type: 'boolean', description: '是否为推荐项。恰好一项为 true；不填则第一项默认推荐。' },
            },
            required: ['label'],
          },
        },
      },
      required: ['proposer', 'matter', 'background', 'options'],
    },
    output: {
      schema: { type: 'object', additionalProperties: true, properties: {} },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute(args, exec) {
      return createCard(args, exec && exec.signal)
    },
  }

  ctx.effect(() => ctx.tools.register(tool), 'topic-card: tool')

  let pendingSignature = ''
  async function pendingHandler() {
    const cards = [...pending.values()]
      .filter((card) => !card.done)
      .sort((a, b) => a.createdAt - b.createdAt)
      .map(publicCard)
    const signature = cards.map((card) => card.id).join(',')
    if (signature !== pendingSignature) {
      pendingSignature = signature
      diag('pending', { cards: cards.length })
    }
    return json({ ok: true, serverNow: Date.now(), cards })
  }

  function queryOf(request) {
    try { return new URL(request.url, 'http://local').searchParams } catch { return new URLSearchParams() }
  }

  async function readInput(request) {
    const method = String(request.method || 'GET').toUpperCase()
    if (method === 'GET') {
      const params = queryOf(request)
      return { method, bytes: 0, input: { id: params.get('id') || '', selected: params.get('selected') || '', custom: params.get('custom') || '' } }
    }
    let text = ''
    try { text = await request.text() } catch { return { method, bytes: 0, error: 'unreadable-body' } }
    if (!text) return { method, bytes: 0, error: 'missing-body' }
    try {
      const parsed = JSON.parse(text)
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { method, bytes: text.length, error: 'invalid-json' }
      return { method, bytes: text.length, input: parsed }
    } catch {
      return { method, bytes: text.length, error: 'invalid-json' }
    }
  }

  async function respondHandler(request) {
    const read = await readInput(request)
    if (read.error) {
      diag('respond', { method: read.method, bytes: read.bytes, error: read.error })
      return json({ ok: false, error: read.error }, 400)
    }
    const body = read.input
    const id = typeof body.id === 'string' ? body.id : ''
    const card = pending.get(id)
    if (!card || card.done) {
      diag('respond', { method: read.method, bytes: read.bytes, id, error: 'expired-or-answered' })
      return json({ ok: false, error: 'expired-or-answered' }, 409)
    }
    const selected = cleanText(body.selected, LIMITS.label)
    if (!card.options.some((option) => option.label === selected)) {
      diag('respond', { method: read.method, bytes: read.bytes, id, error: 'invalid-option' })
      return json({ ok: false, error: 'invalid-option' }, 400)
    }
    const custom = cleanText(body.custom, LIMITS.custom)
    if (!answerCard(id, selected, custom)) return json({ ok: false, error: 'expired-or-answered' }, 409)
    diag('respond', { method: read.method, bytes: read.bytes, id, ok: true })
    return json({ ok: true, cardId: id, selected })
  }

  async function dismissHandler(request) {
    const read = await readInput(request)
    if (read.error) {
      diag('dismiss', { method: read.method, bytes: read.bytes, error: read.error })
      return json({ ok: false, error: read.error }, 400)
    }
    const id = typeof read.input.id === 'string' ? read.input.id : ''
    const card = pending.get(id)
    if (!card || card.done) {
      diag('dismiss', { method: read.method, bytes: read.bytes, id, error: 'expired-or-answered' })
      return json({ ok: false, error: 'expired-or-answered' }, 409)
    }
    const waitedSeconds = Math.max(0, Math.round((Date.now() - card.createdAt) / 1000))
    card.settle({
      status: 'dismissed',
      cardId: card.id,
      waitedSeconds,
      timeoutSeconds: card.timeoutSeconds,
      instruction: '用户关闭了选题卡，没有作答。不要在无新指示时反复弹卡；如仍需答复，可稍后重问或请 sec 转告人类。',
    })
    diag('dismiss', { method: read.method, bytes: read.bytes, id, ok: true })
    return json({ ok: true, cardId: id })
  }

  ctx.effect(() => {
    const disposers = [
      ctx.connection.fetch.register({
        path: '/api/topic-card/pending', methods: ['GET'], requestBody: 'buffered', fetch: pendingHandler,
      }),
      ctx.connection.fetch.register({
        path: '/api/topic-card/respond', methods: ['POST', 'GET'], requestBody: 'buffered', fetch: respondHandler,
      }),
      ctx.connection.fetch.register({
        path: '/api/topic-card/dismiss', methods: ['POST', 'GET'], requestBody: 'buffered', fetch: dismissHandler,
      }),
    ]
    return () => {
      for (const dispose of disposers) if (typeof dispose === 'function') dispose()
    }
  }, 'topic-card: routes')

  ctx.effect(() => () => {
    for (const card of [...pending.values()]) {
      try { card.fail(new Error('topic-card plugin unloaded')) } catch {}
    }
  }, 'topic-card: pending cleanup')
}