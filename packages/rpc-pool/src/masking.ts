/** 状态快照的 URL 脱敏。 */

const SENSITIVE_PARAMS = /api[-_]?key|token|auth|secret|access[-_]?token|^key$/i;

/** 仅保留 host（解析失败时返回固定脱敏串）。 */
export function safeHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return '***';
  }
}

/** 完整 URL，但 query 中的敏感参数值替换为 ***。 */
export function maskUrl(url: string): string {
  try {
    const u = new URL(url);
    // URLSearchParams 没有自有可枚举属性，Object.keys() 恒为空 —— 必须用 keys() 迭代
    for (const k of new Set(u.searchParams.keys())) {
      if (SENSITIVE_PARAMS.test(k)) u.searchParams.set(k, '***');
    }
    return u.toString();
  } catch {
    return url;
  }
}
