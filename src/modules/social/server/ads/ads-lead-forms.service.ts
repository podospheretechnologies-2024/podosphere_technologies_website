import 'server-only';
import { decrypt } from '@/shared/lib/crypto';
import { prisma } from '@/shared/lib/prisma';
import { scopeWhere, type ClientScope } from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import type { AdsLeadForm, AdsLeadFormPage } from '../../types/ads';
import { GraphApiError, graphGetAll } from '../integrations/providers/meta/graph-client';
import { adsGraphConfig } from './ads.service';

interface AccountOwner {
  organizationId: string;
  customerId: string | null;
}

interface GraphLeadForm {
  id: string;
  name?: string;
  status?: string;
  leads_count?: number;
  created_time?: string;
}

const PAGE_FIELDS = { internalId: true, name: true, accessToken: true } as const;

/** Connected Facebook Pages of the client that owns the ad account, never of another client. */
const pagesOf = ({ organizationId, customerId }: AccountOwner) => ({
  organizationId,
  customerId,
  providerIdentifier: 'facebook',
  deletedAt: null,
  disabled: false,
  inBetweenSteps: false,
});

/** The words for a Page whose forms could not be read. Meta's own text can repeat the token. */
function readError(error: unknown): string {
  if (error instanceof GraphApiError) {
    if (error.isAuthError) return 'Connect this Page again on the Channels page.';
    if (error.isPermissionError) return 'Meta does not let us read the lead forms of this Page.';
    if (error.isRateLimitError) return 'Meta is busy. Try again in a few minutes.';
  }
  return 'Meta did not give the lead forms of this Page.';
}

async function formsOfPage(page: {
  internalId: string;
  accessToken: string;
}): Promise<AdsLeadForm[]> {
  const forms = await graphGetAll<GraphLeadForm>(
    adsGraphConfig(),
    `${page.internalId}/leadgen_forms`,
    decrypt(page.accessToken),
    { fields: 'id,name,status,leads_count,created_time', limit: 100 }
  );
  return forms.map((form) => ({
    id: form.id,
    name: form.name ?? form.id,
    status: form.status ?? '',
    leadsCount: form.leads_count ?? null,
    createdTime: form.created_time ?? null,
  }));
}

/** Lead forms of the client's connected Facebook Pages. One Page that fails does not hide the others. */
export async function adsLeadForms(
  scope: ClientScope,
  accountId: string
): Promise<AdsLeadFormPage[]> {
  const account = await prisma.adAccount.findFirst({
    where: { externalId: accountId, ...scopeWhere(scope) },
    select: { organizationId: true, customerId: true },
  });
  if (!account) throw new HttpError(404, 'Ad account not found in this workspace');
  const pages = await prisma.socialIntegration.findMany({
    where: pagesOf(account),
    select: PAGE_FIELDS,
    orderBy: { name: 'asc' },
  });
  return Promise.all(
    pages.map(async (page) => {
      const row = { pageId: page.internalId, pageName: page.name };
      try {
        return { ...row, forms: await formsOfPage(page), error: null };
      } catch (error) {
        return { ...row, forms: [], error: readError(error) };
      }
    })
  );
}

/** Refuses a Page of another client and a form that is not on that Page or not active. */
export async function requireActiveLeadForm(
  account: AccountOwner,
  pageId: string,
  formId: string
): Promise<void> {
  const page = await prisma.socialIntegration.findFirst({
    where: { ...pagesOf(account), internalId: pageId },
    select: PAGE_FIELDS,
  });
  if (!page) throw new HttpError(404, 'This Page is not connected for this client');
  const forms = await formsOfPage(page).catch((error) => {
    throw new HttpError(502, readError(error));
  });
  const form = forms.find((item) => item.id === formId);
  if (!form) throw new HttpError(404, 'This lead form is not on this Page');
  if (form.status !== 'ACTIVE') throw new HttpError(422, 'This lead form is not active');
}
