import 'server-only';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { prisma } from '@/shared/lib/prisma';
import { brandingFromOrg, resolveOrgBranding, type OrgBranding } from '@/shared/server/org-branding';
import { getPortalSessionOrNull } from '@/shared/server/portal-session';
import {
  PORTAL_BASE_PATH,
  canPortalAct,
  canPortalConnectNew,
  enabledPortalTabs,
  type PortalTabDefinition,
  type PortalTabId,
} from '../../config/portal-tabs';
import type { PortalNavItem } from '../../components/shell/portal-shell';
import { portalTabsService } from './portal-tabs.service';

export type PortalPageContext = {
  organizationId: string;
  customerId: string;
  approverId: string;
  branding: OrgBranding;
  /** The client's own name, for the header. */
  clientName: string;
  tabs: PortalTabDefinition[];
  nav: PortalNavItem[];
  /** True when the agency lets this client change things on the tab (not just view). */
  canAct: (tabId: PortalTabId) => boolean;
  /** True when the agency lets this client add new social accounts. */
  canConnectNew: boolean;
};

/** `returnTo`: the portal address to open after signing in, for links from an email. */
export async function requirePortalPage(
  tabId?: PortalTabId,
  returnTo?: string
): Promise<PortalPageContext> {
  const session = await getPortalSessionOrNull();
  const headerStore = await headers();
  const hostSlug = headerStore.get('x-podo-org-slug');
  const customDomain = headerStore.get('x-podo-custom-domain');

  if (!session) {
    redirect(returnTo ? `/login?next=${encodeURIComponent(returnTo)}` : '/login');
  }
  if (session.mustChangePassword && !session.agencyPreview) {
    redirect('/approver/change-password');
  }

  const [organization, flags, customer] = await Promise.all([
    prisma.organization.findUnique({
      where: { id: session.organizationId },
      select: { name: true, slug: true, logoUrl: true, primaryColor: true, portalTitle: true },
    }),
    portalTabsService.getClientFlags(session.organizationId, session.customerId),
    prisma.socialCustomer.findFirst({
      where: { id: session.customerId, organizationId: session.organizationId },
      select: { name: true },
    }),
  ]);
  const tabs = enabledPortalTabs(flags);

  // Empty colour = the agency set none, so the portal keeps the admin app's purple.
  const branding = organization
    ? { ...brandingFromOrg(organization), primaryColor: organization.primaryColor?.trim() || '' }
    : ((await resolveOrgBranding({ slug: hostSlug, customDomain })) ??
      brandingFromOrg({ name: 'Client Portal', slug: 'portal' }));

  if (tabs.length === 0) {
    // The agency has hidden every tab: say so instead of showing a bare login form.
    redirect('/login?error=portal-off');
  }

  if (tabId && !tabs.some((tab) => tab.id === tabId)) {
    redirect(tabs[0]!.href);
  }

  const nav: PortalNavItem[] = tabs.map((tab) => ({
    id: tab.id,
    label: tab.label,
    href: tab.href,
  }));

  return {
    organizationId: session.organizationId,
    customerId: session.customerId,
    approverId: session.approverId,
    branding,
    clientName: customer?.name ?? '',
    tabs,
    nav,
    canAct: (id) => canPortalAct(id, flags),
    canConnectNew: canPortalConnectNew(flags),
  };
}

export function portalHomeHref(tabs: PortalTabDefinition[]): string {
  return tabs[0]?.href ?? `${PORTAL_BASE_PATH}/overview`;
}
