// ============================================================
// WhatsApp Business Platform — Cloud API client
// Docs: https://developers.facebook.com/docs/whatsapp/cloud-api
// ============================================================

import crypto from 'crypto';

const GRAPH = 'https://graph.facebook.com';

export function waConfig() {
  return {
    version: process.env.WA_API_VERSION || 'v23.0',
    phoneNumberId: process.env.WA_PHONE_NUMBER_ID || '',
    businessAccountId: process.env.WA_BUSINESS_ACCOUNT_ID || '',
    accessToken: process.env.WA_ACCESS_TOKEN || '',
    verifyToken: process.env.WA_VERIFY_TOKEN || '',
    appSecret: process.env.WA_APP_SECRET || '',
    defaultCountryCode: process.env.WA_DEFAULT_COUNTRY_CODE || '91',
  };
}

export function isWaConfigured(): boolean {
  const c = waConfig();
  return !!(c.phoneNumberId && c.accessToken);
}

/** Turn any phone format into the digits-only form the Cloud API uses (e.g. 919876543210). */
export function toWaId(phone: string): string {
  let digits = (phone || '').replace(/\D/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  if (digits.length === 10) digits = waConfig().defaultCountryCode + digits;
  return digits;
}

/** Verify Meta's X-Hub-Signature-256 header against the raw request body. */
export function verifySignature(rawBody: string, header: string | null): boolean {
  const { appSecret } = waConfig();
  if (!appSecret) return false;
  if (!header || !header.startsWith('sha256=')) return false;
  const expected = crypto.createHmac('sha256', appSecret).update(rawBody, 'utf8').digest('hex');
  const given = header.slice(7);
  if (given.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(given, 'hex'), Buffer.from(expected, 'hex'));
}

export class WaApiError extends Error {
  code?: number;
  constructor(message: string, code?: number) {
    super(message);
    this.code = code;
  }
}

async function graph<T>(path: string, init?: RequestInit): Promise<T> {
  const c = waConfig();
  if (!c.accessToken) throw new WaApiError('WhatsApp is not connected: WA_ACCESS_TOKEN is missing.');
  const res = await fetch(`${GRAPH}/${c.version}/${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${c.accessToken}`,
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
    cache: 'no-store',
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = json?.error;
    throw new WaApiError(err?.error_user_msg || err?.message || `WhatsApp API error ${res.status}`, err?.code);
  }
  return json as T;
}

type SendResult = { messages?: { id: string }[] };

/** Free-form text. Only allowed within 24 hours of the customer's last message. */
export async function sendText(to: string, body: string): Promise<string> {
  const { phoneNumberId } = waConfig();
  const r = await graph<SendResult>(`${phoneNumberId}/messages`, {
    method: 'POST',
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: toWaId(to),
      type: 'text',
      text: { body, preview_url: true },
    }),
  });
  return r.messages?.[0]?.id || '';
}

/** Approved template. Needed to start a chat or reply after the 24-hour window. */
export async function sendTemplate(
  to: string,
  name: string,
  language: string,
  bodyParams: string[] = [],
): Promise<string> {
  const { phoneNumberId } = waConfig();
  const components = bodyParams.length
    ? [{ type: 'body', parameters: bodyParams.map((text) => ({ type: 'text', text: text || '-' })) }]
    : [];
  const r = await graph<SendResult>(`${phoneNumberId}/messages`, {
    method: 'POST',
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      to: toWaId(to),
      type: 'template',
      template: { name, language: { code: language }, components },
    }),
  });
  return r.messages?.[0]?.id || '';
}

export async function markRead(wamid: string): Promise<void> {
  const { phoneNumberId } = waConfig();
  await graph(`${phoneNumberId}/messages`, {
    method: 'POST',
    body: JSON.stringify({ messaging_product: 'whatsapp', status: 'read', message_id: wamid }),
  }).catch(() => undefined);
}

export interface WaTemplate {
  name: string;
  language: string;
  status: string;
  category: string;
  body: string;
  variableCount: number;
  headerFormat: string; // '' | TEXT | IMAGE | VIDEO | DOCUMENT
}

/** Approved templates from the WhatsApp Business Account. */
export async function listTemplates(): Promise<WaTemplate[]> {
  const { businessAccountId } = waConfig();
  if (!businessAccountId) throw new WaApiError('WA_BUSINESS_ACCOUNT_ID is missing.');
  type Raw = {
    data: {
      name: string; language: string; status: string; category: string;
      components: { type: string; text?: string; format?: string }[];
    }[];
  };
  const r = await graph<Raw>(
    `${businessAccountId}/message_templates?fields=name,language,status,category,components&limit=200`,
  );
  return r.data.map((t) => {
    const body = t.components.find((c) => c.type === 'BODY')?.text || '';
    const header = t.components.find((c) => c.type === 'HEADER');
    const vars = new Set(Array.from(body.matchAll(/\{\{(\d+)\}\}/g)).map((m) => m[1]));
    return {
      name: t.name,
      language: t.language,
      status: t.status,
      category: t.category,
      body,
      variableCount: vars.size,
      headerFormat: header?.format || '',
    };
  });
}

/** Fill {{1}}, {{2}} … with values, for previews and the inbox history. */
export function renderTemplate(body: string, params: string[]): string {
  return body.replace(/\{\{(\d+)\}\}/g, (_, n) => params[Number(n) - 1] ?? `{{${n}}}`);
}

export const REPLY_WINDOW_MS = 24 * 60 * 60 * 1000;

export function insideReplyWindow(lastInboundAt: string): boolean {
  if (!lastInboundAt) return false;
  return Date.now() - new Date(lastInboundAt).getTime() < REPLY_WINDOW_MS;
}

const STOP_WORDS = ['stop', 'unsubscribe', 'stop all', 'opt out', 'optout'];
export function isOptOut(text: string): boolean {
  return STOP_WORDS.includes((text || '').trim().toLowerCase());
}
