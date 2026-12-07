// ---------------------------------------------------------------------------
// CLI 命令面：本地落盘边界 / 只上报 session key 地址 / 不静默回退 / 可恢复
// ---------------------------------------------------------------------------
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { privateKeyToAccount } from 'viem/accounts'
import type { Hex } from 'viem'
import {
  ApiError,
  type CreateSessionBody,
  type CreatedSession,
  type DisableResponse,
  type GasEstimate,
  type RelayClient,
  type SessionRow,
  type SessionTemplate,
  type SubmitResult,
} from './api.js'
import {
  createContext,
  runInit,
  runRevoke,
  runSessions,
  runStatus,
  runUpgrade,
  type CommandContext,
} from './commands.js'
import { Keystore } from './keystore.js'

// 测试不依赖环境变量，避免本机 KEEL_API_KEY 干扰「缺少 key」分支
const savedApiKey = process.env.KEEL_API_KEY
delete process.env.KEEL_API_KEY
after(() => {
  if (savedApiKey !== undefined) process.env.KEEL_API_KEY = savedApiKey
})

const L1_KEY = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80' as Hex
const L1_KEY_2 = '0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a' as Hex
const SESSION_KEY = '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d' as Hex
const NOW = 1767225600000
const SESSION_ID = ('0x' + 'ab'.repeat(32)) as Hex
const SMART_ACCOUNT = '0x2222222222222222222222222222222222222222' as const
const USER_OP_HASH = ('0x' + 'cd'.repeat(32)) as Hex
const API_KEY = 'sk_wallet_test'

const TEMPLATE: SessionTemplate = {
  name: 'agent-default',
  chain: 'base',
  token: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
  decimals: 6,
  limits: { perTxUsd: '1', dailyUsd: '20', weeklyUsd: '50', ttlDays: 7, weeklyOnChain: false },
  permissions: [],
  validUntil: '2026-11-08T00:00:00.000Z',
  consent: { required: true },
}

class FakeRelay implements RelayClient {
  calls: Array<{ method: string; args: unknown[] }> = []
  templateError: Error | null = null
  createError: Error | null = null
  submitError: Error | null = null
  disableError: Error | null = null
  revokeError: Error | null = null
  found = true
  draft: DisableResponse['draft'] = { op: { sender: SMART_ACCOUNT, nonce: '0x0' }, userOpHash: USER_OP_HASH }

  count(method: string): number {
    return this.calls.filter((c) => c.method === method).length
  }

  private record(method: string, ...args: unknown[]): void {
    this.calls.push({ method, args })
  }

  async getTemplate(chain: string, name: string): Promise<SessionTemplate> {
    this.record('getTemplate', chain, name)
    if (this.templateError) throw this.templateError
    return { ...TEMPLATE, chain, name }
  }

  async createSession(body: CreateSessionBody): Promise<CreatedSession> {
    this.record('createSession', body)
    if (this.createError) throw this.createError
    return {
      product: body.product,
      accountAddress: SMART_ACCOUNT,
      isDeployed: false,
      isBound: true,
      sessionId: SESSION_ID,
      signer: body.signer as `0x${string}`,
      sessionKey: null,
      keyCustody: 'client',
      validAfter: '0',
      validUntil: TEMPLATE.validUntil,
      permissions: TEMPLATE.permissions,
      slot: 0,
      enableCallData: '0xdeadbeef',
      template: { name: TEMPLATE.name, token: TEMPLATE.token, decimals: TEMPLATE.decimals, limits: TEMPLATE.limits },
    }
  }

  async listSessions(chain: string, product: string, account: string): Promise<SessionRow[]> {
    this.record('listSessions', chain, product, account)
    return []
  }

  async disableSession(body: unknown): Promise<DisableResponse> {
    this.record('disableSession', body)
    if (this.disableError) throw this.disableError
    return { accountAddress: SMART_ACCOUNT, sessionId: SESSION_ID, found: this.found, draft: this.draft }
  }

  async revokeSession(body: unknown): Promise<SubmitResult> {
    this.record('revokeSession', body)
    if (this.revokeError) throw this.revokeError
    return { userOpHash: USER_OP_HASH }
  }

  async estimate(): Promise<GasEstimate> {
    this.record('estimate')
    return { callGasLimit: '0x30d40', verificationGasLimit: '0x7a120', preVerificationGas: '0x13880' }
  }

  async submitUserOp(chain: string, op: Record<string, unknown>, wait: boolean): Promise<SubmitResult> {
    this.record('submitUserOp', chain, op, wait)
    if (this.submitError) throw this.submitError
    return { userOpHash: USER_OP_HASH }
  }
}

const homes: string[] = []

interface Env {
  ks: Keystore
  relay: FakeRelay
  keys: Hex[]
  lines: string[]
  ctx: CommandContext
  output: () => string
}

function makeEnv(): Env {
  const home = mkdtempSync(join(tmpdir(), 'keel-cli-'))
  homes.push(home)
  const ks = new Keystore({ home })
  const relay = new FakeRelay()
  const keys: Hex[] = [L1_KEY, SESSION_KEY]
  const lines: string[] = []
  const ctx = createContext({
    keystore: ks,
    out: (line = '') => lines.push(line),
    now: () => NOW,
    generateKey: () => {
      const k = keys.shift()
      if (!k) throw new Error('测试私钥队列已空')
      return k
    },
    makeClient: () => relay,
    // 注入 enable 构建：测试不触链、不读 RPC
    prepareEnable: async ({ chain, created }) => ({
      chain,
      account: created.accountAddress,
      sessionId: created.sessionId,
      userOpHash: USER_OP_HASH,
      op: { sender: created.accountAddress, callData: created.enableCallData, signature: '0x' + '11'.repeat(65) },
    }),
  })
  return { ks, relay, keys, lines, ctx, output: () => lines.join('\n') }
}

// ---------------------------------------------------------------------------
// init / status
// ---------------------------------------------------------------------------

test('init：私钥只落盘（0600），不进输出', async () => {
  const env = makeEnv()
  assert.equal(await runInit(env.ctx, { apiBase: 'https://keel.test' }), 0)

  const wallet = env.ks.readWallet()
  assert.ok(wallet)
  assert.equal(wallet.address, privateKeyToAccount(L1_KEY).address)
  assert.equal(wallet.chain, 'base')
  assert.equal(env.ks.fileMode(env.ks.walletPath), 0o600)
  assert.ok(!env.output().includes(L1_KEY))
  assert.ok(!env.output().includes(L1_KEY.slice(2)))

  const cfg = env.ks.readConfig()
  assert.equal(cfg?.mode, 'l1')
  assert.equal(cfg?.allowEoaFallback, false)
  assert.equal(cfg?.apiBase, 'https://keel.test')
})

test('init：重复执行返回 2，--force 才换地址', async () => {
  const env = makeEnv()
  assert.equal(await runInit(env.ctx), 0)
  const first = env.ks.readWallet()!.address

  assert.equal(await runInit(env.ctx), 2)
  assert.equal(env.ks.readWallet()!.address, first)

  env.keys[0] = L1_KEY_2
  assert.equal(await runInit(env.ctx, { force: true }), 0)
  assert.equal(env.ks.readWallet()!.address, privateKeyToAccount(L1_KEY_2).address)
})

test('status --json：快照不含私钥，报告 keystore 权限与不回退默认值', async () => {
  const env = makeEnv()
  await runInit(env.ctx)
  env.lines.length = 0

  assert.equal(await runStatus(env.ctx, { json: true }), 0)
  const out = env.output()
  assert.ok(!out.includes(L1_KEY))

  const snap = JSON.parse(out)
  assert.equal(snap.l1.address, privateKeyToAccount(L1_KEY).address)
  assert.equal(snap.l1.keystoreSecure, true)
  assert.equal(snap.l1.keystoreMode, '600')
  assert.equal(snap.l2.mode, 'l1')
  assert.equal(snap.l2.allowEoaFallback, false)
  assert.deepEqual(snap.l2.sessions, [])
})

test('status：没有钱包时返回 1', async () => {
  const env = makeEnv()
  assert.equal(await runStatus(env.ctx), 1)
})

// ---------------------------------------------------------------------------
// upgrade
// ---------------------------------------------------------------------------

test('upgrade：缺少 API key 返回 2，且不产生任何 session', async () => {
  const env = makeEnv()
  await runInit(env.ctx)
  assert.equal(await runUpgrade(env.ctx), 2)
  assert.equal(env.relay.count('createSession'), 0)
  assert.equal(env.ks.listSessions().length, 0)
})

test('upgrade：模板不可用时中止（不退化成无上限 session）', async () => {
  const env = makeEnv()
  await runInit(env.ctx)
  env.relay.templateError = new ApiError('模板不可用', 'TEMPLATE_UNAVAILABLE', 503)

  assert.equal(await runUpgrade(env.ctx, { apiKey: API_KEY }), 1)
  assert.equal(env.relay.count('createSession'), 0)
  assert.equal(env.ks.readConfig()?.mode, 'l1')
  assert.equal(env.ks.listSessions().length, 0)
  assert.match(env.output(), /升级中止/)
})

test('upgrade --no-broadcast：只上报 signer 地址，私钥先落盘', async () => {
  const env = makeEnv()
  await runInit(env.ctx)
  env.lines.length = 0

  assert.equal(await runUpgrade(env.ctx, { apiKey: API_KEY, broadcast: false }), 0)

  const body = env.relay.calls.find((c) => c.method === 'createSession')!.args[0] as CreateSessionBody
  assert.equal(body.signer, privateKeyToAccount(SESSION_KEY).address)
  assert.equal(body.owner, privateKeyToAccount(L1_KEY).address)
  assert.equal(body.template, 'agent-default')
  assert.equal(body.issuedAt, NOW)
  assert.match(body.ownerSignature, /^0x[0-9a-f]{130}$/)
  assert.ok(!JSON.stringify(body).includes(SESSION_KEY.slice(2)), 'session 私钥不得上报')

  const [session] = env.ks.listSessions()
  assert.equal(session.privateKey, SESSION_KEY)
  assert.equal(env.ks.fileMode(env.ks.sessionPath('base', SESSION_ID)), 0o600)

  const cfg = env.ks.readConfig()!
  assert.equal(cfg.mode, 'l2')
  assert.equal(cfg.accountAddress, SMART_ACCOUNT)
  assert.equal(cfg.sessions.length, 1)
  assert.equal(cfg.sessions[0].status, 'pending')

  assert.ok(env.ks.readPendingEnable(), '待上链 op 应已落盘')
  assert.equal(env.relay.count('submitUserOp'), 0)
  assert.ok(!env.output().includes(SESSION_KEY))
})

test('upgrade：广播成功 → session active，pending 清理', async () => {
  const env = makeEnv()
  await runInit(env.ctx)

  assert.equal(await runUpgrade(env.ctx, { apiKey: API_KEY }), 0)
  assert.equal(env.relay.count('submitUserOp'), 1)
  assert.equal(env.ks.readConfig()!.sessions[0].status, 'active')
  assert.equal(env.ks.readPendingEnable(), null)
  assert.equal(env.ks.listSessions().length, 1)
})

test('upgrade：广播失败 → 返回 3，保留 pending 与私钥，可 --resume', async () => {
  const env = makeEnv()
  await runInit(env.ctx)
  env.relay.submitError = new ApiError('insufficient balance', 'INSUFFICIENT_BALANCE', 402)

  assert.equal(await runUpgrade(env.ctx, { apiKey: API_KEY }), 3)
  assert.ok(env.ks.readPendingEnable())
  assert.equal(env.ks.readConfig()!.sessions[0].status, 'pending')
  assert.equal(env.ks.listSessions().length, 1)
  assert.match(env.output(), /--resume/)

  // 充值后续跑：不重复 createSession，直接提交已签名 op
  env.relay.submitError = null
  env.lines.length = 0
  assert.equal(await runUpgrade(env.ctx, { apiKey: API_KEY, resume: true }), 0)
  assert.equal(env.relay.count('createSession'), 1)
  assert.equal(env.relay.count('submitUserOp'), 2)
  assert.equal(env.ks.readConfig()!.sessions[0].status, 'active')
  assert.equal(env.ks.readPendingEnable(), null)
})

test('upgrade：owner 签名被拒时给出明确提示', async () => {
  const env = makeEnv()
  await runInit(env.ctx)
  env.relay.createError = new ApiError('owner signature mismatch', 'UNAUTHORIZED', 401)

  assert.equal(await runUpgrade(env.ctx, { apiKey: API_KEY }), 1)
  assert.match(env.output(), /owner 授权签名被拒绝/)
  assert.equal(env.ks.readConfig()?.mode, 'l1')
})

// ---------------------------------------------------------------------------
// sessions / revoke
// ---------------------------------------------------------------------------

test('sessions --json：本地 key 脱敏', async () => {
  const env = makeEnv()
  await runInit(env.ctx)
  await runUpgrade(env.ctx, { apiKey: API_KEY, broadcast: false })
  env.lines.length = 0

  assert.equal(await runSessions(env.ctx, { json: true }), 0)
  const out = env.output()
  assert.ok(!out.includes(SESSION_KEY))

  const snap = JSON.parse(out)
  assert.equal(snap.local.length, 1)
  assert.equal(snap.local[0].sessionId, SESSION_ID)
  assert.equal('privateKey' in snap.local[0], false)
})

test('revoke：链上撤销 → 删除本地 key，mode 回到 l1', async () => {
  const env = makeEnv()
  await runInit(env.ctx)
  await runUpgrade(env.ctx, { apiKey: API_KEY, broadcast: false })
  env.lines.length = 0

  assert.equal(await runRevoke(env.ctx), 0)

  assert.equal(env.relay.count('disableSession'), 1)
  assert.equal(env.relay.count('revokeSession'), 1)
  const body = env.relay.calls.find((c) => c.method === 'revokeSession')!.args[0] as {
    sessionId: string
    signature: string
    op: Record<string, unknown>
    wait: boolean
  }
  assert.equal(body.sessionId, SESSION_ID)
  assert.match(body.signature, /^0x[0-9a-f]{130}$/)
  assert.equal(body.wait, true)

  assert.deepEqual(env.ks.listSessions(), [])
  const cfg = env.ks.readConfig()!
  assert.equal(cfg.mode, 'l1')
  assert.deepEqual(cfg.sessions, [])
})

test('revoke：撤销失败时不删本地私钥', async () => {
  const env = makeEnv()
  await runInit(env.ctx)
  await runUpgrade(env.ctx, { apiKey: API_KEY, broadcast: false })
  env.relay.revokeError = new Error('bundler unavailable')

  assert.equal(await runRevoke(env.ctx), 1)
  assert.equal(env.ks.listSessions().length, 1)
  assert.equal(env.ks.readConfig()!.mode, 'l2')
})

test('revoke：服务端已无记录时只清理本地', async () => {
  const env = makeEnv()
  await runInit(env.ctx)
  await runUpgrade(env.ctx, { apiKey: API_KEY, broadcast: false })
  env.relay.found = false
  env.relay.draft = null

  assert.equal(await runRevoke(env.ctx), 0)
  assert.equal(env.relay.count('revokeSession'), 0)
  assert.deepEqual(env.ks.listSessions(), [])
  assert.equal(env.ks.readConfig()!.mode, 'l1')
})

test('revoke：mode=l1 时返回 1（无需撤销）', async () => {
  const env = makeEnv()
  await runInit(env.ctx)
  assert.equal(await runRevoke(env.ctx), 1)
})

after(() => {
  // 测试目录由 OS 临时目录托管，这里只保留句柄，避免误删用户 ~/.keel
  homes.length = 0
})
