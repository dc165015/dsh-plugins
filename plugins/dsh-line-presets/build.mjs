/**
 * build.mjs — 生成 cordis.patch.yml：
 *   - 1 个全局行：@dc165015/dsh-line-presets/control（line_replace 工具）
 *   - 8 条线的 preset 行：line-vis / line-eve / line-ind / line-rev / line-dev / line-tdx / line-me / line-sec
 *     每个 preset 的插件表 = 克隆 dsh-flash-presets 的 lean v3.5 插件表（去掉原 persona 行，换成 line-persona 行），
 *     因此工具能力与现役精简预设一致，只是 persona 变成了 D:\股票\学习\<线>\persona.md 的实时读取。
 *
 * 用法：
 *   node build.mjs           生成 cordis.patch.yml
 *   node build.mjs --check   校验现有 cordis.patch.yml 与生成结果一致（不写文件）
 * 模板路径：$FLASH_PRESET_TEMPLATE 或默认 $DSH_PROFILE_DIR/node_modules/dsh-flash-presets/presets/flash-lean-ptc-v3-5.patch.yml
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { homedir } from 'node:os'

const here = dirname(fileURLToPath(import.meta.url))
const out = join(here, 'cordis.patch.yml')

const LINES = [
  { line: 'vis', short: '宏观环境', label: '宏观环境（Vision）', order: 41 },
  { line: 'eve', short: '催化事件', label: '催化事件（Event）', order: 42 },
  { line: 'ind', short: '中观行业', label: '中观行业（Industry）', order: 43 },
  { line: 'rev', short: '个股股评', label: '个股股评（Review）', order: 44 },
  { line: 'dev', short: '交易系统开发', label: '交易系统开发（Develop）', order: 45 },
  { line: 'tdx', short: '通达信接口', label: '通达信接口（Tongdaxin）', order: 46 },
  { line: 'me', short: '交易员替身', label: '交易员替身（Me）', order: 47 },
  { line: 'sec', short: '团队秘书', label: '团队秘书（Secretary）', order: 48 },
]

const profileDir = process.env.DSH_PROFILE_DIR || join(homedir(), '.dsh', 'profiles', 'desktop')
const template = process.env.FLASH_PRESET_TEMPLATE
  || join(profileDir, 'node_modules', 'dsh-flash-presets', 'presets', 'flash-lean-ptc-v3-5.patch.yml')

if (!existsSync(template)) {
  console.error(`[build] 找不到模板：${template}（可用 FLASH_PRESET_TEMPLATE 指定）`)
  process.exit(1)
}

const src = readFileSync(template, 'utf8').split(/\r?\n/)
const pluginsAt = src.findIndex(l => /^\s+plugins:\s*$/.test(l))
if (pluginsAt < 0) {
  console.error('[build] 模板里找不到 plugins:')
  process.exit(1)
}
const firstKept = src.findIndex((l, i) => i > pluginsAt && /^          - id: agent-instructions\s*$/.test(l))
if (firstKept < 0) {
  console.error('[build] 模板里找不到 agent-instructions 行（persona 行之后的第一行）')
  process.exit(1)
}
const tail = src.slice(firstKept).join('\n').replace(/\s+$/, '')
if (tail.includes("name: '@deepseek-ai/dsh-persona'")) {
  console.error('[build] 克隆片段里仍带 persona 行，模板结构变了，请检查')
  process.exit(1)
}

const q = s => "'" + String(s).replaceAll("'", "''") + "'"
const fileOf = line => `D:\\股票\\学习\\${line}\\persona.md`

const parts = []
parts.push('# 由 build.mjs 生成，勿手改。源：dsh-flash-presets/presets/flash-lean-ptc-v3-5.patch.yml')
parts.push('# 八条线的 agent preset（line-<线>）+ 全局 line_replace 工具（line-control）。')
parts.push('- insert:')
parts.push('    - id: line-control')
parts.push("      name: '@dc165015/dsh-line-presets/control'")
parts.push('')

for (const { line, short, label, order } of LINES) {
  parts.push(`    - id: preset-line-${line}`)
  parts.push("      name: '@deepseek-ai/dsh-agent-preset'")
  parts.push('      config:')
  parts.push(`        id: line-${line}`)
  parts.push(`        name: ${q(`线·${line}（${label}）`)}`)
  parts.push(`        description: ${q(`${label}；短身份卡常驻，persona 按需读取 ${fileOf(line)}`)}`)
  parts.push(`        order: ${order}`)
  parts.push('        plugins:')
  parts.push('          - id: line-persona')
  parts.push("            name: '@dc165015/dsh-line-presets'")
  parts.push('            config:')
  parts.push(`              line: ${line}`)
  parts.push(`              label: ${q(`${line} · ${short}`)}`)
  parts.push(`              preset: line-${line}`)
  parts.push(`              file: ${q(fileOf(line))}`)
  parts.push(tail)
  parts.push('')
}

const generated = parts.join('\n') + '\n'

if (process.argv.includes('--check')) {
  const current = existsSync(out) ? readFileSync(out, 'utf8') : ''
  if (current === generated) {
    console.log('[build] cordis.patch.yml 与生成结果一致')
    process.exit(0)
  }
  console.error('[build] cordis.patch.yml 过期，请运行 node build.mjs')
  process.exit(1)
}

writeFileSync(out, generated, 'utf8')
console.log(`[build] 已生成 ${out}（${generated.split('\n').length} 行，模板：${template}）`)
