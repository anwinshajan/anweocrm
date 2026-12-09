// ============================================================
// WhatsApp Cloud API webhook
// GET  — Meta's one-time verification handshake
// POST — incoming messages and delivery/read receipts
// Public route (see src/proxy.ts); every POST is checked against WA_APP_SECRET.
// ============================================================

import { NextRequest, NextResponse, after } from 'next/server';
import { waConfig, verifySignature, isOptOut, toWaId } from '@/lib/whatsapp';
import {
  upsertConversation,
  getConversation,
  addWaMessages,
  applyStatuses,
  newWaMessage,
  findLeadByWaId,
} from '@/lib/data/whatsapp';
import { createLead, updateLead } from '@/lib/data/leads';
import { addActivity } from '@/lib/data';

export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams;
  const { verifyToken } = waConfig();
  if (p.get('hub.mode') === 'subscribe' && verifyToken && p.get('hub.verify_token') === verifyToken) {
    return new NextResponse(p.get('hub.challenge') || '', { status: 200 });
  }
  return new NextResponse('Forbidden', { status: 403 });
}

export async function POST(req: NextRequest) {
  const raw = await req.text();
  if (!verifySignature(raw, req.headers.get('x-hub-signature-256'))) {
    return new NextResponse('Invalid signature', { status: 401 });
  }

  let payload: WebhookPayload;
  try {
    payload = JSON.parse(raw);
  } catch {
    return new NextResponse('Bad JSON', { status: 400 });
  }

  // Answer Meta at once; write to the sheet after the response.
  after(async () => {
    try {
      await processPayload(payload);
    } catch (e) {
      console.error('[WA webhook] processing failed', e);
    }
  });
  return NextResponse.json({ ok: true });
}

// ─── Payload handling ────────────────────────────────────────

interface WebhookPayload {
  entry?: { changes?: { field: string; value: ChangeValue }[] }[];
}
interface ChangeValue {
  contacts?: { wa_id: string; profile?: { name?: string } }[];
  messages?: InboundMessage[];
  statuses?: {
    id: string;
    status: string;
    timestamp: string;
    errors?: { title?: string; message?: string; error_data?: { details?: string } }[];
  }[];
}
interface InboundMessage {
  id: string;
  from: string;
  timestamp: string;
  type: string;
  text?: { body: string };
  button?: { text: string };
  interactive?: { button_reply?: { title: string }; list_reply?: { title: string } };
  image?: { caption?: string };
  video?: { caption?: string };
  document?: { caption?: string; filename?: string };
  location?: { latitude: number; longitude: number; name?: string };
  reaction?: { emoji: string };
}

function bodyOf(m: InboundMessage): string {
  switch (m.type) {
    case 'text': return m.text?.body || '';
    case 'button': return m.button?.text || '';
    case 'interactive': return m.interactive?.button_reply?.title || m.interactive?.list_reply?.title || '';
    case 'image': return m.image?.caption ? `📷 ${m.image.caption}` : '📷 Photo';
    case 'video': return m.video?.caption ? `🎥 ${m.video.caption}` : '🎥 Video';
    case 'document': return `📄 ${m.document?.filename || m.document?.caption || 'Document'}`;
    case 'audio': return '🎤 Voice message';
    case 'sticker': return '🙂 Sticker';
    case 'location': return `📍 ${m.location?.name || `${m.location?.latitude}, ${m.location?.longitude}`}`;
    case 'reaction': return `Reacted ${m.reaction?.emoji || ''}`;
    default: return `[${m.type}]`;
  }
}

const tsToIso = (t: string) => new Date(Number(t) * 1000).toISOString();

async function processPayload(payload: WebhookPayload) {
  const statuses: { wamid: string; status: string; timestamp: string; error?: string }[] = [];

  for (const entry of payload.entry || []) {
    for (const change of entry.changes || []) {
      if (change.field !== 'messages') continue;
      const v = change.value;

      for (const m of v.messages || []) {
        const waId = toWaId(m.from);
        const name = v.contacts?.find((c) => c.wa_id === m.from)?.profile?.name || '';
        await handleInbound(waId, name, m);
      }

      for (const s of v.statuses || []) {
        const err = s.errors?.[0];
        statuses.push({
          wamid: s.id,
          status: s.status,
          timestamp: tsToIso(s.timestamp),
          error: err ? err.error_data?.details || err.message || err.title || '' : undefined,
        });
      }
    }
  }

  await applyStatuses(statuses);
}

async function handleInbound(waId: string, name: string, m: InboundMessage) {
  const body = bodyOf(m);
  const at = tsToIso(m.timestamp);
  const existing = await getConversation(waId);

  // Link to a lead; a new number becomes a new WhatsApp lead.
  let leadId = existing?.lead_id || '';
  let assignedTo = existing?.assigned_to || '';
  if (!leadId) {
    let lead = await findLeadByWaId(waId);
    if (!lead) {
      lead = await createLead({
        business_name: name || `+${waId}`,
        whatsapp_number: `+${waId}`,
        phone: `+${waId}`,
        source: 'WhatsApp',
        status: 'Replied',
        added_by: 'whatsapp_inbound',
        notes: 'Created from an incoming WhatsApp message.',
      } as Parameters<typeof createLead>[0]);
    }
    leadId = lead.id;
    assignedTo = assignedTo || lead.assigned_to || '';
  }

  const optOut = isOptOut(body);
  await upsertConversation(
    waId,
    {
      contact_name: name || existing?.contact_name || '',
      lead_id: leadId,
      assigned_to: assignedTo,
      status: 'open',
      last_message_at: at,
      last_inbound_at: at,
      last_preview: body.slice(0, 120),
      unread_count: String((Number(existing?.unread_count) || 0) + 1),
      ...(optOut ? { opted_out: 'TRUE' } : {}),
    },
  );

  await addWaMessages([
    newWaMessage({
      wamid: m.id,
      wa_id: waId,
      lead_id: leadId,
      direction: 'in',
      type: m.type,
      body,
      status: 'received',
      timestamp: at,
      status_at: at,
    }),
  ]);

  await updateLead(leadId, { last_contacted_at: at }).catch(() => null);
  if (optOut) {
    await addActivity({ lead_id: leadId, user_id: 'whatsapp', type: 'opt_out', content: 'Opted out of WhatsApp marketing (sent STOP).' });
  }
}
