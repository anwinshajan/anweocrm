import { withAuth, apiSuccess, apiError, logAction } from '@/lib/api-helpers';
import { getConversation, getWaMessagesFor, upsertConversation } from '@/lib/data/whatsapp';
import { getWaAccess, canSeeConversation } from '@/lib/wa-access';
import { insideReplyWindow, markRead } from '@/lib/whatsapp';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ waId: string }> };

// Messages of one chat; opening it clears the unread count.
export const GET = withAuth(async ({ session }, { params }: Ctx) => {
  const { waId } = await params;
  const access = await getWaAccess(session);
  const conv = await getConversation(waId);
  if (!conv) return apiError('Chat not found', 404);
  if (!canSeeConversation(access, session.id, conv)) return apiError('Forbidden', 403);

  const messages = await getWaMessagesFor(waId);
  if (Number(conv.unread_count) > 0) {
    await upsertConversation(waId, { unread_count: '0' });
    const lastIn = [...messages].reverse().find((m) => m.direction === 'in');
    if (lastIn?.wamid) await markRead(lastIn.wamid); // blue ticks for the customer
  }
  return apiSuccess({
    conversation: { ...conv, unread_count: '0', can_reply_free: insideReplyWindow(conv.last_inbound_at) },
    messages,
  });
});

// Assign, claim, close or reopen a chat.
export const PATCH = withAuth(async ({ session, req }, { params }: Ctx) => {
  const { waId } = await params;
  const access = await getWaAccess(session);
  const conv = await getConversation(waId);
  if (!conv) return apiError('Chat not found', 404);
  if (!canSeeConversation(access, session.id, conv)) return apiError('Forbidden', 403);

  const body = await req.json();
  const updates: Record<string, string> = {};

  if (typeof body.assigned_to === 'string') {
    const target = body.assigned_to;
    const selfClaim = target === session.id || (target === '' && conv.assigned_to === session.id);
    if (!selfClaim && !access.viewAll) return apiError('Only admins and members who can see all chats can assign to others.', 403);
    updates.assigned_to = target;
  }
  if (body.status === 'open' || body.status === 'closed') updates.status = body.status;
  if (!Object.keys(updates).length) return apiError('Nothing to update');

  const updated = await upsertConversation(waId, updates);
  await logAction(session, 'wa_chat_update', `${waId}: ${JSON.stringify(updates)}`);
  return apiSuccess(updated);
});
