import 'server-only';
import { decrypt } from '@/shared/lib/crypto';
import { prisma } from '@/shared/lib/prisma';
import type { ClientScope } from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import type { AdsLeadForm, AdsLeadFormPage, AdsLeadFormsResult } from '../../types/ads';
import { GraphApiError, graphGetAll } from '../integrations/providers/meta/graph-client';
import { readSaved, savedOrLoad } from '../saved-answers/saved-answer';
import { adsGraphConfig } from './ads-graph';
import { scopedAccount, type AdsReadOptions } from './ads-read';
import { afterResponse, metaRef } from './ads-sync';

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

type SavedForms = { pages: AdsLeadFormPage[] };
type PageRow = { internalId: string; name: string; accessToken: string };

/** One Page that fails does not hide the others, and keeps the forms we knew. */
async function readForms(pages: PageRow[], saved: SavedForms | null): Promise<SavedForms> {
  return {
    pages: await Promise.all(
      pages.map(async (page): Promise<AdsLeadFormPage> => {
        const row = { pageId: page.internalId, pageName: page.name };
        try {
          return { ...row, forms: await formsOfPage(page), error: null };
        } catch (error) {
          const known = saved?.pages.find((item) => item.pageId === page.internalId);
          return { ...row, forms: known?.forms ?? [], error: readError(error) };
        }
      })
    ),
  };
}

/** Lead forms of the client's connected Facebook Pages, from our database. */
export async function adsLeadForms(
  scope: ClientScope,
  accountId: string,
  options: AdsReadOptions = {}
): Promise<AdsLeadFormsResult> {
  const account = await scopedAccount(scope, accountId);
  const pages = await prisma.socialIntegration.findMany({
    where: pagesOf(account),
    select: PAGE_FIELDS,
    orderBy: { name: 'asc' },
  });
  if (pages.length === 0) return { pages: [], readAt: null, refreshing: false, notice: null };
  const ref = metaRef(account, 'lead_forms');
  const { payload: saved } = await readSaved<SavedForms>(ref);
  const known = new Map(saved?.pages.map((page) => [page.pageId, page]));
  const incomplete = pages.some(({ internalId }) => known.get(internalId)?.error !== null);
  const { answer, info } = await savedOrLoad<SavedForms>(ref, () => readForms(pages, saved), {
    source: 'Meta',
    // A Page that is new here, or that failed, is not left like that for a day.
    ...(incomplete ? { maxAgeMs: 0 } : {}),
    later: afterResponse,
    ...options,
  });
  // The Pages of the client now: one that moved to another client is never shown from the saved answer.
  const read = new Map(answer.payload.pages.map((page) => [page.pageId, page]));
  return {
    pages: pages.flatMap((page) => {
      const forms = read.get(page.internalId);
      return forms ? [{ ...forms, pageName: page.name }] : [];
    }),
    ...info,
  };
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
