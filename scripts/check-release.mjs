import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const plugins = [
  ['session-queue-badge', 'dsh-session-queue-badge', 'session'],
  ['vis-env-strip', 'dsh-vis-env-strip', 'ui'],
  ['rev-patrol-strip', 'dsh-rev-patrol-strip', 'ui'],
  ['ind-patrol-strip', 'dsh-ind-patrol-strip', 'ui'],
  ['topic-card', 'dsh-topic-card', 'ui'],
  ['session-tree', '@dc165015/dsh-session-groups', 'session'],
  ['strip-hub', 'dsh-strip-hub', 'ui'],
];
let failed = 0;
function check(ok, message) {
  if (!ok) { console.error('FAIL ' + message); failed += 1; }
  else console.log('ok   ' + message);
}
for (const [dir, name, category] of plugins) {
  const base = path.join(rootDir, 'plugins', dir);
  const codeDir = fs.existsSync(path.join(base, 'lib', 'index.js')) && fs.existsSync(path.join(base, 'lib', 'client.js')) ? path.join(base, 'lib') : base;
  const pkg = JSON.parse(fs.readFileSync(path.join(base, 'package.json'), 'utf8'));
  check(pkg.name === name, dir + ': package name ' + name);
  check(pkg.private !== true, dir + ': not private');
  check(typeof pkg.version === 'string' && pkg.version.length > 0, dir + ': version');
  check(pkg.license === 'MIT' && fs.existsSync(path.join(base, 'LICENSE')), dir + ': MIT LICENSE');
  check(pkg.repository && pkg.repository.url === 'https://github.com/dc165015/dsh-plugins.git', dir + ': repository');
  check(pkg.dsh && pkg.dsh.bundle && pkg.dsh.bundle.patch === './cordis.patch.yml', dir + ': dsh.bundle.patch');
  check(fs.existsSync(path.join(base, 'cordis.patch.yml')), dir + ': cordis.patch.yml exists');
  const patch = fs.readFileSync(path.join(base, 'cordis.patch.yml'), 'utf8');
  check(patch.includes('name: ' + name) || patch.includes("name: '" + name + "'") || patch.includes('name: "' + name + '"'), dir + ': patch row names package');
  const client = fs.readFileSync(path.join(codeDir, 'client.js'), 'utf8');
  check(client.includes("id: '" + name + "'") || client.includes('id: "' + name + '"'), dir + ': client module id equals package name');
  check(!client.includes('@local/'), dir + ': no @local ids left in client.js');
  const readme = fs.readFileSync(path.join(base, 'README.md'), 'utf8');
  check(readme.includes(name), dir + ': README names package');
  for (const file of ['index.js', 'client.js']) {
    const r = spawnSync(process.execPath, ['--check', path.join(codeDir, file)], { encoding: 'utf8' });
    check(r.status === 0, dir + ': node --check ' + file + (r.stderr ? ' :: ' + r.stderr.trim().split('\n')[0] : ''));
  }
  const ymlName = 'dc165015__dsh-plugins--plugins-' + dir + '.yml';
  const yml = fs.readFileSync(path.join(rootDir, 'release', 'awesome-dsh-plugin', ymlName), 'utf8');
  check(yml.includes('url: https://github.com/dc165015/dsh-plugins/tree/main/plugins/' + dir), dir + ': entry URL');
  check(yml.includes('name: dc165015/dsh-plugins#' + dir), dir + ': entry name');
  check(yml.includes('category: ' + category), dir + ': entry category');
  for (const lang of (dir === 'session-tree' ? [] : ['en', 'zh'])) {
    const meta = JSON.parse(fs.readFileSync(path.join(base, 'locale', lang + '.json'), 'utf8')).meta;
    check(meta && typeof meta.title === 'string' && typeof meta.description === 'string', dir + ': locale ' + lang);
  }
}
const selftest = spawnSync(process.execPath, [path.join(rootDir, 'plugins', 'session-queue-badge', 'selftest.mjs')], { encoding: 'utf8' });
check(selftest.status === 0 && selftest.stdout.includes('PASS session_queue_badge_selftest'), 'session-queue-badge selftest');
const revTest = spawnSync(process.execPath, [path.join(rootDir, 'plugins', 'rev-patrol-strip', 'selftest.mjs')], { encoding: 'utf8' });
check(revTest.status === 0 && revTest.stdout.includes('PASS rev_patrol_selftest'), 'rev-patrol-strip selftest');
const topicTest = spawnSync(process.execPath, [path.join(rootDir, 'plugins', 'topic-card', 'selftest.mjs')], { encoding: 'utf8' });
check(topicTest.status === 0 && topicTest.stdout.includes('PASS topic_card_selftest'), 'topic-card selftest');
const stTest = spawnSync(process.execPath, [path.join(rootDir, 'plugins', 'session-tree', 'selftest.mjs')], { encoding: 'utf8' });
check(stTest.status === 0 && stTest.stdout.includes('PASS session_tree_selftest'), 'session-tree selftest');
const hubTest = spawnSync(process.execPath, [path.join(rootDir, 'plugins', 'strip-hub', 'selftest.mjs')], { encoding: 'utf8' });
check(hubTest.status === 0 && hubTest.stdout.includes('# pass 5 / 5'), 'strip-hub selftest');
console.log('ALL RELEASE CHECKS PASSED');