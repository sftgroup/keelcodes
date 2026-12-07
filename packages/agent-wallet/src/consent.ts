// ---------------------------------------------------------------------------
// owner 授权文本（A11.4 create 的前置签名）
//
// ⚠️ 规范实现的唯一来源是 `@keelcodes/aa-sdk` 的 session-consent.ts；
//    `@keelcodes/sdk` 里是同一文本的镜像。CLI 之所以再带一份，是因为
//    已发布的 @keelcodes/sdk@2.8.0 还不含该模块。
//    `src/consent.test.ts` 会逐字符比对三端输出，改动任何一行都必须同步。
// ---------------------------------------------------------------------------

export const CONSENT_VERSION = 1

export interface ConsentFields {
  owner: string
  product: string
  chain: string
  /** 模板模式：模板名（金额与有效期由服务端模板决定） */
  template?: string
  permissions?: unknown[]
  validAfter?: number | string
  validUntil?: number | string
  /** 签发时间（ms，防重放；relay 只接受 5 分钟内的授权） */
  issuedAt: number
}

function canonicalize(value: unknown): unknown {
  if (typeof value === 'bigint') return value.toString()
  if (Array.isArray(value)) return value.map(canonicalize)
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const v = (value as Record<string, unknown>)[key]
      if (v === undefined) continue
      out[key] = canonicalize(v)
    }
    return out
  }
  return value
}

/** 构造 owner 需签名的授权文本（EIP-191 消息原文） */
export function consentMessage(fields: ConsentFields): string {
  const lines = [
    `Keel session consent v${CONSENT_VERSION}`,
    `owner: ${String(fields.owner).toLowerCase()}`,
    `product: ${fields.product}`,
    `chain: ${fields.chain}`,
  ]
  if (fields.template) {
    lines.push(`template: ${fields.template}`)
  } else {
    lines.push(`validAfter: ${String(fields.validAfter ?? 0)}`)
    lines.push(`validUntil: ${String(fields.validUntil)}`)
  }
  lines.push(`issuedAt: ${fields.issuedAt}`)
  if (!fields.template) {
    lines.push(`permissions: ${JSON.stringify(canonicalize(fields.permissions ?? []))}`)
  }
  return lines.join('\n')
}
