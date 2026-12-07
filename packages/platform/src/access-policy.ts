/**
 * PLAT-057/058：访问策略表加载器（随 `@keelcodes/platform` 分发的后端共享版）。
 *
 * 单一真源 = OpenAPI `x-access` → `access-policy.json`（由
 * `docs/split/openapi/gen_access_policy.py` 生成，`projects/web`、`projects/shared`
 * 与 `packages/platform` 三份逐字相同）。本模块把 path 模板编译为正则并求值，供各
 * 后端服务派生「公开放行」语义，避免再各写一份 exempt 白名单导致与网关漂移。
 *
 * 访问类词表（冻结）：
 *   public-read  匿名只读 / 令牌即能力
 *   tenant       sk_<module>_* 租户 key
 *   wallet       钱包签名 / 会话令牌（网关豁免 sk_，服务侧自校验）
 *   service      X-Service-Key 仅内网
 *   internal     loopback
 *
 * 公开判定：public-read / wallet 视为「无需平台 key 即可到达服务」，其余需鉴权。
 */

import fs from 'fs';
import path from 'path';

export const ACCESS_POLICY_SCHEMA = 'keel.access-policy/v1';
export const PUBLIC_CLASSES: ReadonlySet<string> = new Set(['public-read', 'wallet']);

export interface AccessRule {
  m: string;
  p: string;
  a: string;
}

export interface AccessPrefix {
  m?: string[];
  prefix: string;
  a: string;
}

export interface AccessPolicyData {
  schema: string;
  sources?: Record<string, string>;
  classes?: string[];
  moduleDefaults?: Record<string, string>;
  rules: AccessRule[];
  prefixes?: AccessPrefix[];
}

export interface CompiledAccessPolicy {
  schema: string;
  sources: Record<string, string>;
  classes: string[];
  rules: AccessRule[];
  prefixes: AccessPrefix[];
  /** 命中返回访问类，未命中返回 null。 */
  evaluate(method: string, pathname: string): string | null;
}

function escapeLiteral(ch: string): string {
  return /[.*+?^${}()|[\]\\]/.test(ch) ? '\\' + ch : ch;
}

/** OpenAPI path 模板 → 正则：`{id}` → `[^/]+`，`{path}` → `.*`。 */
export function templateUrlToRegex(tpl: string): RegExp {
  let out = '';
  for (let i = 0; i < tpl.length; i++) {
    const c = tpl[i];
    if (c === '{') {
      const j = tpl.indexOf('}', i);
      if (j === -1) {
        out += '\\{';
        continue;
      }
      const name = tpl.slice(i + 1, j);
      out += name === 'path' ? '.*' : '[^/]+';
      i = j;
    } else {
      out += escapeLiteral(c);
    }
  }
  return new RegExp('^' + out + '$');
}

function specificity(tpl: string): { placeholders: number; literal: number } {
  let placeholders = 0;
  let literal = 0;
  for (let i = 0; i < tpl.length; i++) {
    if (tpl[i] === '{') {
      const j = tpl.indexOf('}', i);
      if (j >= 0) {
        placeholders++;
        i = j;
        continue;
      }
    }
    literal++;
  }
  return { placeholders, literal };
}

export function compileAccessPolicy(raw: AccessPolicyData): CompiledAccessPolicy {
  if (!raw || raw.schema !== ACCESS_POLICY_SCHEMA || !Array.isArray(raw.rules)) {
    throw new Error(`invalid access-policy.json (schema ${ACCESS_POLICY_SCHEMA})`);
  }
  const compiled = raw.rules.map((r) => ({ rule: r, re: templateUrlToRegex(r.p) }));
  // 更具体的优先：占位符越少越靠前；同占位符数时字面量越长越靠前。
  compiled.sort((x, y) => {
    const sx = specificity(x.rule.p);
    const sy = specificity(y.rule.p);
    if (sx.placeholders !== sy.placeholders) return sx.placeholders - sy.placeholders;
    return sy.literal - sx.literal;
  });
  const rules = compiled.map((c) => c.rule);
  const reByRule = new Map<AccessRule, RegExp>(compiled.map((c) => [c.rule, c.re]));
  const prefixes = [...(raw.prefixes || [])].sort((x, y) => y.prefix.length - x.prefix.length);

  function evaluate(method: string, pathname: string): string | null {
    const m = String(method || 'GET').toUpperCase();
    for (const r of rules) {
      if (r.m === m && reByRule.get(r)!.test(pathname)) return r.a;
    }
    for (const pf of prefixes) {
      const methods = pf.m || [];
      if ((!methods.length || methods.indexOf(m) !== -1) && pathname.startsWith(pf.prefix)) return pf.a;
    }
    return null;
  }

  return {
    schema: raw.schema,
    sources: raw.sources || {},
    classes: raw.classes || [],
    rules,
    prefixes,
    evaluate,
  };
}

const cache = new Map<string, CompiledAccessPolicy | null>();

/** 默认策略文件路径；可用 KEEL_ACCESS_POLICY_PATH 覆盖（部署时指向共享产物）。 */
export function defaultPolicyPath(): string {
  return process.env.KEEL_ACCESS_POLICY_PATH || path.join(__dirname, 'access-policy.json');
}

/**
 * 加载并编译策略表（按绝对路径记忆化）。文件缺失 / 解析失败 → 返回 null，
 * 调用方据此回退「无策略」行为（fail-open 到各自原有鉴权，不阻断请求）。
 */
export function loadAccessPolicy(filePath?: string): CompiledAccessPolicy | null {
  const resolved = path.resolve(filePath || defaultPolicyPath());
  if (cache.has(resolved)) return cache.get(resolved) || null;
  let compiled: CompiledAccessPolicy | null = null;
  try {
    const raw = JSON.parse(fs.readFileSync(resolved, 'utf8')) as AccessPolicyData;
    compiled = compileAccessPolicy(raw);
  } catch {
    compiled = null;
  }
  cache.set(resolved, compiled);
  return compiled;
}

/** 求值访问类；策略不可用 → null。HEAD 按 GET 求值（OpenAPI 只登记 GET）。 */
export function accessClassFor(method: string, pathname: string, filePath?: string): string | null {
  const policy = loadAccessPolicy(filePath);
  if (!policy) return null;
  const m = String(method || 'GET').toUpperCase();
  return policy.evaluate(m === 'HEAD' ? 'GET' : m, pathname);
}

export function isPublicClass(cls: string | null | undefined): boolean {
  return !!cls && PUBLIC_CLASSES.has(cls);
}

/** 该 (method, path) 是否属于「公开面」（public-read / wallet）。策略不可用 → false。 */
export function isPublicPath(method: string, pathname: string, filePath?: string): boolean {
  return isPublicClass(accessClassFor(method, pathname, filePath));
}
