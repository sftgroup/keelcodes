// ---------------------------------------------------------------------------
// 统一 SQL 迁移 runner（T2.2）—— shared 层，零依赖（node:fs / node:path）。
// 按文件名升序应用 `\d{3}_*.sql` 迁移（幂等由各迁移 SQL 自身保证，如
// CREATE ... IF NOT EXISTS / ADD COLUMN IF NOT EXISTS）。
// 首个参照实现：payments/server.ts（原 runMigrations）。
//
// 适用边界（T2b.2 评估）：需要「有序 / 可追踪 / 数据回填」的迁移用 file-based；
// 纯幂等 schema 自举（CREATE ... IF NOT EXISTS + 种子）用内联 DDL 即可，不必强行转。
// waas/collector/dc 维持内联 DDL；collector 含分区检测 / TimescaleDB SAVEPOINT /
// pg_attribute 判列等逻辑判断，无法纯 SQL 表达，明确保持内联。
// ---------------------------------------------------------------------------
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { SqlExecutor } from './sql-store'

export type { SqlExecutor }

export interface MigrationLogger {
  info(msg: string): void
}

/** 应用 dir 下所有 `\d{3}_*.sql` 迁移，返回应用的文件数。 */
export async function runSqlMigrations(
  sql: SqlExecutor,
  dir: string,
  logger?: MigrationLogger,
): Promise<number> {
  const files = readdirSync(dir).filter((f) => /^\d{3}_.+\.sql$/.test(f)).sort()
  for (const file of files) {
    await sql.query(readFileSync(join(dir, file), 'utf8'))
  }
  logger?.info(`migrations applied (${files.length})`)
  return files.length
}
