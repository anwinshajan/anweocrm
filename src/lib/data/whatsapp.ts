// ============================================================
// Data Access Layer — WhatsApp conversations, messages, campaigns
// ============================================================

import { v4 as uuidv4 } from 'uuid';
import {
  readObjects,
  appendRows,
  updateRow,
  getHeaders,
  ensureTab,
  invalidateCache,
} from './sheets-base';
import { TABS, HEADERS } from './tabs';
import { getLeads } from './leads';
import { toWaId } from '../whatsapp';
import type { WaConversation, WaMessage, WaCampaign, Lead } from '../types';

// Create the tabs (with headers) once per server instance, before the first write.
const ensured = new Set<string>();
async function ensure(tab: string) {
  if (ensured.has(tab)) return;
  await ensureTab(process.env.GOOGLE_SHEET_ID || '', tab, HEADERS[tab]);
  ensured.add(tab);
}

function toRow(tab: string, obj: Record<string, string>): string[] {
  return HEADERS[tab].map((h) => obj[h] ?? '');
}

async function updateByIndex<T extends Record<string, string>>(tab: string, items: T[], index: number, updated: T) {
  const headers = await getHeaders(tab);
  await updateRow(tab, index + 2, headers.length ? headers : HEADERS[tab], updated);
  items[index] = updated;
}

// ─── Lead lookup ─────────────────────────────────────────────

export async function findLeadByWaId(waId: string, leads?: Lead[]): Promise<Lead | null> {
  const all = leads ?? (await getLeads());
  return (
    all.find(
      (l) =>
        l.status !== 'Deleted' &&
        ((l.whatsapp_number && toWaId(l.whatsapp_number) === waId) || (l.phone && toWaId(l.phone) === waId)),
    ) ?? null
  );
}

export function leadWaId(lead: Lead): string {
  return toWaId(lead.whatsapp_number || lead.phone || '');
}

// ─── Conversations ───────────────────────────────────────────

export async function getConversations(): Promise<WaConversation[]> {
  return readObjects<WaConversation>(TABS.WA_CONVERSATIONS);
}

export async function getConversation(waId: string): Promise<WaConversation | null> {
  return (await getConversations()).find((c) => c.wa_id === waId) ?? null;
}

/** Create the conversation if new, otherwise merge the updates in. */
export async function upsertConversation(
  waId: string,
  updates: Partial<WaConversation>,
  onCreate: Partial<WaConversation> = {},
): Promise<WaConversation> {
  await ensure(TABS.WA_CONVERSATIONS);
  invalidateCache(TABS.WA_CONVERSATIONS);
  const all = await getConversations();
  const index = all.findIndex((c) => c.wa_id === waId);
  if (index === -1) {
    const now = new Date().toISOString();
    const conv: WaConversation = {
      wa_id: waId,
      contact_name: '',
      lead_id: '',
      assigned_to: '',
      status: 'open',
      opted_out: 'FALSE',
      last_message_at: now,
      last_inbound_at: '',
      last_preview: '',
      unread_count: '0',
      created_at: now,
      ...onCreate,
      ...stripUndefined(updates),
    };
    await appendRows(TABS.WA_CONVERSATIONS, [toRow(TABS.WA_CONVERSATIONS, conv)]);
    return conv;
  }
  const updated = { ...all[index], ...stripUndefined(updates) } as WaConversation;
  await updateByIndex(TABS.WA_CONVERSATIONS, all, index, updated);
  return updated;
}

function stripUndefined<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
}

// ─── Messages ────────────────────────────────────────────────

export async function getWaMessages(): Promise<WaMessage[]> {
  return readObjects<WaMessage>(TABS.WA_MESSAGES);
}

export async function getWaMessagesFor(waId: string): Promise<WaMessage[]> {
  return (await getWaMessages())
    .filter((m) => m.wa_id === waId)
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp));
}

export function newWaMessage(data: Partial<WaMessage>): WaMessage {
  const now = new Date().toISOString();
  return {
    id: uuidv4(),
    wamid: '',
    wa_id: '',
    lead_id: '',
    direction: 'out',
    type: 'text',
    body: '',
    template_name: '',
    campaign_id: '',
    status: 'sent',
    error: '',
    sent_by: '',
    timestamp: now,
    status_at: now,
    ...stripUndefined(data),
  };
}

export async function addWaMessages(msgs: WaMessage[]): Promise<void> {
  if (!msgs.length) return;
  await ensure(TABS.WA_MESSAGES);
  await appendRows(TABS.WA_MESSAGES, msgs.map((m) => toRow(TABS.WA_MESSAGES, m)));
}

const STATUS_RANK: Record<string, number> = { sent: 1, delivered: 2, read: 3 };

/** Apply delivery receipts from the webhook. Statuses only move forward; failed always wins. */
export async function applyStatuses(
  updates: { wamid: string; status: string; timestamp: string; error?: string }[],
): Promise<WaMessage[]> {
  if (!updates.length) return [];
  invalidateCache(TABS.WA_MESSAGES);
  const all = await getWaMessages();
  const changed: WaMessage[] = [];
  for (const u of updates) {
    const index = all.findIndex((m) => m.wamid === u.wamid);
    if (index === -1) continue;
    const cur = all[index];
    const forward = (STATUS_RANK[u.status] || 0) > (STATUS_RANK[cur.status] || 0);
    if (u.status !== 'failed' && !forward) continue;
    if (cur.status === 'failed') continue;
    const updated = { ...cur, status: u.status, status_at: u.timestamp, error: u.error || cur.error };
    await updateByIndex(TABS.WA_MESSAGES, all, index, updated);
    changed.push(updated);
  }
  return changed;
}

// ─── Campaigns ───────────────────────────────────────────────

export async function getCampaigns(): Promise<WaCampaign[]> {
  return readObjects<WaCampaign>(TABS.WA_CAMPAIGNS);
}

export async function createCampaign(data: Partial<WaCampaign>): Promise<WaCampaign> {
  await ensure(TABS.WA_CAMPAIGNS);
  const c = { ...data, id: uuidv4(), created_at: new Date().toISOString() } as WaCampaign;
  await appendRows(TABS.WA_CAMPAIGNS, [toRow(TABS.WA_CAMPAIGNS, c)]);
  return c;
}

export async function updateCampaign(id: string, updates: Partial<WaCampaign>): Promise<void> {
  invalidateCache(TABS.WA_CAMPAIGNS);
  const all = await getCampaigns();
  const index = all.findIndex((c) => c.id === id);
  if (index === -1) return;
  await updateByIndex(TABS.WA_CAMPAIGNS, all, index, { ...all[index], ...stripUndefined(updates) } as WaCampaign);
}

// ─── Analytics ───────────────────────────────────────────────

export interface CampaignStats {
  id: string;
  name: string;
  template_name: string;
  created_by: string;
  created_at: string;
  total: number;
  sent: number;
  delivered: number;
  read: number;
  replied: number;
  failed: number;
}

/** Delivered counts read too; replied = the contact wrote back after the campaign message. */
export function computeCampaignStats(campaigns: WaCampaign[], messages: WaMessage[]): CampaignStats[] {
  const inboundBy = new Map<string, string[]>();
  for (const m of messages) {
    if (m.direction !== 'in') continue;
    const list = inboundBy.get(m.wa_id) || [];
    list.push(m.timestamp);
    inboundBy.set(m.wa_id, list);
  }
  return campaigns
    .map((c) => {
      const out = messages.filter((m) => m.campaign_id === c.id && m.direction === 'out');
      const ok = out.filter((m) => m.status !== 'failed');
      const replied = ok.filter((m) => (inboundBy.get(m.wa_id) || []).some((t) => t > m.timestamp)).length;
      return {
        id: c.id,
        name: c.name,
        template_name: c.template_name,
        created_by: c.created_by,
        created_at: c.created_at,
        total: Number(c.total) || out.length,
        sent: ok.length,
        delivered: ok.filter((m) => m.status === 'delivered' || m.status === 'read').length,
        read: ok.filter((m) => m.status === 'read').length,
        replied,
        failed: out.length - ok.length,
      };
    })
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export interface MemberStats {
  user_id: string;
  messages_sent: number;
  campaign_messages: number;
  chats_assigned: number;
  chats_replied: number; // chats where this member sent at least one reply after an inbound
  campaigns: number;
}

export function computeMemberStats(
  campaigns: WaCampaign[],
  messages: WaMessage[],
  conversations: WaConversation[],
): MemberStats[] {
  const map = new Map<string, MemberStats>();
  const get = (id: string) => {
    if (!map.has(id)) {
      map.set(id, { user_id: id, messages_sent: 0, campaign_messages: 0, chats_assigned: 0, chats_replied: 0, campaigns: 0 });
    }
    return map.get(id)!;
  };
  const repliedChats = new Map<string, Set<string>>();
  for (const m of messages) {
    if (m.direction !== 'out' || !m.sent_by) continue;
    const s = get(m.sent_by);
    s.messages_sent++;
    if (m.campaign_id) s.campaign_messages++;
    else {
      const set = repliedChats.get(m.sent_by) || new Set<string>();
      set.add(m.wa_id);
      repliedChats.set(m.sent_by, set);
    }
  }
  for (const [uid, set] of repliedChats) get(uid).chats_replied = set.size;
  for (const c of conversations) if (c.assigned_to) get(c.assigned_to).chats_assigned++;
  for (const c of campaigns) if (c.created_by) get(c.created_by).campaigns++;
  return Array.from(map.values()).sort((a, b) => b.messages_sent - a.messages_sent);
}

/**
 * After a campaign: store the messages and create/refresh chats in as few sheet calls as possible.
 * New chats go in one append; existing chats are updated row by row.
 */
export async function recordCampaignSends(
  sends: { message: WaMessage; contactName: string; assignedTo: string }[],
): Promise<void> {
  if (!sends.length) return;
  await addWaMessages(sends.map((s) => s.message));
  await ensure(TABS.WA_CONVERSATIONS);
  invalidateCache(TABS.WA_CONVERSATIONS);
  const all = await getConversations();
  const byId = new Map(all.map((c, i) => [c.wa_id, i]));
  const fresh: WaConversation[] = [];
  for (const s of sends) {
    if (s.message.status === 'failed') continue;
    const m = s.message;
    const index = byId.get(m.wa_id);
    if (index === undefined) {
      fresh.push({
        wa_id: m.wa_id, contact_name: s.contactName, lead_id: m.lead_id, assigned_to: s.assignedTo,
        status: 'open', opted_out: 'FALSE', last_message_at: m.timestamp, last_inbound_at: '',
        last_preview: m.body.slice(0, 120), unread_count: '0', created_at: m.timestamp,
      });
      byId.set(m.wa_id, -1);
    } else if (index >= 0) {
      await updateByIndex(TABS.WA_CONVERSATIONS, all, index, {
        ...all[index], last_message_at: m.timestamp, last_preview: m.body.slice(0, 120),
      });
    }
  }
  if (fresh.length) {
    await appendRows(TABS.WA_CONVERSATIONS, fresh.map((c) => toRow(TABS.WA_CONVERSATIONS, c)));
  }
}
