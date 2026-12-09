import { getSession } from '@/lib/auth';
import { redirect } from 'next/navigation';
import { getConfigList } from '@/lib/data';
import { getWaAccess } from '@/lib/wa-access';
import CampaignsClient from './CampaignsClient';

export const dynamic = 'force-dynamic';

export default async function CampaignsPage() {
  const session = await getSession();
  if (!session) redirect('/login');
  const [access, statuses] = await Promise.all([getWaAccess(session), getConfigList('lead_status')]);
  if (!access.campaigns && !access.analytics) {
    return (
      <div className="p-10 text-[var(--text-secondary)]">
        You don&apos;t have access to WhatsApp campaigns. Ask an admin to turn on &quot;Send campaigns&quot; or &quot;Campaign analytics&quot; for your account.
      </div>
    );
  }
  return <CampaignsClient access={access} statuses={statuses.filter((s) => s.active !== 'FALSE').map((s) => s.value)} />;
}
