// ---------------------------------------------------------------------------
// 用户告警投递（账户自助通知通道）—— shared 层
// ---------------------------------------------------------------------------
// 与「平台运维告警」严格隔离：凡事件归属某个用户钱包（MPC 交易 / API Key / 回调），
// 只投递到用户自己配置的 webhook；用户未配置、停用或投递失败时不发运营通道，
// 仅记日志（运营飞书只收平台自身告警）。
//
// 永不抛错、永不阻塞主流程。
// ---------------------------------------------------------------------------
import { createHmac } from 'node:crypto';

const FEISHU_HOSTS = /(^|\.)(open\.feishu\.cn|open\.larksuite\.com)$/i;
const DINGTALK_HOSTS = /(^|\.)oapi\.dingtalk\.com$/i;
const SLACK_HOSTS = /(^|\.)hooks\.slack\.com$/i;

export type UserWebhookFormat = 'feishu' | 'dingtalk' | 'slack' | 'raw';

export interface NotificationChannelInfo {
  walletAddress: string;
  webhookUrl: string;
  webhookSecret: string | null;
  events: string[];
  enabled: boolean;
}

export interface NotifyUserInput {
  /** 用户事件名（如 mpc.tx_failed / apikey.frozen） */
  event: string;
  /** 事件归属钱包；缺失时跳过投递（不发运营通道） */
  wallet?: string | null;
  payload: Record<string, any>;
  /** 服务名，仅写入日志 */
  service: string;
}

export type NotifyUserResult =
  | 'delivered'
  | 'skipped-unsubscribed'
  | 'skipped-no-wallet'
  | 'skipped-no-channel'
  | 'skipped-disabled'
  | 'delivery-failed';

function detectFormat(rawUrl: string): UserWebhookFormat {
  try {
    const host = new URL(rawUrl).hostname;
    if (FEISHU_HOSTS.test(host)) return 'feishu';
    if (DINGTALK_HOSTS.test(host)) return 'dingtalk';
    if (SLACK_HOSTS.test(host)) return 'slack';
  } catch {
    // 非法 URL 交给 fetch 处理
  }
  return 'raw';
}

function textBody(event: string, payload: Record<string, any>): string {
  const lines = [`[Keel] ${event}`];
  for (const [k, v] of Object.entries(payload)) {
    if (v === undefined || v === null) continue;
    lines.push(`${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}`);
  }
  lines.push(`at: ${new Date().toISOString()}`);
  return lines.join('\n');
}

function feishuSign(timestamp: string, secret: string): string {
  return createHmac('sha256', `${timestamp}\n${secret}`).update('').digest('base64');
}

function waasBase(): string {
  return (process.env.WAAS_BASE_URL || 'http://127.0.0.1:9109').replace(/\/+$/, '');
}

function opsKey(): string {
  const raw = process.env.WAAS_OPS_KEY || process.env.KEEL_SERVICE_KEY || '';
  return String(raw).split(',')[0].trim();
}

async function fetchChannel(wallet: string): Promise<NotificationChannelInfo | null> {
  const key = opsKey();
  if (!key) return null;
  try {
    const resp = await fetch(
      `${waasBase()}/v1/internal/waas/notifications/${encodeURIComponent(wallet)}`,
      { headers: { 'x-api-key': key }, signal: AbortSignal.timeout(3000) }
    );
    if (!resp.ok) return null;
    const body: any = await resp.json().catch(() => null);
    const data = body && body.data ? body.data : body;
    return data && data.webhookUrl ? (data as NotificationChannelInfo) : null;
  } catch {
    return null;
  }
}

/** 投递到用户通道；返回 true 表示对方确认收到。 */
async function deliver(
  channel: NotificationChannelInfo,
  event: string,
  payload: Record<string, any>
): Promise<{ ok: boolean; error?: string }> {
  const format = detectFormat(channel.webhookUrl);
  const secret = channel.webhookSecret || '';
  const text = textBody(event, payload);
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  let body: any;
  let rawBody: string;

  if (format === 'feishu') {
    body = { msg_type: 'text', content: { text } };
    if (secret) {
      const timestamp = String(Math.floor(Date.now() / 1000));
      body.timestamp = timestamp;
      body.sign = feishuSign(timestamp, secret);
    }
    rawBody = JSON.stringify(body);
  } else if (format === 'dingtalk') {
    body = { msgtype: 'text', text: { content: text } };
    if (secret) {
      const timestamp = String(Date.now());
      body.timestamp = timestamp;
      body.sign = createHmac('sha256', secret).update(`${timestamp}\n${secret}`).digest('base64');
    }
    rawBody = JSON.stringify(body);
  } else if (format === 'slack') {
    body = { text };
    rawBody = JSON.stringify(body);
    if (secret) headers['x-keel-signature'] = 'sha256=' + createHmac('sha256', secret).update(rawBody).digest('hex');
  } else {
    body = { service: 'keel-user-notify', event, at: new Date().toISOString(), ...payload };
    rawBody = JSON.stringify(body);
    if (secret) headers['x-keel-signature'] = 'sha256=' + createHmac('sha256', secret).update(rawBody).digest('hex');
  }

  try {
    const resp = await fetch(channel.webhookUrl, {
      method: 'POST',
      headers,
      body: rawBody,
      signal: AbortSignal.timeout(5000),
    });
    const respText = await resp.text().catch(() => '');
    if (!resp.ok) return { ok: false, error: `http ${resp.status}` };
    // 飞书 / 钉钉 HTTP 200 也可能返回业务错误码
    try {
      const j = JSON.parse(respText);
      const code = format === 'dingtalk' ? j?.errcode : j?.code;
      if (code !== undefined && Number(code) !== 0) {
        return { ok: false, error: `code ${code}: ${j?.msg || j?.errmsg || ''}`.trim() };
      }
    } catch {
      // 非 JSON 响应按 HTTP 状态判定
    }
    return { ok: true };
  } catch (e: any) {
    return { ok: false, error: e?.message || 'network error' };
  }
}

/**
 * 投递用户告警；不可达时只记日志，绝不发平台运维通道。
 */
export async function notifyUser(input: NotifyUserInput): Promise<NotifyUserResult> {
  const { event, payload, service } = input;
  const wallet = String(input.wallet || '').trim().toLowerCase();

  if (!wallet) {
    console.warn(`[${service}] user notify skipped (${event}): no wallet`);
    return 'skipped-no-wallet';
  }

  const channel = await fetchChannel(wallet);
  if (!channel) {
    console.warn(`[${service}] user notify skipped (${event}/${wallet}): no channel`);
    return 'skipped-no-channel';
  }

  const subscribed = !channel.events || channel.events.length === 0 || channel.events.includes(event);
  if (!subscribed) return 'skipped-unsubscribed';

  if (!channel.enabled) {
    console.warn(`[${service}] user notify skipped (${event}/${wallet}): channel disabled`);
    return 'skipped-disabled';
  }

  const result = await deliver(channel, event, { ...payload, walletAddress: wallet });
  if (!result.ok) {
    console.warn(`[${service}] user notify failed (${event}/${wallet}): ${result.error}`);
    return 'delivery-failed';
  }
  return 'delivered';
}
