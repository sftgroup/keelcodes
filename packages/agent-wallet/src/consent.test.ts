// ---------------------------------------------------------------------------
// owner 授权文本：逐字符钉死（relay / web / SDK 任一端的改动都必须同步）
// ---------------------------------------------------------------------------
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { consentMessage } from './consent.js'

const owner = '0x1111111111111111111111111111111111111111'
const issuedAt = 1767225600000

test('模板模式：文本与服务端 sessionConsentMessage 一致', () => {
  const msg = consentMessage({ owner, product: 'default', chain: 'base', template: 'agent-default', issuedAt })
  assert.equal(
    msg,
    [
      'Keel session consent v1',
      'owner: 0x1111111111111111111111111111111111111111',
      'product: default',
      'chain: base',
      'template: agent-default',
      'issuedAt: 1767225600000',
    ].join('\n'),
  )
})

test('模板模式不含 validUntil / permissions 行', () => {
  const msg = consentMessage({ owner, product: 'default', chain: 'bsc', template: 'agent-default', issuedAt })
  assert.ok(!msg.includes('validUntil'))
  assert.ok(!msg.includes('permissions'))
})

test('permissions 模式：键排序、bigint 转字符串、undefined 丢弃', () => {
  const msg = consentMessage({
    owner: '0xABCDEF1111111111111111111111111111111111',
    product: 'default',
    chain: 'base',
    validUntil: 1800000000,
    issuedAt,
    permissions: [
      {
        targets: ['0x2222222222222222222222222222222222222222'],
        selectors: ['0x095ea7b3'],
        countLimit: 10,
        dailyLimit: 20000000n,
        valueLimit: undefined,
      },
    ],
  })
  assert.equal(
    msg,
    [
      'Keel session consent v1',
      'owner: 0xabcdef1111111111111111111111111111111111',
      'product: default',
      'chain: base',
      'validAfter: 0',
      'validUntil: 1800000000',
      'issuedAt: 1767225600000',
      'permissions: [{"countLimit":10,"dailyLimit":"20000000","selectors":["0x095ea7b3"],"targets":["0x2222222222222222222222222222222222222222"]}]',
    ].join('\n'),
  )
})

test('owner 一律小写（大小写不同不产生两份签名）', () => {
  const a = consentMessage({ owner: '0xAABBCC1111111111111111111111111111111111', product: 'p', chain: 'base', template: 't', issuedAt })
  const b = consentMessage({ owner: '0xaabbcc1111111111111111111111111111111111', product: 'p', chain: 'base', template: 't', issuedAt })
  assert.equal(a, b)
})

test('字段顺序变化不影响文本（由函数固定）', () => {
  const t1 = consentMessage({ issuedAt, template: 'agent-default', chain: 'base', product: 'default', owner })
  const t2 = consentMessage({ owner, product: 'default', chain: 'base', template: 'agent-default', issuedAt })
  assert.equal(t1, t2)
})
