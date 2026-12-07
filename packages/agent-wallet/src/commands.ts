// ---------------------------------------------------------------------------
// agent-wallet 命令实现（init / status / upgrade / sessions / revoke）
//
// 安全边界（A9.10 / A11.5）：
//  - 私钥只写 ~/.keel（0600），不上传、不进日志、不进错误信息
//  - upgrade 只上报 session key 的**地址**；私钥本地生成并本地保存
//  - L1（EOA）始终保留：升级失败可停在 L1，不产生停摆
//  - 有 session key 时只走 L2，不静默回退 EOA（allowEoaFallback 默认 false）
// ---------------------------------------------------------------------------
import { buildOwnerEnableUserOp, keelChainConfig, keelPublicClient } from '@keelcodes/sdk/aa'
import { userOpToRpc } from '@keelcodes/sdk/aa'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import type { Address, Hex, PublicClient } from 'viem'
import { ApiError, RelayApi, type CreatedSession, type RelayClient, type SessionTemplate } from './api.js'
import { consentMessage } from './consent.js'
import {
  DEFAULT_API_BASE,
  isKeelChain,
  Keystore,
  type KeelChain,
  type SessionEntry,
  type SessionKeyFile,
} from './keystore.js'
import { printQr } from './qr.js'

export interface PendingEnable {
  chain: string
  account: Address
  sessionId: Hex
  userOpHash: Hex
  op: Record<string, unknown>
}

export interface CommandContext {
  keystore: Keystore
  out: (line?: string) => void
  /** 毫秒时间戳（测试注入） */
  now: () => number
  makeClient: (opts: { baseUrl: string; apiKey: string }) => RelayClient
  /** 测试注入：私钥生成器 */
  generateKey: () => Hex
  /** 测试注入：enable UserOp 构建（缺省走 RPC + SDK） */
  prepareEnable?: (args: { chain: KeelChain; created: CreatedSession; rpcUrl?: string }) => Promise<PendingEnable>
  /** 覆盖链 RPC（读 nonce / 估 fee） */
  rpcUrl?: string
}

export function createContext(overrides: Partial<CommandContext> & { keystore?: Keystore } = {}): CommandContext {
  const keystore = overrides.keystore ?? new Keystore()
  return {
    keystore,
    out: overrides.out ?? ((line = '') => console.log(line)),
    now: overrides.now ?? (() => Date.now()),
    makeClient:
      overrides.makeClient ??
      ((opts) => new RelayApi({ baseUrl: opts.baseUrl, apiKey: opts.apiKey })),
    generateKey: overrides.generateKey ?? (() => generatePrivateKey()),
    prepareEnable: overrides.prepareEnable,
    rpcUrl: overrides.rpcUrl ?? process.env.KEEL_RPC_URL,
  }
}

const CHAIN_IDS: Record<KeelChain, number> = { base: 8453, bsc: 56, ethereum: 1 }

/** L1 默认链：Base（x402 标准轨 EIP-3009，只需 USDC，不需要原生 gas） */
export const DEFAULT_CHAIN: KeelChain = 'base'
export const DEFAULT_TEMPLATE = 'agent-default'

export interface InitOptions {
  chain?: KeelChain
  product?: string
  apiBase?: string
  force?: boolean
}

export async function runInit(ctx: CommandContext, opts: InitOptions = {}): Promise<number> {
  const ks = ctx.keystore
  const existing = ks.readWallet()
  if (existing && !opts.force) {
    ctx.out(`已存在 L1 钱包：${existing.address}`)
    ctx.out(`keystore: ${ks.walletPath}`)
    ctx.out('如需重新生成，请加 --force（旧地址里的资产不会自动迁移）')
    return 2
  }
  const chain = opts.chain ?? DEFAULT_CHAIN
  if (!isKeelChain(chain)) {
    ctx.out(`不支持的链：${String(chain)}（可选 ${['base', 'bsc', 'ethereum'].join(' / ')}）`)
    return 2
  }
  const product = opts.product ?? 'default'
  const privateKey = ctx.generateKey()
  const account = privateKeyToAccount(privateKey)
  const createdAt = new Date(ctx.now()).toISOString()

  ks.writeWallet({
    version: 1,
    address: account.address,
    privateKey,
    chain,
    product,
    createdAt,
  })
  const prev = ks.readConfig()
  ks.writeConfig({
    ...(prev ?? ks.defaultConfig({ chain, product, apiBase: opts.apiBase })),
    chain,
    product,
    apiBase: opts.apiBase ?? prev?.apiBase ?? DEFAULT_API_BASE,
  })

  ctx.out('Keel agent wallet · L1（本地 EOA）')
  ctx.out('')
  ctx.out(`地址    ${account.address}`)
  ctx.out(`链      ${chain} (chainId ${CHAIN_IDS[chain]})`)
  ctx.out(`keystore ${ks.walletPath}  (权限 ${modeLabel(ks.fileMode(ks.walletPath))})`)
  ctx.out('')
  ctx.out('备份提醒：私钥只存在于上面的 keystore 文件（本机，0600），')
  ctx.out('  丢失无法找回；请复制该文件到离线介质，任何情况下都不要上传或贴到聊天里。')
  ctx.out('')
  ctx.out('充值（L1 免 gas 路径：Base 上只要有 USDC 即可走 x402 standard）')
  ctx.out(`  USDC 收款地址：${account.address}`)
  const uri = `ethereum:${account.address}@${CHAIN_IDS[chain]}`
  ctx.out(`  ${uri}`)
  await printQr(uri, ctx.out)
  ctx.out('')
  ctx.out('MCP 配置片段（私钥不进 MCP 配置）：')
  ctx.out(JSON.stringify(mcpSnippet(opts.apiBase ?? DEFAULT_API_BASE), null, 2))
  ctx.out('')
  ctx.out('下一步：')
  ctx.out('  1) 从交易所提 USDC 到上面的地址（Base 推荐，到账即可付 x402）')
  ctx.out('  2) 需要链上限额时升级到 L2：keel-wallet upgrade --api-key sk_wallet_...')
  ctx.out('')
  ctx.out('资产不足时（从交易所提 USDC 到 Base）：')
  ctx.out('  1) 交易所选择「提现」→ 币种 USDC → 网络 Base（ERC-20 会走主网，手续费高）')
  ctx.out(`  2) 收款地址填 ${account.address}，到账后即可直接支付 x402（无需 ETH gas）`)
  ctx.out('  3) BSC / ETH 同样走 Permit2 标准轨，付款方只签名、不需要原生 gas')
  ctx.out('  4) 仅「verifyOnly 直转」模式才需要自备原生 gas（Base 用 ETH、BSC 用 BNB）')
  return 0
}

export interface StatusOptions {
  json?: boolean
}

export async function runStatus(ctx: CommandContext, opts: StatusOptions = {}): Promise<number> {
  const ks = ctx.keystore
  const wallet = ks.readWallet()
  if (!wallet) {
    ctx.out('未找到 L1 钱包，请先运行：keel-wallet init')
    return 1
  }
  const config = ks.readConfig()
  const localSessions = ks.listSessions()
  const permsOk = ks.isPrivate(ks.walletPath)
  const apiKey = process.env.KEEL_API_KEY ?? config?.apiKey

  const snapshot = {
    l1: {
      address: wallet.address,
      chain: wallet.chain,
      keystore: ks.walletPath,
      keystoreMode: modeLabel(ks.fileMode(ks.walletPath)),
      keystoreSecure: permsOk,
      note: 'L1 直付不受链上限额约束',
    },
    l2: {
      mode: config?.mode ?? 'l1',
      account: config?.accountAddress ?? null,
      allowEoaFallback: config?.allowEoaFallback ?? false,
      sessions: (config?.sessions ?? []).map((s) => ({
        ...s,
        localKey: localSessions.some((l) => l.sessionId === s.sessionId),
      })),
      note: 'L2 的链上限额只对 session key 生效',
    },
    api: { baseUrl: config?.apiBase ?? DEFAULT_API_BASE, configured: !!apiKey },
  }

  if (opts.json) {
    ctx.out(JSON.stringify(snapshot, null, 2))
    return 0
  }

  ctx.out('Keel agent wallet')
  ctx.out('')
  ctx.out(`L1（EOA，本地私钥）`)
  ctx.out(`  address        ${wallet.address}`)
  ctx.out(`  chain          ${wallet.chain}`)
  ctx.out(`  keystore       ${ks.walletPath} (${modeLabel(ks.fileMode(ks.walletPath))})`)
  if (!permsOk) ctx.out('  ⚠ keystore 权限不是 600，请执行：chmod 600 ' + ks.walletPath)
  ctx.out('  note           L1 直付无链上限额')
  ctx.out('')
  ctx.out(`L2（智能账户 + session key）`)
  if (config?.mode === 'l2' && config.accountAddress) {
    ctx.out(`  account        ${config.accountAddress}`)
    ctx.out(`  sessions       ${config.sessions.length}`)
    for (const s of config.sessions) {
      const local = localSessions.some((l) => l.sessionId === s.sessionId)
      ctx.out(
        `    - ${short(s.sessionId)}  ${s.status}  until ${s.validUntil}  key=${local ? 'local' : 'missing'}`,
      )
    }
  } else {
    ctx.out('  未升级（mode=l1）。升级：keel-wallet upgrade --api-key sk_wallet_...')
  }
  ctx.out(`  allowEoaFallback ${snapshot.l2.allowEoaFallback ? 'true（允许显式回退）' : 'false（不回退）'}`)
  ctx.out('')
  ctx.out(`API ${snapshot.api.baseUrl} ${snapshot.api.configured ? '(key set)' : '(no key)'}`)

  if (apiKey && config?.mode === 'l2' && config.accountAddress) {
    try {
      const client = ctx.makeClient({ baseUrl: config.apiBase, apiKey })
      const rows = await client.listSessions(config.chain, config.product, config.accountAddress)
      ctx.out('')
      ctx.out(`服务端 session（链上 isBound=${rows.length ? String(rows[0].isBound) : 'n/a'}）`)
      if (!rows.length) ctx.out('  (空)')
      for (const r of rows) {
        ctx.out(`  - ${short(r.sessionId)}  signer ${short(r.signer)}  until ${r.validUntil}`)
      }
    } catch (e) {
      ctx.out('')
      ctx.out(`⚠ 无法读取服务端 session：${errMessage(e)}`)
    }
  }
  return 0
}

export interface UpgradeOptions {
  chain?: KeelChain
  product?: string
  template?: string
  apiBase?: string
  apiKey?: string
  /** 不广播 enable UserOp（只落盘 + 输出待上链 payload） */
  broadcast?: boolean
  /** 重试上一轮已签名但未广播的 enable UserOp */
  resume?: boolean
  rpcUrl?: string
}

export async function runUpgrade(ctx: CommandContext, opts: UpgradeOptions = {}): Promise<number> {
  const ks = ctx.keystore
  const wallet = ks.readWallet()
  if (!wallet) {
    ctx.out('未找到 L1 钱包，请先运行：keel-wallet init')
    return 1
  }
  const config = ks.readConfig() ?? ks.defaultConfig({ chain: wallet.chain, product: wallet.product })
  const chain = (opts.chain ?? config.chain ?? wallet.chain) as KeelChain
  if (!isKeelChain(chain)) {
    ctx.out(`不支持的链：${String(chain)}`)
    return 2
  }
  const product = opts.product ?? config.product ?? wallet.product ?? 'default'
  const apiBase = opts.apiBase ?? config.apiBase ?? DEFAULT_API_BASE
  const apiKey = opts.apiKey ?? process.env.KEEL_API_KEY ?? config.apiKey
  if (!apiKey) {
    ctx.out('缺少 API key：设置 KEEL_API_KEY=sk_wallet_... 或传 --api-key')
    return 2
  }
  const client = ctx.makeClient({ baseUrl: apiBase, apiKey })
  const ownerAccount = privateKeyToAccount(wallet.privateKey)
  const rpcUrl = opts.rpcUrl ?? ctx.rpcUrl
  const prepare = resolvePrepare(ctx, client, wallet.address, chain, rpcUrl)

  if (opts.resume) return resumeEnable(ctx, client, chain)

  // ① 本地生成 session key：只把地址上报给 relay，私钥不出本机
  const sessionPrivateKey = ctx.generateKey()
  const sessionAccount = privateKeyToAccount(sessionPrivateKey)

  // ② 限额模板（服务端下发金额与有效期，客户端不自行放宽）
  let template: SessionTemplate | null = null
  try {
    template = await client.getTemplate(chain, opts.template ?? DEFAULT_TEMPLATE)
  } catch (e) {
    ctx.out(`⚠ 无法读取限额模板：${errMessage(e)}`)
    ctx.out('  升级中止（不会退化成无上限 session）')
    return 1
  }

  // ③ owner 授权签名（EIP-191，模板模式）
  const issuedAt = ctx.now()
  const ownerSignature = (await ownerAccount.signMessage({
    message: consentMessage({
      owner: wallet.address,
      product,
      chain,
      template: template.name,
      issuedAt,
    }),
  })) as Hex

  // ④ 创建 session（自持：signer 只传地址）
  let created: CreatedSession
  try {
    created = await client.createSession({
      chain,
      product,
      owner: wallet.address,
      signer: sessionAccount.address,
      template: template.name,
      issuedAt,
      ownerSignature,
    })
  } catch (e) {
    ctx.out(`✗ 创建 session 失败：${errMessage(e)}`)
    if (e instanceof ApiError && e.code === 'UNAUTHORIZED') {
      ctx.out('  owner 授权签名被拒绝：请确认 keystore 里的私钥就是该智能账户的 owner')
    }
    return 1
  }

  // ⑤ 先落盘（私钥 + 配置）：广播失败也能 --resume / revoke，L1 始终可用
  const entry: SessionEntry = {
    sessionId: created.sessionId,
    chain,
    account: created.accountAddress,
    signer: sessionAccount.address,
    template: template.name,
    validUntil: created.validUntil,
    status: 'pending',
  }
  ks.writeSession({
    version: 1,
    sessionId: created.sessionId,
    chain,
    product,
    account: created.accountAddress,
    signer: sessionAccount.address,
    privateKey: sessionPrivateKey,
    template: template.name,
    validUntil: created.validUntil,
    createdAt: new Date(ctx.now()).toISOString(),
  })
  const nextConfig = {
    ...config,
    mode: 'l2' as const,
    chain,
    product,
    apiBase,
    apiKey,
    accountAddress: created.accountAddress,
    sessions: [...config.sessions.filter((s) => s.sessionId !== created.sessionId), entry],
  }
  ks.writeConfig(nextConfig)

  ctx.out('L2 智能账户已就绪（EOA 作为 owner，L1 仍可收款与直付）')
  ctx.out(`  account      ${created.accountAddress}`)
  ctx.out(`  sessionId    ${created.sessionId}`)
  ctx.out(`  session key  ${sessionAccount.address}（私钥仅本机）`)
  ctx.out(`  限额         单次 $${template.limits.perTxUsd} / 日 $${template.limits.dailyUsd} / ${template.limits.ttlDays} 天到期`)
  if (template.limits.weeklyOnChain === false) {
    ctx.out('  注           EVM hook 无周窗口，$' + template.limits.weeklyUsd + ' 周额度由「日限额 + 到期」近似')
  }
  ctx.out('')

  if (opts.broadcast === false) {
    const draft = await prepare(created).catch((e: unknown) => {
      ctx.out(`⚠ 构建 enable UserOp 失败：${errMessage(e)}`)
      return null
    })
    if (draft) {
      ks.writePendingEnable(draft)
      ctx.out('已生成待上链 enable UserOp（--no-broadcast）：')
      ctx.out(`  userOpHash ${draft.userOpHash}`)
      ctx.out(`  文件       ${ks.pendingEnablePath}`)
      ctx.out('给智能账户充值原生 gas 后执行：keel-wallet upgrade --resume')
    }
    ctx.out('session 在链上 enable 前不生效；L1 不受影响。')
    return 0
  }

  return broadcastEnable(ctx, client, chain, created, prepare, template)
}

/** enable UserOp 构建器：优先用注入实现（测试不触链），缺省走 RPC + SDK */
function resolvePrepare(
  ctx: CommandContext,
  client: RelayClient,
  owner: Address,
  chain: KeelChain,
  rpcUrl?: string,
): (created: CreatedSession) => Promise<PendingEnable> {
  const injected = ctx.prepareEnable
  if (injected) return (created) => injected({ chain, created, rpcUrl })
  return (created) => prepareEnable(ctx, client, owner, chain, created, rpcUrl)
}

/** 构建 + owner 签名 enable UserOp，返回可提交的 RPC 形态 op */
async function prepareEnable(
  ctx: CommandContext,
  client: RelayClient,
  owner: Address,
  chain: KeelChain,
  created: CreatedSession,
  rpcUrl?: string,
): Promise<PendingEnable> {
  const chainConfig = keelChainConfig(chain)
  const publicClient = keelPublicClient(chain, rpcUrl) as PublicClient
  const fees = await resolveFees(publicClient)
  const slot = created.slot ?? 0
  const baseGas = {
    ...fees,
    callGasLimit: 400_000n,
    verificationGasLimit: 500_000n,
    preVerificationGas: 80_000n,
  }
  const build = (gas: typeof baseGas) =>
    buildOwnerEnableUserOp({
      client: publicClient,
      chainConfig,
      owner,
      account: created.accountAddress,
      enableCallData: created.enableCallData,
      slot,
      deploy: created.isDeployed ? undefined : true,
      gas,
    })
  const probe = await build(baseGas)
  // 经由 relay 的 bundler 估算（与提交同一条链路）
  let gas = baseGas
  try {
    const est = await client.estimate(chain, userOpToRpc(probe.op))
    gas = {
      ...baseGas,
      callGasLimit: est.callGasLimit ? BigInt(est.callGasLimit) : baseGas.callGasLimit,
      verificationGasLimit: est.verificationGasLimit ? BigInt(est.verificationGasLimit) : baseGas.verificationGasLimit,
      preVerificationGas: est.preVerificationGas ? BigInt(est.preVerificationGas) : baseGas.preVerificationGas,
    }
  } catch {
    // 估算失败沿用保守常量：链上仍可能因 gas 不足失败，但不阻断用户先落盘
  }
  const draft = await build(gas)
  const wallet = ctx.keystore.readWallet()
  if (!wallet) throw new Error('keystore wallet missing')
  const ownerAccount = privateKeyToAccount(wallet.privateKey)
  const signature = await ownerAccount.sign({ hash: draft.userOpHash })
  return {
    chain,
    account: created.accountAddress,
    sessionId: created.sessionId,
    userOpHash: draft.userOpHash,
    op: userOpToRpc({ ...draft.op, signature }) as Record<string, unknown>,
  }
}

async function broadcastEnable(
  ctx: CommandContext,
  client: RelayClient,
  chain: KeelChain,
  created: CreatedSession,
  prepare: (created: CreatedSession) => Promise<PendingEnable>,
  template: SessionTemplate,
): Promise<number> {
  let payload: PendingEnable
  try {
    payload = await prepare(created)
  } catch (e) {
    ctx.out(`⚠ 构建 enable UserOp 失败：${errMessage(e)}`)
    ctx.out('session 已落盘但未上链；L1 不受影响，可稍后：keel-wallet upgrade --resume')
    return 3
  }
  ctx.keystore.writePendingEnable(payload)
  try {
    const res = await client.submitUserOp(payload.chain, payload.op, true)
    ctx.keystore.clearPendingEnable()
    markActive(ctx, chain, created.sessionId)
    ctx.out('✓ 链上 enable 已提交')
    ctx.out(`  userOpHash ${res.userOpHash}`)
    ctx.out(`  限额       单次 $${template.limits.perTxUsd} / 日 $${template.limits.dailyUsd} / ${template.limits.ttlDays} 天`)
    ctx.out('')
    ctx.out('切换完成：有 session key 时只走 L2；L1 仍可收款/直付（显式使用）。')
    return 0
  } catch (e) {
    const code = e instanceof ApiError ? e.code : ''
    const status = e instanceof ApiError ? e.status : 0
    ctx.out(`✗ 广播失败：${errMessage(e)}`)
    if (status === 402 || code === 'INSUFFICIENT_BALANCE') {
      ctx.out('  智能账户缺少原生 gas（enable 是账户发起的 UserOp）。')
      ctx.out(`  充值少量原生币到 ${created.accountAddress} 后执行：keel-wallet upgrade --resume`)
    }
    ctx.out('  已签名的 op 已存到 ' + ctx.keystore.pendingEnablePath + '；L1 不受影响。')
    return 3
  }
}

async function resumeEnable(ctx: CommandContext, client: RelayClient, chain: KeelChain): Promise<number> {
  const pending = ctx.keystore.readPendingEnable<{
    chain: string
    account: Address
    sessionId: Hex
    userOpHash: Hex
    op: Record<string, unknown>
  }>()
  if (!pending) {
    ctx.out('没有待上链的 enable UserOp（先执行 keel-wallet upgrade）')
    return 1
  }
  try {
    const res = await client.submitUserOp(pending.chain, pending.op, true)
    ctx.keystore.clearPendingEnable()
    markActive(ctx, chain, pending.sessionId)
    ctx.out('✓ enable 已上链')
    ctx.out(`  userOpHash ${res.userOpHash}`)
    return 0
  } catch (e) {
    ctx.out(`✗ 广播失败：${errMessage(e)}`)
    ctx.out('  pending 文件保留，充值后重试 keel-wallet upgrade --resume')
    return 3
  }
}

export interface SessionsOptions {
  chain?: KeelChain
  json?: boolean
}

export async function runSessions(ctx: CommandContext, opts: SessionsOptions = {}): Promise<number> {
  const ks = ctx.keystore
  const wallet = ks.readWallet()
  if (!wallet) {
    ctx.out('未找到 L1 钱包，请先运行：keel-wallet init')
    return 1
  }
  const config = ks.readConfig()
  const chain = (opts.chain ?? config?.chain ?? wallet.chain) as KeelChain
  const local = ks.listSessions().filter((s) => s.chain === chain)
  const apiKey = process.env.KEEL_API_KEY ?? config?.apiKey

  let remote: Awaited<ReturnType<RelayClient['listSessions']>> = []
  if (apiKey && config?.accountAddress) {
    try {
      const client = ctx.makeClient({ baseUrl: config.apiBase, apiKey })
      remote = await client.listSessions(chain, config.product, config.accountAddress)
    } catch (e) {
      ctx.out(`⚠ 读取服务端 session 失败：${errMessage(e)}`)
    }
  }

  if (opts.json) {
    ctx.out(JSON.stringify({ chain, account: config?.accountAddress ?? null, remote, local: local.map(redactSession) }, null, 2))
    return 0
  }
  ctx.out(`session（chain=${chain}）`)
  if (!remote.length) ctx.out('  服务端：(空)')
  for (const r of remote) {
    const hasKey = local.some((l) => l.sessionId === r.sessionId)
    ctx.out(`  - ${r.sessionId}`)
    ctx.out(`    signer ${r.signer}  key=${hasKey ? 'local' : 'missing'}  until ${r.validUntil}`)
  }
  const remoteIds = new Set(remote.map((r) => r.sessionId))
  const localOnly = local.filter((l) => !remoteIds.has(l.sessionId))
  for (const l of localOnly) {
    ctx.out(`  - ${l.sessionId}（仅本地，服务端无记录：可能已在链上撤销）`)
  }
  if (!remote.length && !local.length) ctx.out('  没有可用的 L2 session；L1 不受影响')
  return 0
}

export interface RevokeOptions {
  sessionId?: string
  chain?: KeelChain
}

export async function runRevoke(ctx: CommandContext, opts: RevokeOptions = {}): Promise<number> {
  const ks = ctx.keystore
  const wallet = ks.readWallet()
  if (!wallet) {
    ctx.out('未找到 L1 钱包，请先运行：keel-wallet init')
    return 1
  }
  const config = ks.readConfig()
  if (!config?.accountAddress) {
    ctx.out('当前没有 L2 账户（mode=l1），无需撤销')
    return 1
  }
  const chain = (opts.chain ?? config.chain) as KeelChain
  const local = ks.listSessions().filter((s) => s.chain === chain)
  const sessionId = opts.sessionId ?? config.sessions.find((s) => s.chain === chain)?.sessionId ?? local[0]?.sessionId
  if (!sessionId) {
    ctx.out('未指定 sessionId，本地也没有该链的 session')
    return 2
  }
  const apiKey = process.env.KEEL_API_KEY ?? config.apiKey
  if (!apiKey) {
    ctx.out('缺少 API key：设置 KEEL_API_KEY=sk_wallet_... 或传 --api-key')
    return 2
  }
  const client = ctx.makeClient({ baseUrl: config.apiBase, apiKey })

  let userOpHash: string | null = null
  try {
    const disabled = await client.disableSession({
      chain,
      product: config.product,
      account: config.accountAddress,
      sessionId,
    })
    if (!disabled.found) {
      ctx.out('服务端没有该 session 记录（可能已撤销）')
    }
    if (disabled.draft) {
      const ownerAccount = privateKeyToAccount(wallet.privateKey)
      const signature = await ownerAccount.sign({ hash: disabled.draft.userOpHash })
      const res = await client.revokeSession({
        chain,
        product: config.product,
        account: config.accountAddress,
        owner: wallet.address,
        sessionId,
        userOpHash: disabled.draft.userOpHash,
        signature,
        op: disabled.draft.op,
        wait: true,
      })
      userOpHash = res.userOpHash
    } else {
      ctx.out('未生成链上撤销 draft（历史 session 或链上已失效），仅清理本地记录')
    }
  } catch (e) {
    ctx.out(`✗ 撤销失败：${errMessage(e)}`)
    ctx.out('  本地 session key 保留（未撤销成功时不应删除）')
    return 1
  }

  ks.deleteSession(chain, sessionId)
  const remaining = config.sessions.filter((s) => s.sessionId !== sessionId)
  ks.writeConfig({
    ...config,
    mode: remaining.some((s) => s.chain === chain) ? 'l2' : 'l1',
    sessions: remaining,
  })
  ctx.out(`✓ 已撤销 session ${sessionId}`)
  if (userOpHash) ctx.out(`  userOpHash ${userOpHash}`)
  ctx.out('  L1（EOA）不受影响，仍可收款与直付')
  return 0
}

// ---------------------------------------------------------------------------
// 内部工具
// ---------------------------------------------------------------------------

function markActive(ctx: CommandContext, chain: KeelChain, sessionId: Hex): void {
  const ks = ctx.keystore
  const config = ks.readConfig()
  if (!config) return
  ks.writeConfig({
    ...config,
    sessions: config.sessions.map((s) =>
      s.sessionId === sessionId ? { ...s, status: 'active' as const } : s,
    ),
  })
}

async function resolveFees(client: PublicClient): Promise<{
  maxFeePerGas: bigint
  maxPriorityFeePerGas: bigint
}> {
  try {
    const f = await client.estimateFeesPerGas()
    return {
      maxFeePerGas: f.maxFeePerGas ?? 1_000_000_000n,
      maxPriorityFeePerGas: f.maxPriorityFeePerGas ?? 1_000_000_000n,
    }
  } catch {
    try {
      const gp = await client.getGasPrice()
      return { maxFeePerGas: gp * 2n, maxPriorityFeePerGas: gp }
    } catch {
      return { maxFeePerGas: 2_000_000_000n, maxPriorityFeePerGas: 1_000_000_000n }
    }
  }
}

function mcpSnippet(apiBase: string): Record<string, unknown> {
  return {
    mcpServers: {
      keel: {
        command: 'npx',
        args: ['-y', '@keelcodes/mcp'],
        env: {
          KEEL_API_BASE: apiBase,
          KEEL_API_KEY: 'sk_wallet_...',
        },
      },
    },
  }
}

function modeLabel(mode: number | null): string {
  return mode === null ? 'missing' : mode === 0o600 ? '600' : `0${mode.toString(8)}`
}

function short(v: string): string {
  return v.length > 16 ? `${v.slice(0, 10)}…${v.slice(-6)}` : v
}

function redactSession(s: SessionKeyFile): Record<string, unknown> {
  const { privateKey: _omit, ...rest } = s
  return rest
}

function errMessage(e: unknown): string {
  if (e instanceof Error) return e.message
  return String(e)
}
