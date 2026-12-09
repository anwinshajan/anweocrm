import { withAuth, apiSuccess, apiError } from '@/lib/api-helpers';
import { getConversation, upsertConversation, addWaMessages, newWaMessage, leadWaId } from '@/lib/data/whatsapp';
import { getLeadById, updateLead } from '@/lib/data/leads';
import { addMessage } from '@/lib/data';
import { getWaAccess, canSeeConversation } from '@/lib/wa-access';
import { sendText, sendTemplate, insideReplyWindow, renderTemplate, isWaConfigured, WaApiError } from '@/lib/whatsapp';

export const dynamic = 'force-dynamic';

/**
 * Send one message from the inbox or a lead page.
 * Body: { wa_id? | lead_id?, text? } or { ..., template: { name, language, body, params } }
 */
export const POST = withAuth(async ({ session, req }) => {
  if (!isWaConfigured()) return apiError('WhatsApp Business is not connected yet.', 503);
  const access = await getWaAccess(session);
  if (!access.inbox) return apiError('You do not have access to the WhatsApp inbox.', 403);

  const b = await req.json();
  let waId: string = b.wa_id || '';
  let leadId: string = b.lead_id || '';
  let contactName = '';
  if (!waId && leadId) {
    const lead = await getLeadById(leadId);
    if (!lead) return apiError('Lead not found', 404);
    waId = leadWaId(lead);
    contactName = lead.business_name;
  }
  if (!waId || waId.length < 8) return apiError('This lead has no valid WhatsApp number.');

  const conv = await getConversation(waId);
  if (conv && !canSeeConversation(access, session.id, conv)) return apiError('This chat is assigned to someone else.', 403);
  leadId = leadId || conv?.lead_id || '';

  const text: string = (b.text || '').trim();
  const tpl = b.template as { name: string; language: string; body?: string; params?: string[] } | undefined;
  if (!text && !tpl) return apiError('Write a message or pick a template.');

  if (!tpl && !insideReplyWindow(conv?.last_inbound_at || '')) {
    return apiError('More than 24 hours since the customer last wrote. Send an approved template instead.', 409);
  }
  if (tpl && conv?.opted_out === 'TRUE') {
    return apiError('This contact opted out (sent STOP). Templates cannot be sent to them.', 409);
  }

  const params = tpl?.params || [];
  const shown = tpl ? renderTemplate(tpl.body || `[template: ${tpl.name}]`, params) : text;
  let wamid = '';
  try {
    wamid = tpl ? await sendTemplate(waId, tpl.name, tpl.language, params) : await sendText(waId, text);
  } catch (e) {
    const msg = e instanceof WaApiError ? e.message : 'Sending failed';
    return apiError(msg, 502);
  }

  const now = new Date().toISOString();
  const message = newWaMessage({
    wamid, wa_id: waId, lead_id: leadId, direction: 'out',
    type: tpl ? 'template' : 'text', body: shown, template_name: tpl?.name || '',
    status: 'sent', sent_by: session.id, timestamp: now, status_at: now,
  });
  await addWaMessages([message]);
  const updated = await upsertConversation(
    waId,
    {
      last_message_at: now,
      last_preview: shown.slice(0, 120),
      ...(conv && !conv.assigned_to ? { assigned_to: session.id } : {}), // replying claims an unassigned chat
    },
    { contact_name: contactName, lead_id: leadId, assigned_to: session.id },
  );

  if (leadId) {
    // Keep the lead's history and "last contacted" in step with the classic Messages log.
    await Promise.all([
      addMessage({ lead_id: leadId, user_id: session.id, direction: 'sent', message_text: shown, template_used: tpl?.name || 'whatsapp_api' }),
      getLeadById(leadId).then((l) =>
        l ? updateLead(leadId, { last_contacted_at: now, last_messaged_by: session.id, first_messaged_by: l.first_messaged_by || session.id }) : null,
      ),
    ]).catch(() => null);
  }

  return apiSuccess({ message, conversation: { ...updated, can_reply_free: insideReplyWindow(updated.last_inbound_at) } }, 201);
});
