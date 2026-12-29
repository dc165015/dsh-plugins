import assert from 'node:assert/strict'
import test from 'node:test'

import { join } from 'node:path'

import { DEFAULTS, resolveConfig } from '../lib/config.js'

test('member queue jumps are allowed unless the deployment switches them off', () => {
  process.env.DSH_HOME = '/tmp/group-talk-l-config-home'
  try {
    assert.equal(resolveConfig({}).serialAgentJump, true)
    assert.equal(DEFAULTS.serialAgentJump, true)
    assert.equal(resolveConfig({ serialAgentJump: false }).serialAgentJump, false)
    assert.equal(resolveConfig({ serialAgentJump: true }).serialAgentJump, true)
  } finally {
    delete process.env.DSH_HOME
  }
})

test('credential scanning is off by default and only an explicit true enables it', () => {
  process.env.DSH_HOME = '/tmp/group-talk-l-config-home'
  try {
    assert.equal(DEFAULTS.secretScan, false)
    assert.equal(resolveConfig({}).secretScan, false)
    assert.equal(resolveConfig({ secretScan: true }).secretScan, true)
    assert.equal(resolveConfig({ secretScan: 'yes' }).secretScan, false)
  } finally {
    delete process.env.DSH_HOME
  }
})

test('conservative guard defaults and explicit overrides resolve', () => {
  process.env.DSH_HOME = '/tmp/group-talk-l-config-home'
  try {
    const defaults = resolveConfig({})
    assert.equal(defaults.maxRecipientsPerSend, DEFAULTS.maxRecipientsPerSend)
    assert.equal(defaults.maxMessageChars, 2000)
    assert.equal(defaults.sendCooldownMs, 3000)
    assert.equal(defaults.dailyEstimatedTokensPerGroup, 120000)
    assert.equal(defaults.policyRecentMessages, 1)
    assert.equal(defaults.policyMaxChars, 1200)
    assert.equal(defaults.deliveryMode, 'queue')
    assert.equal(defaults.burstWindowMs, 60000)
    assert.equal(defaults.maxDeliveriesPerTargetPerBurst, 6)
    assert.equal(defaults.dailyMessagesPerHost, 300)
    assert.equal(defaults.allowAgentCreate, true)
    assert.equal(defaults.allowAgentInvite, true)
    assert.equal(defaults.allowAgentManage, true)
    assert.equal(defaults.allowAgentDelegate, false)
    assert.equal(defaults.allowAgentNote, true)
    assert.equal(defaults.humanBypassTargetCaps, true)
    assert.equal(defaults.delegationTimeoutMs, 120000)
    assert.equal(defaults.maxDelegationsPerDay, 3)
    assert.equal(defaults.maxReadsPerAgentPerMinute, 20)
    assert.equal(defaults.replyNudgeAfterMs, 120000)
    assert.equal(defaults.pendingTimeoutMs, 120000)
    assert.equal(defaults.dataFile, join('/tmp/group-talk-l-config-home', 'group-talk-l', 'groups.json'))
    const raised = resolveConfig({ maxRecipientsPerSend: 9, maxMessageChars: 5000, sendCooldownMs: 0, deliveryMode: 'queue' })
    assert.equal(raised.maxRecipientsPerSend, 9)
    assert.equal(raised.maxMessageChars, 5000)
    assert.equal(raised.sendCooldownMs, 0)
    assert.equal(raised.deliveryMode, 'queue')
  } finally {
    delete process.env.DSH_HOME
  }
})

test('invalid limits fall back and are reported', () => {
  const warnings = []
  const config = resolveConfig({ maxRecipientsPerSend: 'many', historyLimit: 'many', dailyMessagesPerSender: -1 }, (message) => warnings.push(message))
  assert.equal(config.maxRecipientsPerSend, DEFAULTS.maxRecipientsPerSend)
  assert.equal(config.historyLimit, DEFAULTS.historyLimit)
  assert.equal(config.dailyMessagesPerSender, DEFAULTS.dailyMessagesPerSender)
  assert.equal(warnings.length, 3)
})

test('historyLimit accepts 0 as unlimited, and rejects anything outside 0..50000', () => {
  assert.equal(DEFAULTS.historyLimit, 5000)
  const unlimited = resolveConfig({ historyLimit: 0 })
  assert.equal(unlimited.historyLimit, 0, '0 is a valid value, not a fallback')
  assert.equal(resolveConfig({ historyLimit: '0' }).historyLimit, 0, 'a quoted zero is accepted too')
  assert.equal(resolveConfig({ historyLimit: 50000 }).historyLimit, 50000, 'the upper bound works')

  const warnings = []
  const negative = resolveConfig({ historyLimit: -1 }, (message) => warnings.push(message))
  assert.equal(negative.historyLimit, DEFAULTS.historyLimit)
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /historyLimit=-1 is outside 0\.\.50000; using \d+/u)

  const warningsHigh = []
  assert.equal(resolveConfig({ historyLimit: 50001 }, (message) => warningsHigh.push(message)).historyLimit, DEFAULTS.historyLimit)
  assert.equal(warningsHigh.length, 1)
})

test('group and fan-out ceilings default to unlimited while explicit caps still work (2.7.0)', () => {
  assert.equal(DEFAULTS.maxGroupsPerSession, 0, 'no per-member room ceiling by default')
  assert.equal(DEFAULTS.maxGroupsTotal, 0, 'no Host-wide room ceiling by default')
  assert.equal(DEFAULTS.maxRecipientsPerSend, 0, 'no per-send fan-out ceiling by default')
  assert.equal(DEFAULTS.maxBroadcastRecipients, 0, 'no broadcast recipient ceiling by default')
  assert.equal(DEFAULTS.uiMessageLimit, 100, 'rooms show the latest 100 messages by default')

  const defaults = resolveConfig({})
  assert.equal(defaults.maxGroupsPerSession, 0)
  assert.equal(defaults.maxGroupsTotal, 0)
  assert.equal(defaults.maxRecipientsPerSend, 0)
  assert.equal(defaults.maxBroadcastRecipients, 0)
  assert.equal(defaults.uiMessageLimit, 100)

  const explicit = resolveConfig({ maxGroupsPerSession: 3, maxGroupsTotal: 40, maxRecipientsPerSend: 5, maxBroadcastRecipients: 8, uiMessageLimit: 20 })
  assert.equal(explicit.maxGroupsPerSession, 3)
  assert.equal(explicit.maxGroupsTotal, 40)
  assert.equal(explicit.maxRecipientsPerSend, 5)
  assert.equal(explicit.maxBroadcastRecipients, 8)
  assert.equal(explicit.uiMessageLimit, 20)
})
