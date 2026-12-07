// ---------------------------------------------------------------------------
// 本地 keystore：目录 0700 / 文件 0600 / 原子写 / 读写语义
// ---------------------------------------------------------------------------
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { Keystore, type SessionKeyFile, type WalletFile } from './keystore.js'

const homes: string[] = []

function fresh(): Keystore {
  const home = mkdtempSync(join(tmpdir(), 'keel-ks-'))
  homes.push(home)
  return new Keystore({ home })
}

after(() => {
  for (const h of homes) {
    try {
      chmodSync(h, 0o700)
      for (const name of readdirSync(h)) {
        try {
          chmodSync(join(h, name), 0o700)
        } catch {
          /* ignore */
        }
      }
    } catch {
      /* ignore */
    }
  }
})

const wallet: WalletFile = {
  version: 1,
  address: '0x1111111111111111111111111111111111111111',
  privateKey: '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d',
  chain: 'base',
  product: 'default',
  createdAt: '2026-11-01T00:00:00.000Z',
}

test('写入钱包：目录 0700、文件 0600', () => {
  const ks = fresh()
  ks.writeWallet(wallet)

  assert.equal(statSync(ks.home).mode & 0o777, 0o700)
  assert.equal(statSync(ks.sessionsDir).mode & 0o777, 0o700)
  assert.equal(statSync(ks.walletPath).mode & 0o777, 0o600)
  assert.equal(ks.fileMode(ks.walletPath), 0o600)
  assert.equal(ks.isPrivate(ks.walletPath), true)
})

test('ensure() 纠正过宽权限（0755 → 0700）', () => {
  const ks = fresh()
  chmodSync(ks.home, 0o755)
  ks.ensure()
  assert.equal(statSync(ks.home).mode & 0o777, 0o700)
  assert.equal(statSync(ks.sessionsDir).mode & 0o777, 0o700)
})

test('读取往返 + 覆盖写不留下临时文件', () => {
  const ks = fresh()
  ks.writeWallet(wallet)
  ks.writeWallet({ ...wallet, product: 'other' })

  assert.equal(ks.readWallet()?.product, 'other')
  assert.equal(statSync(ks.walletPath).mode & 0o777, 0o600)
  const leftovers = readdirSync(ks.home).filter((n) => n.endsWith('.tmp'))
  assert.deepEqual(leftovers, [])
})

test('缺省配置：mode=l1、allowEoaFallback=false', () => {
  const ks = fresh()
  const cfg = ks.defaultConfig({ chain: 'base', product: 'default' })
  assert.equal(cfg.mode, 'l1')
  assert.equal(cfg.allowEoaFallback, false)
  assert.deepEqual(cfg.sessions, [])
  assert.equal(cfg.apiBase, 'https://keel.codes')
})

test('session 写入 / 列举 / 删除', () => {
  const ks = fresh()
  const session: SessionKeyFile = {
    version: 1,
    sessionId: '0x' + 'ab'.repeat(32),
    chain: 'base',
    product: 'default',
    account: '0x2222222222222222222222222222222222222222',
    signer: '0x3333333333333333333333333333333333333333',
    privateKey: '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d',
    template: 'agent-default',
    validUntil: '2026-11-08T00:00:00.000Z',
    createdAt: '2026-11-01T00:00:00.000Z',
  }
  ks.writeSession(session)
  assert.equal(statSync(ks.sessionPath('base', session.sessionId)).mode & 0o777, 0o600)
  assert.deepEqual(ks.listSessions().map((s) => s.sessionId), [session.sessionId])
  assert.equal(ks.deleteSession('base', session.sessionId), true)
  assert.equal(ks.deleteSession('base', session.sessionId), false)
  assert.deepEqual(ks.listSessions(), [])
})

test('pending-enable 写入 / 读取 / 清除', () => {
  const ks = fresh()
  assert.equal(ks.readPendingEnable(), null)
  ks.writePendingEnable({ chain: 'base', userOpHash: '0x' + '11'.repeat(32) })
  assert.equal(ks.readPendingEnable<{ chain: string }>()?.chain, 'base')
  assert.equal(statSync(ks.pendingEnablePath).mode & 0o777, 0o600)
  ks.clearPendingEnable()
  assert.equal(existsSync(ks.pendingEnablePath), false)
})

test('损坏的 JSON 不会让 CLI 崩溃（返回 null）', () => {
  const ks = fresh()
  ks.ensure()
  writeFileSync(ks.configPath, '{not json')
  assert.equal(ks.readConfig(), null)
})

test('keystore 内容只有本机可见（0600 且不写用户目录以外路径）', () => {
  const ks = fresh()
  ks.writeWallet(wallet)
  const raw = readFileSync(ks.walletPath, 'utf8')
  assert.match(raw, /"privateKey"/)
  assert.equal(statSync(ks.walletPath).mode & 0o777, 0o600)
  assert.ok(ks.walletPath.startsWith(ks.home))
})
