// ---------------------------------------------------------------------------
// 统一零依赖日志器（T2.2）—— shared 层，供简单服务复用。
// 输出格式与历史 payments logger 一致：[<service>] <message>。
// 需要文件落盘 / 限流 / JSON 结构化等高级能力的服务（waas/vault/collector/chain-rpc）
// 继续使用各自的 winston logger，不强制迁移。
// ---------------------------------------------------------------------------

export interface Logger {
  debug(...args: unknown[]): void
  info(...args: unknown[]): void
  warn(...args: unknown[]): void
  error(...args: unknown[]): void
}

export function createLogger(service: string): Logger {
  const prefix = `[${service}]`
  return {
    debug: (...args) => console.debug(prefix, ...args),
    info: (...args) => console.log(prefix, ...args),
    warn: (...args) => console.warn(prefix, ...args),
    error: (...args) => console.error(prefix, ...args),
  }
}
