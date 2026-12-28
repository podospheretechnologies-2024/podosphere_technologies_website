import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/env', () => ({ getServerEnv: () => ({ APP_URL: 'https://app.test' }) }));
const db = vi.hoisted(() => ({}) as FakeDb);
vi.mock('@/shared/lib/prisma', () => ({
  prisma: Object.assign(db, { $transaction: (steps: unknown) => transactionOf(db)(steps) }),
}));

import { buildDestinationUrl } from '../short-links/short-link.service';
import { shortLinkRepository } from '../short-links/short-link.repository';
import {
  A,
  admin,
  B,
  C,
  decimal,
  gcOf,
  resetDb,
  rowsOf,
  transactionOf,
  viewerOf,
  type FakeDb,
} from './creators.fixture';
import { createCollabSchema, updateDeliverableSchema } from './creators.schema';
import { creatorsService } from './creators.service';

const add = rowsOf(db);
const gc = gcOf(A);
const fetchSpy = vi.spyOn(globalThis, 'fetch');
const panel = (viewer = viewerOf()) => creatorsService.panel(gc, viewer);
/** `updatedAt` of every row in the fixture. */
const updatedAt = new Date('2026-12-01');
const seen = { updatedAt: updatedAt.toISOString() };
const update = (body: object) =>
  creatorsService.updateDeliverable(
    ...([gc, 'd1', updateDeliverableSchema.parse({ ...seen, ...body }), 'u1'] as const)
  );

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-28T06:00:00Z') });
  resetDb(db);
  fetchSpy.mockReset();
});
afterEach(() => {
  // A link to a post is only kept, never opened.
  expect(fetchSpy).not.toHaveBeenCalled();
  vi.useRealTimers();
});

describe('what the tab shows', () => {
  it('adds up the orders by how sure they are, and leaves cancelled ones out', async () => {
    add.store();
    add.creator('priya');
    const deal = { feeAmount: decimal(5000), commissionPercent: decimal(10) };
    add.collab('w1', 'priya', { ...deal, productValue: decimal(500) });
    add.sale('w1', 'code', { total: 1500 });
    add.sale('w1', 'last_click', { total: 500 });
    add.sale('w1', 'last_click', { total: 9000, cancelled: true });
    add.sale('w1', 'first_click', { total: 700 });
    add.sale(null, null);
    const [row] = (await panel()).collabs;
    const inr = (amount: number) => [{ currency: 'INR', amount }];
    expect(row!.sales).toEqual({
      sure: { orders: 1, sales: inr(1500) },
      likely: { orders: 1, sales: inr(500) },
      total: { orders: 2, sales: inr(2000) },
      earlier: { orders: 1, sales: inr(700) },
    });
    // 5000 + 10% of 2000 + 500
    expect(row!.estimate).toEqual({ cost: 5700, salesPerUnit: 0.35 });
  });

  it('never shows the work for another client or agency', async () => {
    add.creator('priya');
    add.creator('stranger', { organizationId: 'org-b' });
    add.collab('here', 'priya');
    add.collab('there', 'priya', { ...B, agreedNote: 'secret' });
    add.collab('elsewhere', 'stranger', C);
    add.deliverable('d-there', 'there', B);
    add.code('THERE', 'there', B);
    const seen = await panel();
    expect(seen.collabs.map((row) => row.id)).toEqual(['here']);
    expect(JSON.stringify(seen)).not.toMatch(/there|THERE|secret|stranger/);
    expect(seen.collabs[0]!.creator.otherClients).toBeNull();
    // An owner or admin sees every client anyway.
    expect((await panel(admin)).collabs[0]!.creator.otherClients).toBe(1);
  });

  it('keeps phone, email and notes from people who may not draft', async () => {
    add.creator('priya');
    add.collab('w1', 'priya');
    expect((await panel()).collabs[0]!.creator.contact).toEqual({
      ...{ phone: '+91 90000 00000', email: 'priya@mail.test', notes: 'Notes on priya' },
    });
    const viewer = await panel(viewerOf(['client-a'], { canDraft: false }));
    expect(viewer.collabs[0]!.creator).toMatchObject({ instagram: 'priya.makes', contact: null });
    expect(JSON.stringify(viewer)).not.toMatch(/90000|mail\.test|Notes on/);
  });

  it('shows the contact only to people who see every client the creator works with', async () => {
    add.creator('priya');
    add.collab('w1', 'priya');
    add.collab('there', 'priya', B);
    const member = await panel();
    expect(member.collabs[0]!.creator).toMatchObject({ contact: null, worksElsewhere: true });
    expect(JSON.stringify(member)).not.toMatch(/90000|mail\.test|Notes on|client-b/);
    for (const viewer of [viewerOf(['client-a', 'client-b']), admin]) {
      expect((await panel(viewer)).collabs[0]!.creator.contact).toMatchObject({
        notes: 'Notes on priya',
      });
    }

    const change = (body: object, viewer = viewerOf()) =>
      creatorsService.updateCreator(gc, 'priya', { updatedAt, ...body }, viewer);
    const person = db.socialCreator!.rows[0]!;
    for (const body of [{ phone: null }, { email: 'x@y.test' }, { notes: 'Mine' }]) {
      await expect(change({ city: 'Delhi', ...body })).rejects.toMatchObject({ status: 403 });
    }
    expect(person).toMatchObject({ city: 'Jaipur', notes: 'Notes on priya' });
    await change({ city: 'Delhi' });
    await change({ notes: 'Ours' }, viewerOf(['client-a', 'client-b']));
    expect(person).toMatchObject({ city: 'Delhi', notes: 'Ours' });
  });

  it('keeps fees and terms from people who may only look', async () => {
    add.creator('priya');
    const deal = { feeAmount: decimal(5000), commissionPercent: decimal(10) };
    add.collab('w1', 'priya', { ...deal, productValue: decimal(700), agreedNote: 'Secret deal' });
    const look = await panel(viewerOf(['client-a'], { canDraft: false }));
    expect(look.collabs[0]).toMatchObject({
      ...{ feeAmount: null, commissionPercent: null, productValue: null },
      ...{ agreedNote: null, estimate: null },
    });
    expect(JSON.stringify(look)).not.toMatch(/5000|700|Secret/);
    const approver = await panel(viewerOf(['client-a'], { canDraft: false, canReview: true }));
    expect(approver.collabs[0]).toMatchObject({ feeAmount: 5000, agreedNote: 'Secret deal' });
  });

  it('works without a store', async () => {
    add.creator('priya');
    add.collab('w1', 'priya');
    expect(await panel()).toMatchObject({
      store: { connected: false, url: null, currency: 'INR' },
      ordersReadAt: null,
      collabs: [{ link: null, sales: { total: { orders: 0, sales: [] } } }],
    });
  });
});

describe('adding a creator', () => {
  const body = (extra: object) =>
    createCollabSchema.parse({ collab: { title: 'Diwali reel', dealType: 'gifted' }, ...extra });

  it('needs a name only, and tidies up the profile', async () => {
    const input = body({ creator: { name: ' Priya ', instagram: '@priya.makes ', city: '' } });
    await creatorsService.create(gc, input, 'u1');
    const [creator] = db.socialCreator!.rows;
    expect(creator).toMatchObject({
      ...{ organizationId: 'org-a', name: 'Priya', instagram: 'priya.makes', city: null },
    });
    expect(db.socialCreatorCollab!.rows).toMatchObject([
      { ...A, creatorId: creator!.id, stage: 'to_contact', dealType: 'gifted', createdById: 'u1' },
    ]);
    expect(() => body({ creator: { name: ' ' } })).toThrow(/Enter the name/);
    expect(() => body({})).toThrow(/Pick a creator/);
    expect(() => body({ creatorId: 'x', creator: { name: 'P' } })).toThrow(/Pick a creator/);
  });

  it('finds people of the own agency by name and profile, and hands over nothing else', async () => {
    add.creator('priya');
    add.collab('there', 'priya', B);
    add.creator('priyanka', { organizationId: 'org-b' });
    expect(await creatorsService.search('org-a', '@priya')).toEqual([
      {
        ...{ id: 'priya', name: 'Creator priya', instagram: 'priya.makes' },
        ...{ youtube: null, otherHandle: null },
      },
    ]);
    await creatorsService.create(gc, body({ creatorId: 'priya' }), 'u1');
    expect(db.socialCreator!.rows).toHaveLength(2);
    const foreign = creatorsService.create(gc, body({ creatorId: 'priyanka' }), 'u1');
    await expect(foreign).rejects.toMatchObject({ status: 404 });
  });
});

describe('only this client', () => {
  it('refuses every change to the work or creators of others', async () => {
    add.store();
    add.creator('kabir');
    add.collab('there', 'kabir', B);
    add.deliverable('d-there', 'there', B);
    add.code('THERE', 'there', B);
    const before = JSON.stringify(db);
    for (const attempt of [
      () => creatorsService.updateCreator(gc, 'kabir', { updatedAt, name: 'X' }, admin),
      () => creatorsService.updateCollab(gc, 'there', { updatedAt, stage: 'closed' }),
      () => creatorsService.addDeliverable(gc, 'there', { kind: 'reel' }),
      () => creatorsService.updateDeliverable(gc, 'd-there', { updatedAt, status: 'posted' }, 'u1'),
      () => creatorsService.removeDeliverable(gc, 'd-there'),
      () => creatorsService.addCode(gc, 'there', { code: 'X10' }),
      () => creatorsService.removeCode(gc, 'code-THERE'),
      () => creatorsService.setLink(gc, 'there', undefined),
    ]) {
      await expect(attempt()).rejects.toMatchObject({ status: 404 });
    }
    expect(JSON.stringify(db)).toBe(before);
  });
});

describe('stage and deliverables', () => {
  beforeEach(() => {
    add.creator('priya');
    add.collab('w1', 'priya', { stageChangedAt: new Date('2026-12-01') });
    add.deliverable('d1', 'w1');
  });
  const row = () => db.socialCreatorDeliverable!.rows[0]!;

  it('starts the clock of a stage only when it changes', async () => {
    const collab = db.socialCreatorCollab!.rows[0]!;
    await creatorsService.updateCollab(gc, 'w1', { updatedAt, stage: 'agreed', title: 'New' });
    expect(collab).toMatchObject({ title: 'New', stageChangedAt: new Date('2026-12-01') });
    await creatorsService.updateCollab(gc, 'w1', { updatedAt, stage: 'product_sent' });
    expect(collab.stageChangedAt).toEqual(new Date('2026-12-28T06:00:00Z'));
  });

  it('dates a post, and wants another post to be looked at again', async () => {
    await update({
      status: 'posted',
      postUrl: 'https://www.instagram.com/reel/a',
      disclosure: 'seen',
    });
    expect(row()).toMatchObject({
      ...{ status: 'posted', disclosure: 'seen', postedAt: new Date('2026-12-28') },
      statusChangedAt: new Date('2026-12-28T06:00:00Z'),
    });
    await update({ postUrl: 'https://www.instagram.com/reel/b' });
    expect(row().disclosure).toBe('not_checked');
    await update({ status: 'due' });
    expect(row().postedAt).toBeNull();
  });

  it('takes https links to posts only', () => {
    for (const postUrl of ['http://a.in', 'javascript:alert(1)', 'a.in', 'https://u:p@a.in']) {
      expect(() => updateDeliverableSchema.parse({ ...seen, postUrl })).toThrow(/https:\/\//);
    }
    expect(updateDeliverableSchema.parse({ ...seen, postUrl: '' })).toEqual({
      ...{ postUrl: null, updatedAt },
    });
  });

  it('takes a file of this client only, which is then no longer due', async () => {
    add.media('theirs', B);
    await expect(update({ mediaId: 'theirs' })).rejects.toMatchObject({ status: 404 });
    add.media('m1');
    await update({ mediaId: 'm1' });
    expect(row()).toMatchObject({ mediaId: 'm1', status: 'received' });
  });

  it('writes down who recorded a permission and when, whatever the browser says', async () => {
    add.media('m1');
    add.media('m2');
    await update({ mediaId: 'm1' });
    const reuse = {
      ...{ allowed: true, mediaId: 'm1', scope: 'Own Instagram', proof: 'WhatsApp' },
      until: '2027-01-31',
    };
    await update({ reuse: { ...reuse, by: 'somebody', at: '2020-01-01' } });
    const recorded = { reuseById: 'u1', reuseAt: new Date('2026-12-28T06:00:00Z') };
    expect(row()).toMatchObject({ reuseAllowed: true, reuseScope: 'Own Instagram', ...recorded });
    expect((await panel()).collabs[0]!.deliverables[0]).toMatchObject({
      reuse: { until: '2027-01-31', recordedBy: 'Riya' },
      canDraft: true,
    });

    // Saved again without a change, it keeps its date.
    vi.setSystemTime(new Date('2026-12-30T06:00:00Z'));
    await update({ reuse });
    expect(row()).toMatchObject(recorded);
    vi.setSystemTime(new Date('2027-02-01T06:00:00Z'));
    expect((await panel()).collabs[0]!.deliverables[0]!.canDraft).toBe(false);

    // It was given for that file, not for another one.
    await update({ mediaId: 'm2' });
    expect(row()).toMatchObject({ reuseAllowed: false, reuseProof: null, reuseById: null });
    expect(() =>
      updateDeliverableSchema.parse({ ...seen, reuse: { ...reuse, proof: ' ' } })
    ).toThrow(/how the creator gave permission/);
  });
});

describe('two people at once', () => {
  const later = new Date('2026-12-28T05:00:00Z');
  const newer = { updatedAt: later.toISOString() };
  const allowed = { allowed: true, scope: 'Own Instagram', proof: 'WhatsApp', until: null };
  beforeEach(() => {
    add.creator('priya', { updatedAt: later });
    add.collab('w1', 'priya', { updatedAt: later });
    add.deliverable('d1', 'w1', { mediaId: 'm1', updatedAt: later });
    ['m1', 'm2'].forEach((id) => add.media(id));
  });
  const row = () => db.socialCreatorDeliverable!.rows[0]!;

  it('never writes over what the person has not seen', async () => {
    const before = JSON.stringify(db);
    const stale = { status: 409, message: expect.stringContaining('Somebody else changed this') };
    for (const attempt of [
      () => update({ status: 'posted' }),
      () => update({ mediaId: 'm2' }),
      () => creatorsService.updateCollab(gc, 'w1', { updatedAt, stage: 'closed' }),
      () => creatorsService.updateCreator(gc, 'priya', { updatedAt, notes: null }, viewerOf()),
    ]) {
      await expect(attempt()).rejects.toMatchObject(stale);
    }
    expect(JSON.stringify(db)).toBe(before);
    expect(() => updateDeliverableSchema.parse({ status: 'posted' })).toThrow();
    await update({ ...newer, status: 'posted' });
    expect(row().status).toBe('posted');
  });

  it('notices a change between reading and writing as well', async () => {
    const { updateMany } = db.socialCreatorDeliverable!;
    db.socialCreatorDeliverable!.updateMany = async (args) => {
      row().updatedAt = new Date();
      return updateMany(args);
    };
    await expect(update({ ...newer, status: 'posted' })).rejects.toMatchObject({ status: 409 });
    expect(row().status).toBe('due');
  });

  it('takes a permission only for the file it was given for', async () => {
    const otherFile = { status: 409, message: expect.stringContaining('one file only') };
    // A colleague put m1 there; the permission was typed for the file before.
    const old = { ...newer, reuse: { ...allowed, mediaId: 'm0' } };
    await expect(update(old)).rejects.toMatchObject(otherFile);
    const both = { ...newer, mediaId: 'm2', reuse: { ...allowed, mediaId: 'm1' } };
    await expect(update(both)).rejects.toMatchObject(otherFile);
    expect(row()).toMatchObject({ mediaId: 'm1', reuseAllowed: false });
    expect(() => updateDeliverableSchema.parse({ ...newer, reuse: allowed })).toThrow();

    await update({ ...newer, reuse: { ...allowed, mediaId: 'm1' } });
    expect(row().reuseAllowed).toBe(true);
    await update({ ...newer, mediaId: 'm2' });
    expect(row()).toMatchObject({ mediaId: 'm2', reuseAllowed: false, reuseScope: null });
  });

  it('changes only the fields that were sent', async () => {
    Object.assign(row(), { status: 'posted', postUrl: 'https://a.in/', disclosure: 'seen' });
    await update({ ...newer, dueDate: '2027-01-09' });
    expect(row()).toMatchObject({
      ...{ status: 'posted', postUrl: 'https://a.in/', disclosure: 'seen' },
      dueDate: new Date('2027-01-09'),
    });
  });
});

describe('codes', () => {
  beforeEach(() => {
    add.store();
    add.creator('priya');
    add.collab('w1', 'priya');
  });
  const store = () => db.socialShopifyStore!.rows[0]!;

  it('has the orders since its first day in the store read again, at most 60 days back', async () => {
    await creatorsService.addCode(gc, 'w1', { code: 'PRIYA10', startsOn: '2026-12-10' });
    const first = new Date('2026-12-09T18:30:00Z');
    expect(db.socialCreatorCode!.rows).toMatchObject([{ code: 'PRIYA10', startsAt: first }]);
    expect(store().postSalesBackfillFrom).toEqual(first);
    await creatorsService.addCode(gc, 'w1', { code: 'OLD', startsOn: '2026-01-01' });
    expect(store().postSalesBackfillFrom).toEqual(new Date('2026-10-29T06:00:00Z'));
  });

  it('reads nothing again for a code that starts later, and counts from today without a date', async () => {
    await creatorsService.addCode(gc, 'w1', { code: 'LATER', startsOn: '2027-01-05' });
    expect(store().postSalesBackfillFrom).toBeNull();
    await creatorsService.addCode(gc, 'w1', { code: 'NOW' });
    expect(store().postSalesBackfillFrom).toEqual(new Date('2026-12-27T18:30:00Z'));
  });

  it('says so when the code belongs to a creator already', async () => {
    db.socialCreatorCode!.create = async () => {
      throw Object.assign(new Error('Unique'), { code: 'P2002' });
    };
    await expect(creatorsService.addCode(gc, 'w1', { code: 'TWICE' })).rejects.toMatchObject({
      status: 409,
      message: expect.stringContaining('already belongs to a creator'),
    });
  });

  it('lets go of its own orders only, and never of what the post got', async () => {
    add.code('GONE', 'w1');
    const post = { match: 'code', postGroup: 'p1', salesCodeId: 's1' };
    const gone = add.sale('w1', 'code', { ...post, creatorCodeId: 'code-GONE' });
    const other = add.sale('w1', 'code', { creatorCodeId: 'code-STAYS' });
    const click = add.sale('w1', 'last_click');
    await creatorsService.removeCode(gc, 'code-GONE');
    expect(gone).toMatchObject({ creatorCollabId: null, creatorMatch: null, ...post });
    expect([other, click]).toMatchObject([
      { creatorMatch: 'code' },
      { creatorMatch: 'last_click' },
    ]);
    expect(store().postSalesBackfillFrom).toEqual(new Date('2026-12-01T00:00:00Z'));
  });
});

describe('the tracked link', () => {
  beforeEach(() => {
    add.creator('priya', { name: 'प्रिया' });
    add.collab('w1', 'priya');
  });

  it('leads to the own store only, with its own tags, and stays out of the list of links', async () => {
    await expect(creatorsService.setLink(gc, 'w1', undefined)).rejects.toMatchObject({
      message: 'Connect the Shopify store first.',
    });
    add.store();
    for (const url of ['https://other.in/', 'https://asha.in.evil.test/']) {
      await expect(creatorsService.setLink(gc, 'w1', url)).rejects.toMatchObject({ status: 400 });
    }
    const { shortUrl } = await creatorsService.setLink(gc, 'w1', 'https://www.asha.in/gift');
    const [link] = db.socialShortLink!.rows;
    expect(shortUrl).toBe(`https://app.test/l/${String(link!.code)}`);
    const target = new URL(buildDestinationUrl(link as never));
    expect(target.origin + target.pathname).toBe('https://www.asha.in/gift');
    expect(Object.fromEntries(target.searchParams)).toEqual({
      ...{ utm_source: 'creator', utm_medium: 'influencer', utm_campaign: 'priya-makes' },
      utm_content: `pp-${String(link!.trackKey)}`,
    });
    expect(link).toMatchObject({ ...A, kind: 'creator' });
    expect(await shortLinkRepository.list(gc.scope)).toEqual([]);
  });

  it('keeps its address when it should lead to another page', async () => {
    add.store();
    const first = await creatorsService.setLink(gc, 'w1', undefined);
    expect(await creatorsService.setLink(gc, 'w1', 'https://asha.in/new')).toEqual(first);
    expect(db.socialShortLink!.rows).toMatchObject([{ targetUrl: 'https://asha.in/new' }]);
    expect((await panel()).collabs[0]!.link).toMatchObject({ targetUrl: 'https://asha.in/new' });
  });
});
