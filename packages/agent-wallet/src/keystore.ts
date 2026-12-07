// ---------------------------------------------------------------------------
// 本地 keystore（~/.keel）
//
// 边界（A11.5）：私钥只在本机；目录 0700、文件 0600；不上传、不进日志。
//  - wallet.json          L1 EOA（owner）私钥
//  - config.json          链 / API / 模式（l1|l2）/ 已登记 session
//  - sessions/*.json      L2 session key（自持，relay 只见过地址）
//  - pending-enable.json  已创建但尚未上链的 enable UserOp
// ---------------------------------------------------------------------------
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Address, Hex } from 'viem'

export type KeelChain = 'base' | 'bsc' | 'ethereum'

export const KEEL_CHAINS: readonly KeelChain[] = ['base', 'bsc', 'ethereum']

export const DEFAULT_API_BASE = 'https://keel.codes'

export function isKeelChain(v: unknown): v is KeelChain {
  return typeof v === 'string' && (KEEL_CHAINS as readonly string[]).includes(v)
}

export interface WalletFile {
  version: 1
  address: Address
  privateKey: Hex
  chain: KeelChain
  product: string
  createdAt: string
}

export interface SessionKeyFile {
  version: 1
  sessionId: Hex
  chain: KeelChain
  product: string
  account: Address
  signer: Address
  privateKey: Hex
  template?: string
  validUntil: string
  createdAt: string
}

export interface SessionEntry {
  sessionId: Hex
  chain: KeelChain
  account: Address
  signer: Address
  template?: string
  validUntil: string
  /** pending = 已创建、链上尚未 enable；active = enable 已上链 */
  status: 'pending' | 'active'
}

export interface ConfigFile {
  version: 1
  apiBase: string
  chain: KeelChain
  product: string
  mode: 'l1' | 'l2'
  accountAddress?: Address
  apiKey?: string
  /** A9.9：默认不允许静默回退到 EOA，必须显式开启或单次请求指定 */
  allowEoaFallback: boolean
  sessions: SessionEntry[]
}

export interface KeystoreOptions {
  /** 覆盖 ~/.keel（测试用临时目录） */
  home?: string
}

export class Keystore {
  readonly home: string

  constructor(opts: KeystoreOptions = {}) {
    this.home = opts.home ?? process.env.KEEL_HOME ?? join(homedir(), '.keel')
  }

  get walletPath(): string {
    return join(this.home, 'wallet.json')
  }

  get configPath(): string {
    return join(this.home, 'config.json')
  }

  get sessionsDir(): string {
    return join(this.home, 'sessions')
  }

  get pendingEnablePath(): string {
    return join(this.home, 'pending-enable.json')
  }

  sessionPath(chain: KeelChain, sessionId: string): string {
    return join(this.sessionsDir, `${chain}-${sessionId}.json`)
  }

  /** 建目录（0700）；已存在则纠正权限 */
  ensure(): void {
    mkdirSync(this.home, { recursive: true, mode: 0o700 })
    chmodSync(this.home, 0o700)
    mkdirSync(this.sessionsDir, { recursive: true, mode: 0o700 })
    chmodSync(this.sessionsDir, 0o700)
  }

  readWallet(): WalletFile | null {
    return this.readJson<WalletFile>(this.walletPath)
  }

  writeWallet(wallet: WalletFile): void {
    this.writeJson(this.walletPath, wallet)
  }

  readConfig(): ConfigFile | null {
    return this.readJson<ConfigFile>(this.configPath)
  }

  writeConfig(config: ConfigFile): void {
    this.writeJson(this.configPath, config)
  }

  /** 缺省配置（首次 init 时写入） */
  defaultConfig(params: { chain: KeelChain; product: string; apiBase?: string }): ConfigFile {
    return {
      version: 1,
      apiBase: params.apiBase ?? DEFAULT_API_BASE,
      chain: params.chain,
      product: params.product,
      mode: 'l1',
      allowEoaFallback: false,
      sessions: [],
    }
  }

  writeSession(session: SessionKeyFile): void {
    this.writeJson(this.sessionPath(session.chain, session.sessionId), session)
  }

  readSession(chain: KeelChain, sessionId: string): SessionKeyFile | null {
    return this.readJson<SessionKeyFile>(this.sessionPath(chain, sessionId))
  }

  listSessions(): SessionKeyFile[] {
    if (!existsSync(this.sessionsDir)) return []
    const out: SessionKeyFile[] = []
    for (const name of readdirSync(this.sessionsDir)) {
      if (!name.endsWith('.json')) continue
      const s = this.readJson<SessionKeyFile>(join(this.sessionsDir, name))
      if (s && s.sessionId) out.push(s)
    }
    return out
  }

  deleteSession(chain: KeelChain, sessionId: string): boolean {
    const p = this.sessionPath(chain, sessionId)
    if (!existsSync(p)) return false
    unlinkSync(p)
    return true
  }

  readPendingEnable<T = Record<string, unknown>>(): T | null {
    return this.readJson<T>(this.pendingEnablePath)
  }

  writePendingEnable(data: unknown): void {
    this.writeJson(this.pendingEnablePath, data)
  }

  clearPendingEnable(): void {
    if (existsSync(this.pendingEnablePath)) unlinkSync(this.pendingEnablePath)
  }

  /** 文件权限（八进制低 12 位）；文件不存在返回 null */
  fileMode(path: string): number | null {
    if (!existsSync(path)) return null
    return statSync(path).mode & 0o777
  }

  /** 私钥文件是否 0600（诊断用；不读取内容） */
  isPrivate(path: string): boolean {
    return this.fileMode(path) === 0o600
  }

  /** 原子写：临时文件 0600 → rename（避免半截文件，且权限不受 umask 影响） */
  private writeJson(path: string, data: unknown): void {
    this.ensure()
    const tmp = `${path}.${process.pid}.tmp`
    writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 })
    chmodSync(tmp, 0o600)
    renameSync(tmp, path)
    chmodSync(path, 0o600)
  }

  private readJson<T>(path: string): T | null {
    if (!existsSync(path)) return null
    try {
      return JSON.parse(readFileSync(path, 'utf8')) as T
    } catch {
      return null
    }
  }
}
