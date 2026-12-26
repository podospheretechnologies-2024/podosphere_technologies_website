import 'server-only';
import type { Organization } from '@/generated/prisma/client';
import { getAccess } from './access';

// Every request belongs to one organization: the signed-in user's, or the one a platform
// admin is viewing with "login as owner", so data and rights always match. Route handlers and
// pages call this; without a valid session it throws 401 (API) / the dashboard
// layout redirects to /login first (pages).
export async function getCurrentOrganization(): Promise<Organization> {
  return (await getAccess()).organization;
}
