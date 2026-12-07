/**
 * 统一身份令牌 — 全平台唯一的「鉴权结果」载体。
 *
 * 目标（P0）：客户 key 体系保持不变（sk_/cr_/dx_/x-dc-api-key 各自仍可用），
 * 但**判断方式**统一为「网关认证一次 → 签发签名令牌 → 下游只验签」。
 *
 * 链路：
 *   client → web 网关（认 key） → 签发 x-keel-identity → 下游验签取 sub（计费主体）
 *
 * 令牌格式（无第三方依赖，仅 node:crypto）：
 *   v1.<base64url(payload_json)>.<base64url(HMAC-SHA256(secret, "v1.<payload>"))>
 *
 * payload:
 *   { sub, svc, scopes, tier?, iat, exp, jti }
 *   sub    = 计费主体（钱包地址小写 / `tenant:<id>` / `service:<name>`）
 *   svc    = 目标服务域（rpc | data | payment | wallet | account）
 *   scopes = 该令牌可访问的模块
 *
 * 开关：`KEEL_IDENTITY_SECRET` 未配置 → 签发/校验均禁用（保持旧行为），
 * 因此本模块可先部署、后开闸，不改变现有鉴权结果。
 */
import crypto from 'crypto';

export const IDENTITY_HEADER = 'x-keel-identity';

export interface KeelIdentity {
  /** 计费主体：钱包地址（小写）/ `tenant:<id>` / `service:<name>` */
  sub: string;
  /** 目标服务域 */
  svc: string;
  /** 可访问模块 */
  scopes: string[];
  /** 档位（可选，透传给下游限流） */
  tier?: string;
  iat: number;
  exp: number;
  jti: string;
}

export interface IdentityOptions {
  /** 共享密钥；缺省读 `KEEL_IDENTITY_SECRET` */
  secret?: string;
  /** 令牌有效期（秒）；默认 `KEEL_IDENTITY_TTL_SECONDS` 或 60 */
  ttlSeconds?: number;
  /** 允许的时钟偏移（秒），默认 30 */
  skewSeconds?: number;
}

function resolveSecret(opts?: IdentityOptions): string {
  return (opts?.secret ?? process.env.KEEL_IDENTITY_SECRET ?? '').trim();
}

function resolveTtl(opts?: IdentityOptions): number {
  if (opts?.ttlSeconds && opts.ttlSeconds > 0) return opts.ttlSeconds;
  const fromEnv = Number(process.env.KEEL_IDENTITY_TTL_SECONDS);
  return Number.isFinite(fromEnv) && fromEnv > 0 ? fromEnv : 60;
}

/** 是否启用统一身份令牌（未配置密钥 → 禁用）。 */
export function identityEnabled(opts?: IdentityOptions): boolean {
  return resolveSecret(opts).length > 0;
}

function b64url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64url(s: string): Buffer {
  const pad = s.length % 4 === 0 ? '' : '='.repeat(4 - (s.length % 4));
  return Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/') + pad, 'base64');
}

function hmac(data: string, secret: string): Buffer {
  return crypto.createHmac('sha256', secret).update(data).digest();
}

/**
 * 签发身份令牌。未配置密钥（或 sub 为空）时返回 null —— 调用方应跳过注入。
 */
export function signIdentity(
  input: Pick<KeelIdentity, 'sub' | 'svc'> & Partial<Pick<KeelIdentity, 'scopes' | 'tier'>>,
  opts?: IdentityOptions
): string | null {
  const secret = resolveSecret(opts);
  const sub = String(input.sub || '').trim();
  if (!secret || !sub) return null;
  const iat = Math.floor(Date.now() / 1000);
  const payload: KeelIdentity = {
    sub,
    svc: String(input.svc || '').trim(),
    scopes: Array.isArray(input.scopes) ? input.scopes.map((s) => String(s)) : [],
    ...(input.tier ? { tier: String(input.tier) } : {}),
    iat,
    exp: iat + resolveTtl(opts),
    jti: crypto.randomUUID(),
  };
  const body = `v1.${b64url(Buffer.from(JSON.stringify(payload), 'utf8'))}`;
  return `${body}.${b64url(hmac(body, secret))}`;
}

/** 校验令牌；任何异常（格式/签名/过期/密钥缺失）一律返回 null。 */
export function verifyIdentity(token: string, opts?: IdentityOptions): KeelIdentity | null {
  const secret = resolveSecret(opts);
  if (!secret || typeof token !== 'string') return null;
  const parts = token.trim().split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') return null;
  const body = `${parts[0]}.${parts[1]}`;
  let provided: Buffer;
  try {
    provided = fromB64url(parts[2]);
  } catch {
    return null;
  }
  const expected = hmac(body, secret);
  if (provided.length !== expected.length || !crypto.timingSafeEqual(provided, expected)) return null;

  let payload: KeelIdentity;
  try {
    payload = JSON.parse(fromB64url(parts[1]).toString('utf8'));
  } catch {
    return null;
  }
  if (!payload || typeof payload.sub !== 'string' || !payload.sub) return null;
  const now = Math.floor(Date.now() / 1000);
  const skew = opts?.skewSeconds ?? 30;
  if (typeof payload.exp !== 'number' || payload.exp + skew < now) return null;
  if (typeof payload.iat === 'number' && payload.iat - skew > now) return null;
  return payload;
}

/**
 * 从请求头读取并校验统一身份令牌（大小写不敏感）。
 * 未配置密钥 / 未携带 / 校验失败 → null（调用方回退到旧鉴权）。
 */
export function readIdentityHeader(headers: any, opts?: IdentityOptions): KeelIdentity | null {
  if (!headers) return null;
  const raw = headers[IDENTITY_HEADER] ?? headers['X-Keel-Identity'] ?? headers['X-KEEL-IDENTITY'];
  const token = Array.isArray(raw) ? raw[0] : raw;
  if (typeof token !== 'string' || !token.trim()) return null;
  return verifyIdentity(token, opts);
}

/**
 * 令牌的期望归属：验签之外再校验 `svc` / `scopes`。
 *
 * 背景（P1）：`verifyIdentity` 只证明「这枚令牌是网关签的」，不证明「它是签给
 * 本服务的」。客户从 `/v1/data/*` 拿到的令牌（svc=data）若被重放到直连旁路
 * （`/aa-relay/`、`/api/rag/` 等不经网关的 location），只验签就会跨模块放行。
 */
export interface IdentityExpectation {
  /** 允许的目标服务域（空 = 不限制） */
  svc?: string[];
  /** 令牌 scopes 与本列表有交集即通过（空 = 不限制） */
  scopes?: string[];
}

/** 令牌归属是否满足期望（不满足即视为无效令牌）。 */
export function identityMatches(identity: KeelIdentity, expect: IdentityExpectation = {}): boolean {
  if (expect.svc?.length && !expect.svc.includes(String(identity.svc || ''))) return false;
  if (expect.scopes?.length) {
    const got = Array.isArray(identity.scopes) ? identity.scopes.map(String) : [];
    if (!expect.scopes.some((s) => got.includes(s))) return false;
  }
  return true;
}

/**
 * 读取并校验身份令牌，同时要求 `svc`/`scopes` 命中期望。
 * 任一不满足 → null（与「未携带令牌」同语义，由调用方决定回退策略）。
 */
export function readScopedIdentity(
  headers: any,
  expect: IdentityExpectation = {},
  opts?: IdentityOptions
): KeelIdentity | null {
  const identity = readIdentityHeader(headers, opts);
  if (!identity) return null;
  return identityMatches(identity, expect) ? identity : null;
}
