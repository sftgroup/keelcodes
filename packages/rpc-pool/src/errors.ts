/** 一次 call() 内单个端点的失败摘要（用于最终错误归因，避免运维人工拼日志）。 */
export interface RpcAttempt {
  key: string;
  /** 错误码（RPS_EXHAUSTED / LOGS_UNAVAILABLE / …） */
  code?: string;
  /** 上游 HTTP 状态码（402/429/5xx…） */
  status?: number;
}

/** RPC 池错误：携带 HTTP status 与可选的上游 JSON-RPC 错误体。 */
export class ChainRpcError extends Error {
  readonly status: number;
  code: string;
  /** 方法级 JSON-RPC 错误体（上游 HTTP 200 + error）；存在时调用方不得跨端点重试。 */
  rpcError?: { code?: number; message?: string; [k: string]: unknown };
  /** 上游 HTTP 状态码（用于客户端归因；网关侧前置拒绝时不设置）。 */
  upstreamStatus?: number;
  /** 上游 JSON-RPC code（便于透传）。 */
  upstreamCode?: number;
  /** 分钟配额耗尽标记：换端点但不计故障。 */
  rateLimited?: boolean;
  /** 全端点失败时的尝试摘要（按候选顺序；含被跳过的 402/能力不足端点）。 */
  attempted?: RpcAttempt[];
  /** 建议客户端重试的等待时长（如降级闸门暂停 eth_getLogs 时下发）。 */
  retryAfterMs?: number;

  constructor(message: string, code: string, status = 500) {
    super(message);
    this.name = 'ChainRpcError';
    this.code = code;
    this.status = status;
  }
}
