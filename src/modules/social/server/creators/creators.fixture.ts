import { fakeTable } from '../post-sales/post-sales.fake-db';

/** Tables and rows for the tests of the Creator desk. All names are made up. */
type Row = Record<string, unknown>;
export type FakeDb = Record<string, ReturnType<typeof fakeTable>>;

export const ORG = 'org-a';
export const A = { organizationId: ORG, customerId: 'client-a' };
export const B = { organizationId: ORG, customerId: 'client-b' };
/** Another agency. */
export const C = { organizationId: 'org-b', customerId: 'client-c' };

const TABLES = [
  ...['socialCreator', 'socialCreatorCollab', 'socialCreatorDeliverable', 'socialCreatorCode'],
  ...['socialShortLink', 'socialPostSale', 'socialShopifyStore', 'socialCustomer', 'socialMedia'],
  ...['socialPost', 'socialSalesCode', 'socialIntegration', 'user'],
];

export function resetDb(db: FakeDb) {
  for (const table of TABLES) db[table] = fakeTable();
  db.socialCustomer!.rows.push(
    { id: 'client-a', name: 'Asha', organizationId: ORG, deletedAt: null },
    { id: 'client-b', name: 'Bela', organizationId: ORG, deletedAt: null },
    { id: 'client-c', name: 'Chand', organizationId: 'org-b', deletedAt: null }
  );
  db.user!.rows.push({ id: 'u1', name: 'Riya', email: 'riya@agency.test', organizationId: ORG });
}

/** Works for the steps of a list and for a function that gets the transaction. */
export const transactionOf = (db: FakeDb) => (steps: unknown) =>
  typeof steps === 'function' ? steps(db) : Promise.all(steps as Promise<unknown>[]);

export const decimal = (value: number) => ({ toNumber: () => value });

export function rowsOf(db: FakeDb) {
  const push = (table: string, row: Row) => {
    db[table]!.rows.push(row);
    return row;
  };
  return {
    creator: (id: string, extra: Row = {}) =>
      push('socialCreator', {
        ...{ id, organizationId: ORG, name: `Creator ${id}`, instagram: `${id}.makes` },
        ...{ youtube: null, otherHandle: null, city: 'Jaipur', notes: `Notes on ${id}` },
        ...{ phone: '+91 90000 00000', email: `${id}@mail.test` },
        ...{ createdAt: new Date('2026-12-01'), updatedAt: new Date('2026-12-01') },
        ...extra,
      }),
    collab: (id: string, creatorId: string, extra: Row = {}) =>
      push('socialCreatorCollab', {
        ...{ ...A, id, creatorId, title: `Work ${id}`, stage: 'agreed', dealType: 'paid' },
        ...{ feeAmount: null, commissionPercent: null, productValue: null, agreedNote: null },
        ...{ shortLinkId: null, stageChangedAt: new Date('2026-12-27T06:00:00Z') },
        ...{ createdAt: new Date('2026-12-01'), updatedAt: new Date('2026-12-01') },
        ...extra,
      }),
    deliverable: (id: string, collabId: string, extra: Row = {}) =>
      push('socialCreatorDeliverable', {
        ...{ ...A, id, collabId, kind: 'reel', status: 'due', dueDate: null, postUrl: null },
        ...{ postedAt: null, disclosure: 'not_checked', mediaId: null, reuseAllowed: false },
        ...{ reuseScope: null, reuseProof: null, reuseUntil: null, reuseById: null },
        ...{ reuseAt: null, statusChangedAt: new Date('2026-12-27T06:00:00Z') },
        updatedAt: new Date('2026-12-01'),
        ...extra,
      }),
    code: (code: string, collabId: string, extra: Row = {}) =>
      push('socialCreatorCode', {
        ...{ ...A, id: `code-${code}`, collabId, code },
        ...{ startsAt: new Date('2026-12-01T00:00:00Z'), createdAt: new Date('2026-12-01') },
        ...extra,
      }),
    link: (trackKey: string, extra: Row = {}) =>
      push('socialShortLink', {
        ...{ ...A, id: `link-${trackKey}`, trackKey, kind: 'creator', code: 'Ab3dE6gh' },
        ...{ targetUrl: 'https://asha.in/', utmCampaign: 'creator-priya', clicks: 9 },
        ...{ postGroup: null, integrationId: null, utmSource: 'creator', deletedAt: null },
        ...extra,
      }),
    sale: (creatorCollabId: string | null, creatorMatch: string | null, extra: Row = {}) =>
      push('socialPostSale', {
        ...{ ...A, storeId: 'store-a', creatorCollabId, creatorMatch, creatorCodeId: null },
        ...{ total: 1000, currency: 'INR', cancelled: false },
        ...{ match: 'unknown', postGroup: null },
        ...extra,
      }),
    store: (extra: Row = {}) =>
      push('socialShopifyStore', {
        ...{ ...A, id: 'store-a', shopDomain: 'asha.myshopify.com', shopName: 'Asha' },
        ...{ primaryUrl: 'https://asha.in', currency: 'INR', timeZone: 'Asia/Kolkata' },
        ...{ postLinkTracking: false, postSalesSyncedAt: null, postSalesBackfillFrom: null },
        ...{ postSalesState: null, postSalesError: null },
        ...extra,
      }),
    media: (id: string, extra: Row = {}) =>
      push('socialMedia', {
        ...{ ...A, id, name: `${id}.mp4`, originalName: `${id}.mp4`, path: `/files/${id}.mp4` },
        ...{ type: 'VIDEO', deletedAt: null, status: 'READY' },
        ...extra,
      }),
  };
}

/** Somebody who may draft for these clients. */
export const viewerOf = (clients: string[] = ['client-a'], extra: object = {}) => ({
  ...{ canDraft: true, canReview: false, isAdmin: false },
  canSeeClient: (id: string) => clients.includes(id),
  ...extra,
});
export const admin = viewerOf([], { canReview: true, isAdmin: true });

export const gcOf = (client: { organizationId: string; customerId: string }, name = 'Asha') => ({
  ...client,
  customerName: name,
  scope: { organizationId: client.organizationId, customerIds: [client.customerId] },
});
