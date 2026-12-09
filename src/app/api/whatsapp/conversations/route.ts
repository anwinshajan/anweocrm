import { withAuth, apiSuccess, apiError } from '@/lib/api-helpers';
import { getConversations } from '@/lib/data/whatsapp';
import { getWaAccess, canSeeConversation } from '@/lib/wa-access';
import { isWaConfigured, insideReplyWindow } from '@/lib/whatsapp';

export const dynamic = 'force-dynamic';

// List the chats this member may see, newest first.
export const GET = withAuth(async ({ session }) => {
  const access = await getWaAccess(session);
  if (!access.inbox) return apiError('You do not have access to the WhatsApp inbox.', 403);
  const all = await getConversations();
  const visible = all
    .filter((c) => canSeeConversation(access, session.id, c))
    .map((c) => ({ ...c, can_reply_free: insideReplyWindow(c.last_inbound_at) }))
    .sort((a, b) => b.last_message_at.localeCompare(a.last_message_at));
  return apiSuccess({ conversations: visible, access, configured: isWaConfigured() });
});
