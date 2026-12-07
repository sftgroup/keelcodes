// ---------------------------------------------------------------------------
// Keel SQL 接缝原语（T3.1）— 内部服务（wallet / data）共享唯一来源
// ---------------------------------------------------------------------------
// 对齐 payments 的 PaymentStore 范式：模块不持有连接，由宿主注入 `SqlExecutor`，
// 各 store 只描述「要什么数据」，不关心底层驱动。
//
// 说明：payments 模块为保持「外部可注入、不依赖脚手架」而保留自有 SqlExecutor
// 定义（payment/payments/src/store.ts），语义与此处一致；此处面向内部服务，
// 可直接从 shared 复用。
// ---------------------------------------------------------------------------

/**
 * 结构子集：pg.Pool / pg.Client / 任意同形 SQL 驱动均可注入，
 * 因此本模块**不依赖** `@types/pg`（避免把驱动类型版本绑进 store）。
 */
export interface SqlExecutor {
  query<R = any>(text: string, values?: unknown[]): Promise<{ rows: R[]; rowCount: number | null }>
  /**
   * 可选：取一条独占连接（供需要跨语句 SAVEPOINT / 事务语义的存储使用）。
   * 宿主无此能力时，实现应退化为 pool.query。
   */
  connect?(): Promise<SqlClient>
  /**
   * 可选：多语句事务运行器。`fn` 收到绑定同一连接的 executor，抛出即回滚。
   * 宿主无此能力时，store 应显式降级或报错（见 withTransaction）。
   */
  transaction?<T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T>
}

/** 单连接执行器（pg.PoolClient 的结构子集）。 */
export interface SqlClient {
  query<R = any>(text: string, values?: unknown[]): Promise<{ rows: R[]; rowCount: number | null }>
  release?(): void
}

/**
 * 以一条连接运行事务（BEGIN / COMMIT / ROLLBACK），把绑定连接的执行器交给 `fn`。
 * 优先用 executor.transaction；否则回退到 executor.connect()（需宿主提供）。
 */
export async function withTransaction<T>(
  executor: SqlExecutor,
  fn: (tx: SqlExecutor) => Promise<T>,
): Promise<T> {
  if (executor.transaction) return executor.transaction(fn)
  if (!executor.connect) {
    throw new Error('SqlExecutor supports neither transaction() nor connect(); cannot run a transaction')
  }
  const client = await executor.connect()
  try {
    await client.query('BEGIN')
    const tx: SqlExecutor = { query: (text, values) => client.query(text, values) }
    const out = await fn(tx)
    await client.query('COMMIT')
    return out
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw err
  } finally {
    client.release?.()
  }
}
