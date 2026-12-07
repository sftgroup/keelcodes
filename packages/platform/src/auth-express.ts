/**
 * 统一平台鉴权契约 — Express/Node 服务版（共享唯一来源，与 Python 版
 * projects/shared/app_auth.py 语义一致）。
 *
 * 契约（三选一，任一匹配即通过）：
 *   Authorization: Bearer <key>
 *   X-API-Key: <key>
 *   X-Service-Key: <key>          # 服务间调用约定（web 代理注入）
 *
 * 校验顺序：
 *   1. /health /metrics 豁免（可选配置更多豁免前缀）
 *   2. 本地 bridge key（opts.envKeys，逗号分隔环境变量，常量时间比较）
 *   3. 外部签发 key 实时校验：POST {verifyUrl}/api-keys/verify
 *      （Bearer {verifyKey}，body {api_key, scope}），由 data 服务按 scope
 *      匹配 key_hash，支持 admin 面板统一签发的 dx_/mx_/px_/vx_/mp_ 等
 * 失败统一响应：401 {"error":{"code":"UNAUTHORIZED","message":"unauthorized","request_id":...}}（Keel 嵌套错误体，R-016）。
 *
 * 依赖：仅 node:crypto，无第三方包，可直接被任意 Express 服务以相对路径引用。
 */

import crypto from 'crypto';
import { isPublicPath } from './access-policy';

export interface AuthExpressOptions {
  /** 逗号分隔的平台 bridge key（如 PAYMENT_API_KEY），任一匹配即放行 */
  envKeys?: string;
  /** 外部签发 key 的业务 scope（对应 data 服务 api_keys.scope） */
  scope?: string;
  /** data 服务地址（用于 /api-keys/verify 实时校验外部 key），如 http://127.0.0.1:9112 */
  verifyUrl?: string;
  /** 平台 bridge key（调用 data 服务时 Bearer 携带） */
  verifyKey?: string;
  /** 额外豁免路径前缀（/health /metrics 已默认豁免） */
  exempt?: string[];
  /**
   * 方法级豁免规则（精确正则）：用于「同一路径 GET 公开、POST/PUT 仍需鉴权」。
   * 例：订单落地页 `GET /credits/orders/:id` 公开，`POST /credits/orders` 仍鉴权。
   * 优先于 `exempt` 的前缀匹配。
   */
  exemptRules?: Array<{ methods?: string[]; pattern: RegExp }>;
  /**
   * PLAT-058：由统一访问策略表（OpenAPI `x-access` → access-policy.json）派生公开面。
   * 开启后，命中 public-read / wallet 的路径免 key 放行（与网关同一张表），
   * 消除服务侧自维护 exempt 白名单与契约漂移。策略文件缺失时自动退回原有行为。
   */
  accessPolicy?: boolean;
}

export function timingSafeEqualStr(a: string, b: string): boolean {
  // T2b.3：统一为 SHA-256 归一化版——先哈希成定长摘要再 timingSafeEqual，
  // 不泄露输入长度；长度不同时判定结果与「长度短路 + 逐字节比较」一致（哈希碰撞可忽略）。
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

export function extractApiKey(req: any): string {
  const auth = (req.headers['authorization'] || '').trim();
  if (auth.toLowerCase().startsWith('bearer ')) return auth.slice(7).trim();
  return (req.headers['x-api-key'] || req.headers['x-service-key'] || '').trim();
}

/**
 * 解析逗号分隔的多 key 配置（轮换期 `新,旧`），空项剔除。
 * bridge key 均为十六进制无逗号，故按逗号切分无歧义。
 */
export function parseKeyList(raw: string | undefined | null): string[] {
  return String(raw || '').split(',').map((s) => s.trim()).filter(Boolean);
}

/**
 * 常量时间比较：`provided` 命中 `allowed` 任一即通过。
 *
 * 轮换期新旧 key 并存，服务端必须同时接受两把；列表长度不是秘密，
 * 逐项比较带来的分支差异不泄露 key 内容。
 */
export function matchAnyKey(provided: string, allowed: string[]): boolean {
  if (!provided) return false;
  return allowed.some((k) => k && timingSafeEqualStr(k, provided));
}

export function createAuthMiddleware(opts: AuthExpressOptions) {
  const envKeys = parseKeyList(opts.envKeys);
  const exempt = ['/health', '/metrics', ...(opts.exempt || [])];

  return async function authExpress(req: any, res: any, next: any): Promise<void> {
    const p: string = req.path || '/';
    if (exempt.some((e) => p === e || p.startsWith(e))) return next();
    const method = String(req.method || 'GET').toUpperCase();
    if (opts.exemptRules?.some((rule) =>
      (!rule.methods || rule.methods.includes(method)) && rule.pattern.test(p)
    )) return next();

    // PLAT-058：公开面派生自统一策略表（与网关同源）。用 baseUrl+path 还原 canonical
    // 全路径 —— 挂载在子路径的中间件（如 /v1/billing）req.path 是相对路径。
    if (opts.accessPolicy) {
      const fullPath = String(req.baseUrl || '') + String(req.path || '/');
      if (isPublicPath(method, fullPath)) return next();
    }

    const key = extractApiKey(req);
    if (!key) {
      res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'unauthorized', request_id: crypto.randomUUID() } });
      return;
    }
    if (envKeys.some((k) => k && timingSafeEqualStr(k, key))) return next();

    // 外部签发 key：调 data 服务实时校验（Bearer bridge key，5s 超时）
    if (opts.verifyUrl && opts.verifyKey) {
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 5000);
        const r = await fetch(`${opts.verifyUrl}/api-keys/verify`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${opts.verifyKey}`,
          },
          body: JSON.stringify({ api_key: key, scope: opts.scope || 'data' }),
          signal: ctrl.signal,
        });
        clearTimeout(timer);
        if (r.ok) return next();
      } catch {
        // 校验服务不可用时按未授权处理（fail-closed）
      }
    }
    res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'unauthorized', request_id: crypto.randomUUID() } });
  };
}
