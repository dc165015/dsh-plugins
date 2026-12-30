import { appendFileSync, readFileSync, statSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import os from 'node:os'
import path from 'node:path'

export const name = 'topic-card'
export const inject = ['tools', 'connection']
export const DEFAULT_TIMEOUT_SECONDS = 600
const MAX_OPTIONS = 12
const LIMITS = { proposer: 120, matter: 400, background: 8000, label: 160, description: 800, custom: 1500 }
const MAX_ATTACHMENTS = 12
const MAX_ATTACHMENT_BYTES = 32 * 1024 * 1024
const ATTACHMENT_LIMITS = { path: 4096, name: 160, note: 400 }
const ATTACHMENT_IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.svg', '.avif'])
const ATTACHMENT_TEXT_EXTS = new Set([
  '.txt', '.md', '.markdown', '.json', '.jsonl', '.csv', '.tsv', '.log', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx',
  '.py', '.yml', '.yaml', '.toml', '.ini', '.sh', '.ps1', '.bat', '.html', '.htm', '.css', '.xml', '.sql', '.rst',
])
const ATTACHMENT_MIME = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.bmp': 'image/bmp', '.svg': 'image/svg+xml', '.avif': 'image/avif', '.pdf': 'application/pdf',
  '.json': 'application/json', '.jsonl': 'application/jsonl', '.txt': 'text/plain', '.log': 'text/plain',
  '.md': 'text/markdown', '.markdown': 'text/markdown', '.csv': 'text/csv', '.tsv': 'text/tab-separated-values',
  '.html': 'text/plain', '.htm': 'text/plain', '.word': 'text/plain', '.xml': 'text/plain', '.css': 'text/plain',
  '.js': 'text/plain', '.mjs': 'text/plain', '.cjs': 'text/plain', '.ts': 'text/plain', '.tsx': 'text/plain',
  '.jsx': 'text/plain', '.py': 'text/plain', '.yml': 'text/plain', '.yaml': 'text/plain', '.toml': 'text/plain',
  '.ini': 'text/plain', '.sh': 'text/plain', '.ps1': 'text/plain', '.bat': 'text/plain', '.sql': 'text/plain',
  '.rst': 'text/plain',
}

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

function attachmentExt(name) {
  const base = String(name || '')
  const dot = base.lastIndexOf('.')
  return dot > 0 ? base.slice(dot).toLowerCase() : ''
}

function attachmentKind(name) {
  const ext = attachmentExt(name)
  if (ATTACHMENT_IMAGE_EXTS.has(ext)) return 'image'
  if (ext === '.pdf') return 'pdf'
  if (ATTACHMENT_TEXT_EXTS.has(ext)) return 'text'
  return 'other'
}

function attachmentMime(name) {
  const mime = ATTACHMENT_MIME[attachmentExt(name)] || 'application/octet-stream'
  if (mime.startsWith('text/') || mime.startsWith('application/json')) return mime + '; charset=utf-8'
  return mime
}

/** Validate the attachments (local file paths) listed on a topic card. */
export function normalizeAttachments(input) {
  if (input === undefined || input === null) return []
  if (!Array.isArray(input)) throw new Error('topic_card attachments must be an array')
  if (input.length > MAX_ATTACHMENTS) throw new Error('topic_card accepts at most ' + MAX_ATTACHMENTS + ' attachments')
  const attachments = []
  const seen = new Set()
  for (const raw of input) {
    let given = ''
    let wanted = ''
    let noteInput = ''
    if (typeof raw === 'string') {
      given = raw
    } else if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      given = typeof raw.path === 'string' ? raw.path : ''
      wanted = typeof raw.name === 'string' ? raw.name : ''
      noteInput = typeof raw.note === 'string' ? raw.note : ''
    } else {
      throw new Error('each attachment must be a path string or an object with a path')
    }
    const shown = cleanText(given, ATTACHMENT_LIMITS.path)
    if (!shown) throw new Error('each attachment requires a non-empty path')
    const resolved = path.resolve(shown)
    if (seen.has(resolved)) continue
    let stat
    try { stat = statSync(resolved) } catch { throw new Error('attachment not found: ' + shown) }
    if (!stat.isFile()) throw new Error('attachment is not a regular file: ' + shown)
    seen.add(resolved)
    const base = path.basename(resolved).slice(0, ATTACHMENT_LIMITS.name)
    const name = cleanText(wanted, ATTACHMENT_LIMITS.name) || base
    const note = cleanText(noteInput, ATTACHMENT_LIMITS.note)
    attachments.push({
      path: resolved,
      name,
      size: stat.size,
      kind: attachmentKind(name),
      mime: attachmentMime(name),
      ...(note ? { note } : {}),
    })
  }
  if (attachments.length > MAX_ATTACHMENTS) throw new Error('topic_card accepts at most ' + MAX_ATTACHMENTS + ' attachments')
  return attachments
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
    attachments: (card.attachments || []).map((attachment, index) => ({
      index,
      name: attachment.name,
      size: attachment.size,
      kind: attachment.kind,
      ...(attachment.note ? { note: attachment.note } : {}),
      ...(attachment.path ? { path: attachment.path } : {}),
    })),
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
  /** Recently settled cards stay readable so attachment previews keep working. */
  const recent = new Map()
  const RECENT_TTL_MS = 15 * 60 * 1000
  function retainCard(card) {
    const now = Date.now()
    for (const [key, kept] of recent) if (kept.expiresAt <= now) recent.delete(key)
    recent.set(card.id, { card, expiresAt: now + RECENT_TTL_MS })
    if (recent.size > 40) recent.delete(recent.keys().next().value)
  }

  function createCard(args, signal) {
    const proposer = cleanText(args && args.proposer, LIMITS.proposer)
    const matter = cleanText(args && args.matter, LIMITS.matter)
    const background = cleanText(args && args.background, LIMITS.background)
    if (!proposer) throw new Error('topic_card requires a non-empty proposer')
    if (!matter) throw new Error('topic_card requires a non-empty matter')
    if (!background) throw new Error('topic_card requires a non-empty background')
    const options = normalizeOptions(args && args.options)
    const attachments = normalizeAttachments(args && args.attachments)
    const id = randomUUID()
    const createdAt = Date.now()
    const timeoutMs = Math.max(1, Math.round(timeoutSeconds * 1000))
    const deadlineAt = createdAt + timeoutMs
    return new Promise((resolve, reject) => {
      const card = {
        id, proposer, matter, background, options, attachments, createdAt, deadlineAt, timeoutSeconds,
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
        retainCard(card)
        resolve(result)
      }
      card.fail = (error) => {
        if (card.done) return
        card.done = true
        cleanup()
        retainCard(card)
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
    description: '向人类弹出页内选题卡（签批对话框），显示在 DSH 页面顶层。需要人类签批、拍板或选择时使用。对话框显示出题者、所需批签事项、来龙去脉（可滚动）和选项，默认选中 recommended 的选项，并倒计时 10 分钟。可选用 attachments 把本地文件挂到卡上，人类可在卡内预览（图片、PDF、文本）或下载。返回 answered（含 selected 和可选 custom 补充说明）、dismissed（用户主动关闭、未作答）或 timeout；timeout 表示 10 分钟内未答，此时立即用 group_talk_relay 请 sec 转告人类，超时不等于同意。',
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
        attachments: {
          type: 'array',
          description: '（可选）附件清单，显示在来龙去脉下方，人类可点开在卡内预览或下载。最多 12 个；path 用绝对路径（相对路径按 Host 进程 cwd 解析）；name 缺省取文件名，note 为一句话说明。单文件预览上限 32MB。',
          items: {
            type: 'object',
            additionalProperties: true,
            properties: {
              path: { type: 'string', description: '本地文件路径（建议绝对路径）。' },
              name: { type: 'string', description: '显示给人类看的文件名（可选，缺省取 basename）。' },
              note: { type: 'string', description: '一句说明，例如“来源/版本/看哪一节”（可选）。' },
            },
            required: ['path'],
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

  function lookupCard(id) {
    const live = pending.get(id)
    if (live && !live.done) return live
    const kept = recent.get(id)
    if (kept && kept.expiresAt > Date.now()) return kept.card
    return null
  }

  async function attachmentHandler(request) {
    const params = queryOf(request)
    const card = lookupCard(params.get('card') || '')
    if (!card) return json({ ok: false, error: 'expired-or-answered' }, 404)
    const index = Number(params.get('index'))
    const attachment = Number.isInteger(index) && index >= 0 && card.attachments ? card.attachments[index] : null
    if (!attachment) return json({ ok: false, error: 'invalid-attachment' }, 404)
    let stat
    try { stat = statSync(attachment.path) } catch { return json({ ok: false, error: 'attachment-missing' }, 404) }
    if (!stat.isFile()) return json({ ok: false, error: 'attachment-missing' }, 404)
    if (stat.size > MAX_ATTACHMENT_BYTES) {
      return json({ ok: false, error: 'attachment-too-large', size: stat.size, limit: MAX_ATTACHMENT_BYTES }, 413)
    }
    let bytes
    try { bytes = readFileSync(attachment.path) } catch { return json({ ok: false, error: 'attachment-unreadable' }, 500) }
    return new Response(bytes, {
      status: 200,
      headers: {
        'content-type': attachment.mime,
        'content-length': String(bytes.length),
        'content-disposition': "inline; filename*=UTF-8''" + encodeURIComponent(attachment.name),
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      },
    })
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
      ctx.connection.fetch.register({
        path: '/api/topic-card/attachment', methods: ['GET'], requestBody: 'buffered', fetch: attachmentHandler,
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
    recent.clear()
  }, 'topic-card: pending cleanup')
}