import { withAuth, apiSuccess, apiError, logAction } from '@/lib/api-helpers';
import { getLeads } from '@/lib/data/leads';
import {
  getCampaigns, createCampaign, updateCampaign, getConversations, getWaMessages,
  newWaMessage, recordCampaignSends, leadWaId, computeCampaignStats,
} from '@/lib/data/whatsapp';
import { getWaAccess } from '@/lib/wa-access';
import { sendTemplate, renderTemplate, isWaConfigured, WaApiError } from '@/lib/whatsapp';
import type { Lead, WaMessage } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const MAX_RECIPIENTS = 250; // per campaign run; keeps one request inside the time limit
const LEAD_FIELDS = ['business_name', 'city', 'category', 'website', 'address'] as const;

interface Audience { statuses?: string[]; tags?: string[]; city?: string; mine_only?: boolean }
interface Variable { source: 'field' | 'text'; value: string }

export const GET = withAuth(async ({ session }) => {
  const access = await getWaAccess(session);
  if (!access.campaigns && !access.analytics) return apiError('Forbidden', 403);
  const [campaigns, messages] = await Promise.all([getCampaigns(), getWaMessages()]);
  const stats = computeCampaignStats(campaigns, messages);
  return apiSuccess(access.analytics ? stats : stats.filter((s) => s.created_by === session.id));
});

/** Body: { name, template: { name, language, body, variableCount }, audience, variables, dry_run } */
export const POST = withAuth(async ({ session, req }) => {
  const access = await getWaAccess(session);
  if (!access.campaigns) return apiError('You do not have permission to send campaigns.', 403);

  const b = await req.json();
  const tpl = b.template as { name: string; language: string; body: string; variableCount: number } | undefined;
  const audience: Audience = b.audience || {};
  const variables: Variable[] = b.variables || [];
  if (!tpl?.name) return apiError('Pick a template.');
  if (variables.length < (tpl.variableCount || 0)) return apiError('Fill in every template variable.');

  // ── Audience ──
  const [leads, conversations] = await Promise.all([getLeads(), getConversations()]);
  const optedOut = new Set(conversations.filter((c) => c.opted_out === 'TRUE').map((c) => c.wa_id));
  const seen = new Set<string>();
  const statuses = (audience.statuses || []).filter(Boolean);
  const tags = (audience.tags || []).map((t) => t.toLowerCase()).filter(Boolean);
  const city = (audience.city || '').trim().toLowerCase();
  const ownOnly = audience.mine_only || !access.viewAll;

  let skippedOptOut = 0;
  const recipients: { lead: Lead; waId: string }[] = [];
  for (const lead of leads) {
    if (lead.status === 'Deleted') continue;
    if (ownOnly && lead.assigned_to !== session.id && lead.added_by !== session.id) continue;
    if (statuses.length && !statuses.includes(lead.status)) continue;
    if (tags.length) {
      const lt = (lead.tags || '').toLowerCase().split(',').map((t) => t.trim());
      if (!tags.some((t) => lt.includes(t))) continue;
    }
    if (city && !(lead.city || '').toLowerCase().includes(city)) continue;
    const waId = leadWaId(lead);
    if (waId.length < 10 || seen.has(waId)) continue;
    if (optedOut.has(waId)) { skippedOptOut++; continue; }
    seen.add(waId);
    recipients.push({ lead, waId });
  }

  const paramsFor = (lead: Lead) =>
    variables.slice(0, tpl.variableCount).map((v) =>
      v.source === 'field' && (LEAD_FIELDS as readonly string[]).includes(v.value) ? String(lead[v.value] || '').trim() || 'there' : v.value,
    );

  if (b.dry_run) {
    return apiSuccess({
      count: recipients.length,
      capped: recipients.length > MAX_RECIPIENTS,
      max: MAX_RECIPIENTS,
      skipped_opt_out: skippedOptOut,
      sample: recipients.slice(0, 3).map((r) => ({
        name: r.lead.business_name, wa_id: r.waId, text: renderTemplate(tpl.body, paramsFor(r.lead)),
      })),
    });
  }

  if (!isWaConfigured()) return apiError('WhatsApp Business is not connected yet.', 503);
  if (!recipients.length) return apiError('No leads match this audience.');
  const batch = recipients.slice(0, MAX_RECIPIENTS);

  const campaign = await createCampaign({
    name: (b.name || tpl.name).slice(0, 100),
    template_name: tpl.name,
    template_language: tpl.language,
    audience: JSON.stringify(audience),
    variables: JSON.stringify(variables),
    created_by: session.id,
    total: String(batch.length),
    sent: '0',
    failed: '0',
    status: 'sending',
  });

  // ── Send, 5 at a time ──
  const sends: { message: WaMessage; contactName: string; assignedTo: string }[] = [];
  for (let i = 0; i < batch.length; i += 5) {
    await Promise.all(
      batch.slice(i, i + 5).map(async ({ lead, waId }) => {
        const params = paramsFor(lead);
        const now = new Date().toISOString();
        let wamid = '';
        let error = '';
        try {
          wamid = await sendTemplate(waId, tpl.name, tpl.language, params);
        } catch (e) {
          error = e instanceof WaApiError ? e.message : 'Sending failed';
        }
        sends.push({
          contactName: lead.business_name,
          assignedTo: lead.assigned_to || '',
          message: newWaMessage({
            wamid, wa_id: waId, lead_id: lead.id, direction: 'out', type: 'template',
            body: renderTemplate(tpl.body, params), template_name: tpl.name, campaign_id: campaign.id,
            status: error ? 'failed' : 'sent', error, sent_by: session.id, timestamp: now, status_at: now,
          }),
        });
      }),
    );
  }

  await recordCampaignSends(sends);
  const failed = sends.filter((s) => s.message.status === 'failed').length;
  await updateCampaign(campaign.id, { sent: String(sends.length - failed), failed: String(failed), status: 'done' });
  await logAction(session, 'wa_campaign', `${campaign.name}: ${sends.length - failed} sent, ${failed} failed`);

  const firstError = sends.find((s) => s.message.error)?.message.error || '';
  return apiSuccess({ campaign_id: campaign.id, sent: sends.length - failed, failed, first_error: firstError, left_out: recipients.length - batch.length });
});
