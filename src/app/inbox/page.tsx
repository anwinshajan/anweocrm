import { getSession } from '@/lib/auth';
import { redirect } from 'next/navigation';
import { getActiveUsers } from '@/lib/data';
import { getWaAccess } from '@/lib/wa-access';
import InboxClient from './InboxClient';

export const dynamic = 'force-dynamic';

export default async function InboxPage() {
  const session = await getSession();
  if (!session) redirect('/login');
  const [access, users] = await Promise.all([getWaAccess(session), getActiveUsers()]);
  if (!access.inbox) {
    return (
      <div className="p-10 text-[var(--text-secondary)]">
        You don&apos;t have access to the WhatsApp inbox. Ask an admin to turn on &quot;WhatsApp inbox&quot; for your account.
      </div>
    );
  }
  return (
    <InboxClient
      me={session.id}
      access={access}
      users={users.map((u) => ({ id: u.id, username: u.username }))}
    />
  );
}
