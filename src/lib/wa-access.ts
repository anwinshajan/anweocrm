// ============================================================
// WhatsApp access rules
// Permissions are read fresh from the Users tab, so an admin's change
// applies at once instead of after the member logs in again.
// ============================================================

import { getUserById, parsePermissions } from './data/users';
import type { SessionUser, UserPermissions, WaConversation } from './types';

export interface WaAccess {
  isAdmin: boolean;
  inbox: boolean;
  viewAll: boolean;
  campaigns: boolean;
  analytics: boolean;
}

/** Defaults for team members: inbox on, everything else off until an admin grants it. */
export function accessFrom(role: string, p: UserPermissions): WaAccess {
  if (role === 'admin') return { isAdmin: true, inbox: true, viewAll: true, campaigns: true, analytics: true };
  return {
    isAdmin: false,
    inbox: p.can_use_inbox !== false,
    viewAll: !!p.can_view_all_chats,
    campaigns: !!p.can_send_campaigns,
    analytics: !!p.can_view_campaign_analytics,
  };
}

export async function getWaAccess(session: SessionUser): Promise<WaAccess> {
  if (session.role === 'admin') return accessFrom('admin', {});
  const user = await getUserById(session.id);
  if (!user || user.active !== 'TRUE') return { isAdmin: false, inbox: false, viewAll: false, campaigns: false, analytics: false };
  return accessFrom(user.role, parsePermissions(user.permissions));
}

/** Members without "view all" see chats assigned to them and unassigned ones. */
export function canSeeConversation(access: WaAccess, userId: string, c: WaConversation): boolean {
  if (!access.inbox) return false;
  if (access.viewAll) return true;
  return !c.assigned_to || c.assigned_to === userId;
}
