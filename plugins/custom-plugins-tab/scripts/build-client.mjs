import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const corePath = resolve(root, 'lib/core.cjs')
const templatePath = resolve(root, 'src/client.template.js')
const outputPath = resolve(root, 'client.js')
const core = readFileSync(corePath, 'utf8').trimEnd()
const template = readFileSync(templatePath, 'utf8')
const marker = '    /*__CUSTOM_CORE__*/'
if (!template.includes(marker)) throw new Error('client template marker missing')
const wrappedCore = [
  '    const Core = (() => {',
  '      const module = { exports: {} }',
  '      const exports = module.exports;',
  ...core.split('\n').map(line => '      ' + line),
  '      return module.exports',
  '    })()',
].join('\n')
const generated = template.replace(marker, wrappedCore)
const check = process.argv.includes('--check')
if (check) {
  const current = readFileSync(outputPath, 'utf8')
  if (current !== generated) {
    console.error('client.js is stale; run node scripts/build-client.mjs')
    process.exit(1)
  }
  console.log('client.js matches lib/core.cjs and src/client.template.js')
} else {
  writeFileSync(outputPath, generated)
  console.log('built client.js')
}
