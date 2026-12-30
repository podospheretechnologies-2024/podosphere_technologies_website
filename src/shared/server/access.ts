import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import { getCurrentUser } from '@/modules/auth/server/session';
import { cookies } from 'next/headers';
import { HttpError } from './http-error';
import type { User, Organization } from '@/generated/prisma/client';

/**
 * Per-client permission matrix (SocialClientMember.permissions for MEMBER; OWNER/ADMIN bypass).
 *
 * Roles
 * - OWNER / ADMIN: full access to every client in the organization (`can()` always true).
 * - MEMBER: only clients listed in SocialClientMember; each row carries a permissions[] string list.
 * - Platform admin impersonating: acts as the target user (same role/permissions as them).
 *
 * Rule: any granted permission implies `view` on that client (see `can()` below).
 *
 * Permission meanings
 * - view       — see the client and its read-only surfaces
 * - draft      — create / edit draft posts
 * - publish    — schedule or publish posts
 * - approve    — manage client approvers and magic links; act on approval workflows
 * - inbox      — read and reply in the social inbox
 * - ads_view   — view ad accounts / campaigns / insights
 * - ads_manage — create or mutate ads entities
 * - leads      — view and manage leads
 * - reports    — view / generate client reports
 */
export type ClientPermission =
  | 'view'
  | 'draft'
  | 'publish'
  | 'approve'
  | 'inbox'
  | 'ads_view'
  | 'ads_manage'
  | 'leads'
  | 'reports';

/** One permission, or a list where any one of them is enough. */
export type PermissionNeed = ClientPermission | ClientPermission[];

export interface AccessContext {
  user: User;
  organization: Organization;
  role: 'OWNER' | 'ADMIN' | 'MEMBER';
  isPlatformAdmin: boolean;
  impersonatedBy: string | null;
  /** 'all' for OWNER/ADMIN; otherwise the customer ids this member can see. */
  clientIds: 'all' | string[];
  /** The clients where this MEMBER sees only their own chats and leads. Not set for OWNER/ADMIN. */
  ownOnly?: Map<string, { seeUnassigned: boolean }>;
  can(permission: ClientPermission, customerId: string | null): boolean;
}

export async function getAccess(): Promise<AccessContext> {
  let user = await getCurrentUser();
  if (!user) {
    throw new HttpError(401, 'Please log in');
  }

  let impersonatedBy: string | null = null;
  const cookieStore = await cookies();
  const impersonateId = cookieStore.get('podo_impersonate')?.value;

  if (impersonateId && user.isPlatformAdmin) {
    const targetUser = await prisma.user.findUnique({
      where: { id: impersonateId },
      include: { organization: true },
    });
    if (targetUser) {
      impersonatedBy = user.id;
      user = targetUser;
    }
  }

  const memberPerms = new Map<string, string[]>();
  let clientIds: 'all' | string[] = 'all';
  let ownOnly: AccessContext['ownOnly'];

  if (user.role === 'MEMBER') {
    const memberships = await prisma.socialClientMember.findMany({
      where: { userId: user.id },
      include: {
        customer: {
          select: {
            chatAssignSettings: { select: { ownOnly: true, membersSeeUnassigned: true } },
          },
        },
      },
    });
    clientIds = memberships.map((m) => m.customerId);
    for (const m of memberships) {
      const perms = Array.isArray(m.permissions) ? m.permissions : [];
      memberPerms.set(m.customerId, perms as string[]);
    }
    ownOnly = new Map(
      memberships.flatMap(({ customerId, customer }) => {
        const settings = customer?.chatAssignSettings;
        return settings?.ownOnly
          ? [[customerId, { seeUnassigned: settings.membersSeeUnassigned }] as const]
          : [];
      })
    );
  }

  return {
    user,
    organization: user.organization,
    role: user.role,
    isPlatformAdmin: user.isPlatformAdmin,
    impersonatedBy,
    clientIds,
    ownOnly,
    can(permission: ClientPermission, customerId: string | null): boolean {
      if (user.role === 'OWNER' || user.role === 'ADMIN') return true;
      if (!customerId) return false;
      const perms = memberPerms.get(customerId) || [];
      if (perms.includes(permission)) return true;
      // Any permission implies view access
      if (permission === 'view' && perms.length > 0) return true;
      return false;
    },
  };
}

export async function requireRole(min: 'ADMIN' | 'OWNER'): Promise<AccessContext> {
  const ctx = await getAccess();
  if (ctx.role === 'MEMBER' || (min === 'OWNER' && ctx.role === 'ADMIN')) {
    throw new HttpError(403, 'You do not have permission to perform this action');
  }
  return ctx;
}

export async function requireClient(customerId: string, p: PermissionNeed): Promise<AccessContext> {
  const ctx = await getAccess();
  if (![p].flat().some((permission) => ctx.can(permission, customerId))) {
    throw new HttpError(404, 'Not found'); // 404 to avoid leaking client existence
  }
  return ctx;
}

export async function requirePlatformAdmin(): Promise<AccessContext> {
  const ctx = await getAccess();
  if (!ctx.isPlatformAdmin) {
    throw new HttpError(404, 'Not found');
  }
  return ctx;
}
