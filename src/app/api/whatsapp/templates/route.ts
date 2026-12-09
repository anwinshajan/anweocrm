import { withAuth, apiSuccess, apiError } from '@/lib/api-helpers';
import { getWaAccess } from '@/lib/wa-access';
import { listTemplates, isWaConfigured } from '@/lib/whatsapp';

export const dynamic = 'force-dynamic';

// Approved templates only; they are created and approved in WhatsApp Manager.
export const GET = withAuth(async ({ session }) => {
  const access = await getWaAccess(session);
  if (!access.inbox && !access.campaigns) return apiError('Forbidden', 403);
  if (!isWaConfigured()) return apiError('WhatsApp Business is not connected yet.', 503);
  const all = await listTemplates();
  return apiSuccess(all.filter((t) => t.status === 'APPROVED'));
});
