// MPC Solana MCP 工具注册回归：确保工具清单与 action 分发同时存在（不触网）。
import test from 'node:test'
import assert from 'node:assert/strict'

import { TOOLS } from '../dist/tools/index.js'

const byName = new Map(TOOLS.map((t) => [t.name, t]))

test('MPC Solana 工具已注册并路由到对应 action', () => {
  const expected = [
    ['wallet_mpc_solana_sign', 'mpc_solana_sign'],
    ['wallet_mpc_solana_send', 'mpc_solana_send'],
    ['wallet_mpc_solana_balance', 'mpc_solana_balance'],
  ]
  for (const [name, action] of expected) {
    const t = byName.get(name)
    assert.ok(t, `${name} 未注册`)
    assert.equal(t.module, 'wallet')
    assert.equal(t.action, action)
    assert.ok(t.schema.token, `${name} 必须要求 token`)
  }
})

test('wallet_mpc_register 支持 curve=ed25519（Solana）', () => {
  const t = byName.get('wallet_mpc_register')
  assert.ok(t, 'wallet_mpc_register 未注册')
  assert.equal(t.schema.curve?.safeParse('ed25519').success, true)
  assert.equal(t.schema.curve?.safeParse('secp256k1').success, true)
  assert.equal(t.schema.curve?.safeParse('rsa').success, false)
})

test('wallet_mpc_solana_send 的 wait 为可选布尔', () => {
  const t = byName.get('wallet_mpc_solana_send')
  assert.ok(t, 'wallet_mpc_solana_send 未注册')
  assert.equal(t.schema.wait?.safeParse(undefined).success, true)
  assert.equal(t.schema.wait?.safeParse(true).success, true)
  assert.equal(t.schema.wait?.safeParse('yes').success, false)
})
