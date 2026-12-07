// ---------------------------------------------------------------------------
// Keel 事件/审计统一接缝（T3.4a）— 共享唯一来源
// ---------------------------------------------------------------------------
// 说明：本模块为「事件/审计统一接缝」——统一事件信封（KeelEvent）+ 写入面
// （EventSink / PgEventSink，落库 keel_events）+ 幂等建表。
//
// 各内部服务（waas / mpc / collector / dc / vault）在**新增**事件/审计写入点复用本
// 接缝：当既有表列结构与 KeelEvent 不兼容时，采用「双写」——原有表写入保持不变
// （不破坏既有读路径），同时经 PgEventSink 写入统一 keel_events。
//
// payments 模块及各可发布独立包（*-sdk，rootDir=src）保持各自的本地实现，不跨包 import 本模块。
// ---------------------------------------------------------------------------
import type { SqlExecutor } from './sql-store';

/**
 * 统一事件信封：聚合「outbound 事件」与「审计日志」两类语义。
 * `occurredAt` 缺省由 {@link makeEvent} 补为当前时间（ISO 8601）。
 */
export interface KeelEvent {
  type: string;
  service: string;
  aggregateType?: string;
  aggregateId?: string;
  actor?: string;
  payload?: unknown;
  occurredAt?: string;
}

/** 事件写入面：结构子集，宿主注入任意同形实现（Pg / 内存 / 测试桩）。 */
export interface EventSink {
  record(event: KeelEvent): Promise<void>;
  recordBatch?(events: KeelEvent[]): Promise<void>;
}

/** 补默认值：`occurredAt` 缺省为 `new Date().toISOString()`。 */
export function makeEvent(partial: Partial<KeelEvent> & { type: string; service: string }): KeelEvent {
  return { occurredAt: new Date().toISOString(), ...partial };
}

/**
 * 幂等建表：统一事件表（默认 `keel_events`）。
 * 列：id / type / service / aggregate_type / aggregate_id / actor / payload / occurred_at，
 * 并建 `(service, type, occurred_at)` 索引。表名以标识符方式内插（不可参数化）。
 */
export async function ensureKeelEventsTable(exec: SqlExecutor, table = 'keel_events'): Promise<void> {
  await exec.query(`
    CREATE TABLE IF NOT EXISTS ${table} (
      id BIGSERIAL PRIMARY KEY,
      type TEXT NOT NULL,
      service TEXT NOT NULL,
      aggregate_type TEXT,
      aggregate_id TEXT,
      actor TEXT,
      payload JSONB,
      occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
  await exec.query(
    `CREATE INDEX IF NOT EXISTS idx_${table}_svc_type_time ON ${table} (service, type, occurred_at);`
  );
}

/** 事件写入面：参数化 INSERT 落库（payload 序列化为 JSONB）。 */
export class PgEventSink implements EventSink {
  constructor(private exec: SqlExecutor, private table = 'keel_events') {}

  async record(event: KeelEvent): Promise<void> {
    const e = makeEvent(event);
    await this.exec.query(
      `INSERT INTO ${this.table} (type, service, aggregate_type, aggregate_id, actor, payload, occurred_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        e.type,
        e.service,
        e.aggregateType ?? null,
        e.aggregateId ?? null,
        e.actor ?? null,
        e.payload === undefined ? null : JSON.stringify(e.payload),
        e.occurredAt,
      ]
    );
  }

  async recordBatch(events: KeelEvent[]): Promise<void> {
    if (events.length === 0) return;
    const values: unknown[] = [];
    const tuples = events.map((raw, i) => {
      const e = makeEvent(raw);
      const b = i * 7;
      values.push(
        e.type,
        e.service,
        e.aggregateType ?? null,
        e.aggregateId ?? null,
        e.actor ?? null,
        e.payload === undefined ? null : JSON.stringify(e.payload),
        e.occurredAt
      );
      return `($${b + 1}, $${b + 2}, $${b + 3}, $${b + 4}, $${b + 5}, $${b + 6}, $${b + 7})`;
    });
    await this.exec.query(
      `INSERT INTO ${this.table} (type, service, aggregate_type, aggregate_id, actor, payload, occurred_at)
       VALUES ${tuples.join(', ')}`,
      values
    );
  }
}
