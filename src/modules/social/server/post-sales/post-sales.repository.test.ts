import { beforeEach, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const db = vi.hoisted(() => ({}) as Record<string, ReturnType<typeof fakeTable>>);
vi.mock('@/shared/lib/prisma', () => ({
  prisma: Object.assign(db, { $transaction: (steps: Promise<unknown>[]) => Promise.all(steps) }),
}));

import { shortLinkRepository } from '../short-links/short-link.repository';
import { fakeTable } from './post-sales.fake-db';
import { postSalesRepository } from './post-sales.repository';

const A = { organizationId: 'org-a', customerId: 'client-a' };

beforeEach(() => {
  for (const table of ['socialPost', 'socialPostSale', 'socialSalesCode', 'socialShortLink']) {
    db[table] = fakeTable();
  }
  db.socialShopifyStore = fakeTable();
});

it('keeps the links of a deleted channel out of the list of links made by hand', async () => {
  const link = { ...A, deletedAt: null, postGroup: null, integrationId: null, trackKey: null };
  const ofPost = { postGroup: 'p1', integrationId: 'fb', kind: 'post', trackKey: 'aaaaaaaaaaa1' };
  db.socialShortLink.rows.push(
    { ...link, id: 'by-hand', kind: null },
    { ...link, id: 'of-post', ...ofPost }
  );
  await Promise.all(await postSalesRepository.forgetChannel('fb'));
  expect(db.socialShortLink.rows[1]).toMatchObject({ postGroup: null, trackKey: null });
  const list = await shortLinkRepository.list({
    organizationId: 'org-a',
    customerIds: ['client-a'],
  });
  expect(list.map((row) => row.id)).toEqual(['by-hand']);
});

it('turns the tracked links off when another shop is connected, not for the same one', async () => {
  const store = { ...A, shopDomain: 'old.myshopify.com', postLinkTracking: true };
  const other = { ...store, customerId: 'client-b' };
  db.socialShopifyStore.rows.push(store, other);
  await postSalesRepository.dropOtherShops('client-a', 'old.myshopify.com');
  expect(store.postLinkTracking).toBe(true);
  await postSalesRepository.dropOtherShops('client-a', 'new.myshopify.com');
  expect(store.postLinkTracking).toBe(false);
  expect(other.postLinkTracking).toBe(true);
});
