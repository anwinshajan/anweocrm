import { withAuth, apiSuccess, apiError } from '@/lib/api-helpers';
import { getCampaigns, getWaMessages, getConversations, computeCampaignStats, computeMemberStats } from '@/lib/data/whatsapp';
import { getActiveUsers } from '@/lib/data';
import { getWaAccess } from '@/lib/wa-access';

export const dynamic = 'force-dynamic';

export const GET = withAuth(async ({ session }) => {
  const access = await getWaAccess(session);
  if (!access.analytics) return apiError('You do not have access to campaign analytics.', 403);
  const [campaigns, messages, conversations, users] = await Promise.all([
    getCampaigns(), getWaMessages(), getConversations(), getActiveUsers(),
  ]);
  const since = Date.now() - 30 * 24 * 60 * 60 * 1000;
  const recent = messages.filter((m) => new Date(m.timestamp).getTime() >= since);
  const byDay = new Map<string, { day: string; sent: number; received: number }>();
  for (const m of recent) {
    const day = m.timestamp.slice(0, 10);
    const d = byDay.get(day) || { day, sent: 0, received: 0 };
    if (m.direction === 'in') d.received++; else d.sent++;
    byDay.set(day, d);
  }
  return apiSuccess({
    campaigns: computeCampaignStats(campaigns, messages),
    members: computeMemberStats(campaigns, messages, conversations).map((m) => ({
      ...m, username: users.find((u) => u.id === m.user_id)?.username || m.user_id,
    })),
    daily: Array.from(byDay.values()).sort((a, b) => a.day.localeCompare(b.day)),
    totals: {
      chats: conversations.length,
      open_chats: conversations.filter((c) => c.status === 'open').length,
      unassigned: conversations.filter((c) => !c.assigned_to && c.status === 'open').length,
      opted_out: conversations.filter((c) => c.opted_out === 'TRUE').length,
      sent_30d: recent.filter((m) => m.direction === 'out').length,
      received_30d: recent.filter((m) => m.direction === 'in').length,
    },
  });
});
