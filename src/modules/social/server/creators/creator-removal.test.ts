import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('../research/research-removal', () => ({ forgetResearch: vi.fn(async () => []) }));
vi.mock('@/shared/lib/env', () => ({ getServerEnv: () => ({ APP_URL: 'https://app.test' }) }));
const { db, audit } = vi.hoisted(() => ({ db: {} as FakeDb, audit: vi.fn() }));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: Object.assign(db, { $transaction: (steps: unknown) => transactionOf(db)(steps) }),
}));
vi.mock('@/shared/server/audit.service', () => ({ logAudit: audit }));

import { customerService } from '../customers/customer.service';
import { fakeTable } from '../post-sales/post-sales.fake-db';
import { shortLinkService } from '../short-links/short-link.service';
import { creatorRemovalService } from './creator-removal.service';
import {
  A,
  admin,
  B,
  C,
  gcOf,
  resetDb,
  rowsOf,
  transactionOf,
  viewerOf,
  type FakeDb,
} from './creators.fixture';

const add = rowsOf(db);
const gc = gcOf(A);
const idsOf = (table: string) => db[table]!.rows.map((row) => row.id);
const HERE = { everywhere: false, files: false };

/** Priya works for two clients of the agency; Kabir only for this one. */
beforeEach(() => {
  audit.mockReset();
  resetDb(db);
  add.store();
  add.creator('priya');
  add.creator('kabir');
  add.creator('stranger', { organizationId: 'org-b' });
  add.collab('p-here', 'priya', { shortLinkId: 'link-k1', agreedNote: 'Two reels' });
  add.collab('p-there', 'priya', { ...B, shortLinkId: 'link-k2', agreedNote: 'For Bela only' });
  add.collab('k-here', 'kabir');
  add.collab('s', 'stranger', C);
  add.link('k1');
  add.link('k2', { ...B, code: 'Other123' });
  add.media('m-here');
  add.media('m-there', B);
  add.deliverable('d-here', 'p-here', { mediaId: 'm-here', reuseById: 'u1', reuseAllowed: true });
  add.deliverable('d-there', 'p-there', { ...B, mediaId: 'm-there' });
  add.code('HERE', 'p-here');
  add.code('THERE', 'p-there', B);
  add.sale('p-here', 'code', { postGroup: 'p1', match: 'last_click', creatorCodeId: 'code-HERE' });
  add.sale('p-there', 'code', B);
  add.sale('k-here', 'last_click');
});

describe('deleting a creator', () => {
  it('takes the work for this client and leaves that for others, without a word about it', async () => {
    await creatorRemovalService.removeCreator(gc, 'priya', HERE, false);
    expect(idsOf('socialCreatorCollab')).toEqual(['p-there', 'k-here', 's']);
    expect(idsOf('socialCreatorDeliverable')).toEqual(['d-there']);
    expect(idsOf('socialCreatorCode')).toEqual(['code-THERE']);
    expect(idsOf('socialCreator')).toEqual(['priya', 'kabir', 'stranger']);
    expect(db.socialPostSale!.rows).toMatchObject([
      // The order stays, and so does what the post got.
      { ...{ creatorCollabId: null, creatorMatch: null, creatorCodeId: null }, postGroup: 'p1' },
      { creatorCollabId: 'p-there' },
      { creatorCollabId: 'k-here' },
    ]);
    expect(await shortLinkService.resolveByCode('Ab3dE6gh')).toBeNull();
    expect(db.socialShortLink!.rows[0]).toMatchObject({ trackKey: null, utmCampaign: null });
    expect(await shortLinkService.resolveByCode('Other123')).toMatchObject({ id: 'link-k2' });
    // Files only when that was asked for.
    expect(db.socialMedia!.rows[0]!.deletedAt).toBeNull();
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: 'creator.remove' }));
    expect(JSON.stringify(audit.mock.calls)).not.toMatch(/Creator priya|mail\.test/);
  });

  it('takes the person with their last work, and the files when asked', async () => {
    await creatorRemovalService.removeCollab(gc, 'k-here', { files: true });
    expect(idsOf('socialCreator')).toEqual(['priya', 'stranger']);
    await creatorRemovalService.removeCollab(gc, 'p-here', { files: true });
    expect(db.socialMedia!.rows).toMatchObject([
      { deletedAt: expect.any(Date) },
      { deletedAt: null },
    ]);
  });

  it('goes over every client only for an owner or admin', async () => {
    const all = { everywhere: true, files: true };
    await expect(
      creatorRemovalService.removeCreator(gc, 'priya', all, false)
    ).rejects.toMatchObject({ status: 403 });
    expect(idsOf('socialCreatorCollab')).toHaveLength(4);
    await creatorRemovalService.removeCreator(gc, 'priya', all, true);
    expect(idsOf('socialCreatorCollab')).toEqual(['k-here', 's']);
    expect(idsOf('socialCreator')).toEqual(['kabir', 'stranger']);
    expect(db.socialMedia!.rows.every((row) => row.deletedAt)).toBe(true);
  });

  it('keeps files that something unfinished still uses, and names them', async () => {
    const file = (name: string) => {
      add.media(name);
      add.deliverable(`d-${name}`, 'p-here', { mediaId: name });
    };
    ['draft', 'planned', 'failed', 'cover', 'shared', 'published', 'gone'].forEach(file);
    add.deliverable('d-other', 'k-here', { mediaId: 'shared' });
    const post = (state: string, id: string, extra: object = {}) =>
      db.socialPost!.rows.push({ ...A, state, media: [{ id }], deletedAt: null, ...extra });
    post('DRAFT', 'draft');
    post('QUEUE', 'planned');
    post('ERROR', 'failed');
    const cover = { youtube: { title: 'Gift box', thumbnailMediaId: 'cover' } };
    post('QUEUE', 'x', { settings: { options: cover } });
    post('PUBLISHED', 'published');
    post('DRAFT', 'gone', { deletedAt: new Date() });

    const { keptFiles } = await creatorRemovalService.removeCollab(gc, 'p-here', { files: true });
    expect(keptFiles).toEqual(
      ['draft', 'planned', 'failed', 'cover', 'shared'].map((n) => `${n}.mp4`)
    );
    const deleted = db.socialMedia!.rows.filter((row) => row.deletedAt).map((row) => row.id);
    expect(deleted).toEqual(['m-here', 'published', 'gone']);
  });

  it('has the orders read again, as after removing a code', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-28T06:00:00Z') });
    try {
      const store = db.socialShopifyStore!.rows[0]!;
      // No code and no link: no order can change.
      await creatorRemovalService.removeCollab(gc, 'k-here', { files: false });
      expect(store.postSalesBackfillFrom).toBeNull();
      db.socialCreatorCollab!.rows[0]!.createdAt = new Date('2026-12-05');
      await creatorRemovalService.removeCollab(gc, 'p-here', { files: false });
      expect(store.postSalesBackfillFrom).toEqual(new Date('2026-12-01T00:00:00Z'));
    } finally {
      vi.useRealTimers();
    }
  });

  it('knows nobody who does not work for this client', async () => {
    for (const id of ['stranger', 'nobody']) {
      await expect(
        creatorRemovalService.removeCreator(gc, id, { everywhere: true, files: false }, true)
      ).rejects.toMatchObject({ status: 404 });
    }
    await expect(
      creatorRemovalService.removeCollab(gc, 'p-there', { files: false })
    ).rejects.toMatchObject({ status: 404 });
    expect(idsOf('socialCreatorCollab')).toHaveLength(4);
  });
});

describe('the export', () => {
  it('holds everything of this client, and nothing of others for a member', async () => {
    const data = await creatorRemovalService.exportCreator(
      gc,
      'priya',
      viewerOf(['client-a', 'client-b'])
    );
    expect(data).toMatchObject({
      creator: { name: 'Creator priya', phone: '+91 90000 00000', notes: 'Notes on priya' },
      collaborations: [
        {
          ...{ client: 'Asha', agreedNote: 'Two reels' },
          deliverables: [{ file: { name: 'm-here.mp4' }, reuse: { recordedBy: 'Riya' } }],
          codes: [{ code: 'HERE' }],
          link: { shortUrl: 'https://app.test/l/Ab3dE6gh', openings: 9 },
          sales: { sure: { orders: 1 } },
        },
      ],
    });
    expect(JSON.stringify(data)).not.toMatch(/Bela|THERE|Other123|m-there/);
  });

  it('leaves the contact out for a member who does not see the other client', async () => {
    const data = await creatorRemovalService.exportCreator(gc, 'priya', viewerOf());
    expect(data.creator).toMatchObject({
      name: 'Creator priya',
      contact: 'Contact is with the team of another client.',
    });
    expect(JSON.stringify(data)).not.toMatch(/90000|mail\.test|Notes on/);
    const own = await creatorRemovalService.exportCreator(gc, 'kabir', viewerOf());
    expect(own.creator).toMatchObject({ phone: '+91 90000 00000' });
  });

  it('covers every client for an owner or admin', async () => {
    const data = await creatorRemovalService.exportCreator(gc, 'priya', admin);
    expect(data.collaborations.map((row) => row.client)).toEqual(['Asha', 'Bela']);
    await expect(creatorRemovalService.exportCreator(gc, 'stranger', admin)).rejects.toMatchObject({
      status: 404,
    });
  });
});

it('goes when the client is deleted', async () => {
  for (const table of [
    'adAccount',
    'socialGoogleAdsAccount',
    'clientApprover',
    'socialReviewCard',
  ]) {
    db[table] = fakeTable();
  }
  await customerService.softDeleteClient('org-a', 'client-a');
  expect(db.socialCustomer!.rows[0]!.deletedAt).toBeInstanceOf(Date);
  expect(idsOf('socialCreatorCollab')).toEqual(['p-there', 's']);
  expect(idsOf('socialCreator')).toEqual(['priya', 'stranger']);
  expect(idsOf('socialCreatorCode')).toEqual(['code-THERE']);
  expect(db.socialShortLink!.rows[0]!.deletedAt).toBeInstanceOf(Date);
  // Like the client's other media.
  expect(db.socialMedia!.rows[0]!.deletedAt).toBeNull();
});
