#!/usr/bin/env node
/** Session-tree CLI: same-user file queue to the DSH Host (no port, no token). */
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { join } from 'node:path'

const WAIT_MS = 15000
const POLL_MS = 100

function dshHome() {
  const configured = String(process.env.DSH_HOME || '').trim()
  if (configured) {
    if (configured === '~') return homedir()
    if (configured.startsWith('~/') || configured.startsWith('~\\')) return join(homedir(), configured.slice(2))
    return configured
  }
  return join(homedir(), '.dsh')
}
const root = () => join(dshHome(), 'storages', 'dsh-session-tree')
const inbox = () => join(root(), 'inbox')
const outbox = () => join(root(), 'outbox')

const HELP = [
'session-tree — 管理 DSH 左侧会话树/分组（Host 单写者；经当前用户的 DSH home 队列通信）',
'',
'用法:',
'  session-tree group list [--workspace W]',
'  session-tree group show <groupRef> [--workspace W]',
'  session-tree session find <text> [--workspace W]',
'  session-tree session create [--group G] [--workspace W]',
'  session-tree session rename <sessionId> --title <text> [--workspace W]',
'  session-tree session archive <sessionId> [--stop-activity] [--workspace W]',
'  session-tree session unarchive <sessionId> [--workspace W]',
'  session-tree session move <sessionId> --to <groupRef> [--position first|last|before:<sessionId>|after:<sessionId>] [--workspace W]',
'  session-tree session remove <sessionId> [--workspace W]',
'  session-tree group rename-sessions <groupRef> [--mode affix|sequence] [--prefix P] [--suffix S] [--start N] [--digits N] [--no-recursive] [--include-archived] [--preview] [--workspace W]',
'  session-tree group archive-sessions <groupRef> [--no-recursive] [--stop-activity] [--preview] [--workspace W]',
'  session-tree group unarchive-sessions <groupRef> [--no-recursive] [--preview] [--workspace W]',
'  session-tree --help',
'',
'说明:',
'  --workspace 可用工作区 ID、标题或路径；省略时用当前目录匹配工作区主目录。',
'  groupRef 优先用 Group ID 或完整相对路径（父/子）；唯一名称也可用，重名则报 group_ambiguous。',
'  写命令只接受精确 Session ID；session move 只移入已经存在的分组，默认放到末尾。',
'  Agent 不能创建/删除分组，不能删除会话。移出分组只删除归类，不删会话。',
'  session create 在指定工作区（可指定已有分组）新建真实会话；rename 只改标题；archive 默认拒绝有活动工作的会话，显式 --stop-activity 才停止并归档；unarchive 取消归档并回到原位。',
'  批量按组（默认含子组）执行；archive/unarchive 只作用于未归档/已归档会话；rename 默认跳过已归档，--include-archived 可纳入。affix 加前缀/后缀，sequence 用前缀+序号替换原标题。批量 --preview 只列计划，不写入。',
'  标准输出只写一个 JSON；诊断写 stderr。写操作超时退出非零且结果未知：先重新查询，切勿自动重试。',
''
].join('\n')
function fail(code, message) {
  return { ok: false, error: { code, message } }
}
function emit(value, code) {
  process.stdout.write(JSON.stringify(value) + '\n')
  process.exitCode = code
}

function parseArgs(argv) {
  const positional = []
  const flags = {}
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--help' || arg === '-h') return { help: true }
    if (arg === '--workspace' || arg === '--to' || arg === '--position') {
      const value = argv[++i]
      if (value === undefined || value.startsWith('--')) throw Object.assign(new Error(arg + ' requires a value'), { code: 'invalid_argument' })
      flags[arg.slice(2)] = value
    } else if (arg === '--title' || arg === '--mode' || arg === '--prefix' || arg === '--suffix' || arg === '--start' || arg === '--digits' || arg === '--group') {
      const value = argv[++i]
      if (value === undefined) throw Object.assign(new Error(arg + ' requires a value'), { code: 'invalid_argument' })
      flags[arg.slice(2)] = value
    } else if (arg === '--recursive' || arg === '--no-recursive' || arg === '--include-archived' || arg === '--stop-activity' || arg === '--preview' || arg === '--apply') {
      flags[arg.slice(2)] = true
    } else if (arg.startsWith('--')) throw Object.assign(new Error('unknown option: ' + arg), { code: 'invalid_argument' })
    else positional.push(arg)
  }
  return { positional, flags }
}

function parseCommand(positional, flags) {
  const [scope, action, ...rest] = positional
  if (scope === 'group' && action === 'list' && rest.length === 0) return { method: 'group.list', payload: {} }
  if (scope === 'group' && action === 'show' && rest.length === 1) return { method: 'group.show', payload: { group: rest[0] } }
  if (scope === 'session' && action === 'find' && rest.length >= 1) return { method: 'session.find', payload: { query: rest.join(' ') } }
  if (scope === 'session' && action === 'create' && rest.length === 0) return { method: 'session.create', payload: flags.group !== undefined ? { group: flags.group } : {} }
  if (scope === 'session' && action === 'rename' && rest.length === 1) {
    if (flags.title === undefined) throw Object.assign(new Error('session rename requires --title <text>'), { code: 'invalid_argument' })
    return { method: 'session.rename', payload: { sessionId: rest[0], title: flags.title } }
  }
  if (scope === 'session' && action === 'archive' && rest.length === 1) return { method: 'session.archive', payload: { sessionId: rest[0], ...(flags['stop-activity'] ? { stopActivity: true } : {}) } }
  if (scope === 'session' && action === 'unarchive' && rest.length === 1) return { method: 'session.unarchive', payload: { sessionId: rest[0] } }
  if (scope === 'group' && (action === 'rename-sessions' || action === 'archive-sessions' || action === 'unarchive-sessions') && rest.length === 1) {
    const method = action === 'rename-sessions' ? 'group.batchRename' : action === 'archive-sessions' ? 'group.batchArchive' : 'group.batchUnarchive'
    const payload = { group: rest[0] }
    if (flags['no-recursive'] || flags.recursive) payload.recursive = !flags['no-recursive']
    if (flags['include-archived']) payload.includeArchived = true
    if (flags['stop-activity']) payload.stopActivity = true
    if (flags.preview || flags.apply) payload.apply = !flags.preview
    if (action === 'rename-sessions') {
      for (const key of ['mode', 'prefix', 'suffix']) if (flags[key] !== undefined) payload[key] = flags[key]
      for (const key of ['start', 'digits']) if (flags[key] !== undefined) {
        if (!/^\d+$/.test(String(flags[key]))) throw Object.assign(new Error('--' + key + ' must be a non-negative integer'), { code: 'invalid_argument' })
        payload[key] = Number(flags[key])
      }
    }
    return { method, payload }
  }
  if (scope === 'session' && action === 'move' && rest.length === 1) {
    if (!flags.to) throw Object.assign(new Error('session move requires --to <groupRef>'), { code: 'invalid_argument' })
    const payload = { sessionId: rest[0], group: flags.to }
    if (flags.position !== undefined) payload.position = flags.position
    return { method: 'session.move', payload }
  }
  if (scope === 'session' && action === 'remove' && rest.length === 1) return { method: 'session.remove', payload: { sessionId: rest[0] } }
  throw Object.assign(new Error('unknown or incomplete command; run with --help'), { code: 'invalid_argument' })
}

async function atomicWrite(path, value) {
  const tmp = path + '.' + process.pid + '.' + Math.random().toString(36).slice(2, 8) + '.tmp'
  try { await writeFile(tmp, JSON.stringify(value), { encoding: 'utf8', mode: 0o600 }); await rename(tmp, path) }
  catch (error) { try { await rm(tmp, { force: true }) } catch {} throw error }
}
async function readJson(path) {
  const raw = await readFile(path, 'utf8')
  return JSON.parse(raw)
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms))
async function safeUnlink(path) { try { await rm(path, { force: true }) } catch {} }

async function main() {
  let parsed, command
  try {
    parsed = parseArgs(process.argv.slice(2))
    if (parsed.help) { process.stdout.write(HELP); process.exitCode = 0; return }
    command = parseCommand(parsed.positional, parsed.flags)
  } catch (error) { emit(fail(error.code || 'invalid_argument', error.message), 1); return }
  const payload = { ...command.payload }
  if (parsed.flags.workspace !== undefined) payload.workspace = parsed.flags.workspace
  const requestId = randomUUID().replace(/-/g, '')
  const requestPath = join(inbox(), requestId + '.json')
  const responsePath = join(outbox(), requestId + '.json')
  const envelope = { type: 'session-tree-cli-request', requestId, method: command.method, payload, cwd: process.cwd(), createdAt: Date.now() }
  try {
    await mkdir(inbox(), { recursive: true }); await mkdir(outbox(), { recursive: true })
    await atomicWrite(requestPath, envelope)
  } catch (error) {
    emit(fail('queue_unwritable', 'DSH Host queue is not writable: ' + String(error && error.message || error) + '. Is the DSH desktop host running with session-tree enabled?'), 1)
    return
  }
  const deadline = Date.now() + WAIT_MS
  let response = null
  while (Date.now() < deadline) {
    try {
      const value = await readJson(responsePath)
      if (value && value.type === 'session-tree-cli-response' && value.requestId === requestId && value.result && typeof value.result === 'object') { response = value.result; break }
    } catch (error) { /* not written yet */ }
    await sleep(POLL_MS)
  }
  await safeUnlink(requestPath)
  await safeUnlink(responsePath)
  if (!response) {
    emit(fail('timeout', 'Host did not answer within ' + (WAIT_MS / 1000) + 's. Result is UNKNOWN; the Host may be stopped or the write may have landed. Re-query with group show before doing anything else. Do not auto-retry a write.'), 1)
    return
  }
  emit(response, response.ok === true ? 0 : 1)
}

void main().catch((error) => { emit(fail('cli_error', String(error && error.message || error)), 1) })
