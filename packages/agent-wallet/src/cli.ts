#!/usr/bin/env node
// ---------------------------------------------------------------------------
// @keelcodes/agent-wallet — Keel agent 钱包 CLI
//
//   keel-wallet init                  生成 L1 EOA（私钥只在本机）
//   keel-wallet status                查看 L1 / L2 两条路径与 session
//   keel-wallet upgrade               绑定智能账户 + 签发默认限额 session key
//   keel-wallet sessions              列出 session（服务端 + 本地 key）
//   keel-wallet revoke [sessionId]    撤销 session（L1 不受影响）
//
// 环境变量：KEEL_HOME（默认 ~/.keel）、KEEL_API_BASE、KEEL_API_KEY、KEEL_CHAIN、KEEL_RPC_URL
// ---------------------------------------------------------------------------
import { Keystore, isKeelChain, type KeelChain } from './keystore.js'
import { createContext, runInit, runRevoke, runSessions, runStatus, runUpgrade } from './commands.js'

const HELP = `Keel agent wallet CLI

用法：
  keel-wallet init [--chain base|bsc|ethereum] [--product default] [--force]
  keel-wallet status [--json]
  keel-wallet upgrade [--chain <c>] [--template agent-default] [--api-key <sk_wallet_...>]
                      [--no-broadcast] [--resume] [--rpc-url <url>]
  keel-wallet sessions [--chain <c>] [--json]
  keel-wallet revoke [sessionId] [--chain <c>]

环境变量：
  KEEL_HOME       keystore 目录（默认 ~/.keel）
  KEEL_API_BASE   网关地址（默认 https://keel.codes）
  KEEL_API_KEY    wallet 模块 key（sk_wallet_*）
  KEEL_CHAIN      默认链（base / bsc / ethereum）
  KEEL_RPC_URL    可选：读 nonce / 估 gas 的 RPC

安全边界：私钥只写本机 keystore（0600），不上传、不打印；有 session key 时只走 L2，不回退 EOA。
`

interface Parsed {
  positionals: string[]
  flags: Record<string, string | boolean>
}

function parseArgs(args: string[]): Parsed {
  const positionals: string[] = []
  const flags: Record<string, string | boolean> = {}
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (!a.startsWith('--')) {
      positionals.push(a)
      continue
    }
    const body = a.slice(2)
    const eq = body.indexOf('=')
    if (eq >= 0) {
      flags[body.slice(0, eq)] = body.slice(eq + 1)
      continue
    }
    const next = args[i + 1]
    if (next !== undefined && !next.startsWith('--')) {
      flags[body] = next
      i++
    } else {
      flags[body] = true
    }
  }
  return { positionals, flags }
}

function str(flags: Record<string, string | boolean>, key: string): string | undefined {
  const v = flags[key]
  return typeof v === 'string' ? v : undefined
}

function chainFrom(flags: Record<string, string | boolean>): KeelChain | undefined {
  const raw = str(flags, 'chain') ?? process.env.KEEL_CHAIN
  if (raw === undefined) return undefined
  if (!isKeelChain(raw)) throw new Error(`不支持的链：${raw}（可选 base / bsc / ethereum）`)
  return raw
}

async function main(argv: string[]): Promise<number> {
  const { positionals, flags } = parseArgs(argv)
  const command = positionals[0] ?? 'help'

  if (flags.version === true || command === 'version') {
    process.stdout.write('0.1.1\n')
    return 0
  }
  if (flags.help === true || command === 'help') {
    process.stdout.write(HELP)
    return 0
  }

  const keystore = new Keystore({ home: str(flags, 'home') })
  const ctx = createContext({ keystore, rpcUrl: str(flags, 'rpc-url') })
  const apiBase = str(flags, 'api-base') ?? process.env.KEEL_API_BASE
  const apiKey = str(flags, 'api-key')

  switch (command) {
    case 'init':
      return runInit(ctx, {
        chain: chainFrom(flags),
        product: str(flags, 'product'),
        apiBase,
        force: flags.force === true,
      })
    case 'status':
      return runStatus(ctx, { json: flags.json === true })
    case 'upgrade':
      return runUpgrade(ctx, {
        chain: chainFrom(flags),
        product: str(flags, 'product'),
        template: str(flags, 'template'),
        apiBase,
        apiKey,
        broadcast: flags['no-broadcast'] === true ? false : true,
        resume: flags.resume === true,
        rpcUrl: str(flags, 'rpc-url'),
      })
    case 'sessions':
      return runSessions(ctx, { chain: chainFrom(flags), json: flags.json === true })
    case 'revoke':
      return runRevoke(ctx, { sessionId: positionals[1], chain: chainFrom(flags) })
    default:
      process.stderr.write(`未知命令：${command}\n\n${HELP}`)
      return 2
  }
}

main(process.argv.slice(2))
  .then((code) => {
    process.exitCode = code
  })
  .catch((e: unknown) => {
    const msg = e instanceof Error ? e.message : String(e)
    process.stderr.write(`错误：${msg}\n`)
    process.exitCode = 1
  })
