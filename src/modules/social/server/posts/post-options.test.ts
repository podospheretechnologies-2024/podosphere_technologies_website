import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/server/audit.service', () => ({ logAudit: vi.fn() }));
vi.mock('../portal/portal-approval-alert.service', () => ({
  portalApprovalAlertService: { notifyClientApprovalNeeded: vi.fn().mockResolvedValue(undefined) },
}));
vi.mock('../publishing/publish.queue', () => ({ publishQueue: { schedule: vi.fn() } }));
vi.mock('../media/media.repository', () => ({ mediaRepository: { findManyByIds: vi.fn() } }));
vi.mock('./recurrence.service', () => ({
  recurrenceService: { saveForGroup: vi.fn(), getForGroup: vi.fn().mockResolvedValue(null) },
}));
vi.mock('@/shared/lib/prisma', () => {
  const prisma = {
    socialPost: { findMany: vi.fn(), updateMany: vi.fn(), create: vi.fn() },
    socialIntegration: { findMany: vi.fn() },
    socialCustomer: { findMany: vi.fn() },
    clientApprover: { count: vi.fn().mockResolvedValue(1) },
    $transaction: vi.fn((work: (tx: unknown) => unknown) => work(prisma)),
  };
  return { prisma };
});

import { prisma } from '@/shared/lib/prisma';
import { mediaRepository } from '../media/media.repository';
import { savePostSchema } from './post.schema';
import { postService } from './post.service';

const db = prisma as unknown as Record<string, Record<string, ReturnType<typeof vi.fn>>>;
const scope = { organizationId: 'org-a', customerIds: 'all' as const };
const YT = {
  id: 'yt',
  name: 'Brand TV',
  picture: null,
  providerIdentifier: 'youtube',
  customerId: 'client-a',
};
const video = { id: 'film', type: 'VIDEO', format: 'POST', mimeType: 'video/mp4', path: '/f.mp4' };
const picture = { id: 'thumb', type: 'IMAGE', format: 'POST', mimeType: 'image/png', path: '/t' };
const DATE = '2099-01-05T05:30:00Z';

/** What the composer or an API client sends, checked like the route does. */
function body(options?: unknown, fields: { type?: string; date?: string } = {}) {
  return savePostSchema.parse({
    type: 'draft',
    date: DATE,
    ...fields,
    posts: [
      {
        integrationId: 'yt',
        ...(options === undefined ? {} : { options }),
        values: [{ content: 'Our film', mediaIds: ['film'] }],
      },
    ],
  });
}

function library(...rows: { id: string; customerId: string | null }[]) {
  vi.mocked(mediaRepository.findManyByIds).mockImplementation(
    async (_org, ids) => rows.filter((row) => ids.includes(row.id)) as never
  );
}

const stored = (settings: object, fields: object = {}) =>
  db.socialPost!.findMany!.mockResolvedValue([
    {
      id: 'post-1',
      integrationId: 'yt',
      customerId: 'client-a',
      parentPostId: null,
      state: 'DRAFT',
      approvalStep: 'CLIENT',
      publishDate: new Date(DATE),
      content: 'Our film',
      description: null,
      firstComment: null,
      settings,
      media: [{ id: 'film' }],
      delay: 0,
      tags: [],
      creationMethod: 'WEB',
      createdAt: new Date('2026-12-26T09:00:00Z'),
      customer: { clientApprovalSince: null },
      integration: YT,
      ...fields,
    },
  ]);

const saved = () => db.socialPost!.create!.mock.calls[0]![0].data;

beforeEach(() => {
  vi.clearAllMocks();
  db.socialPost!.create!.mockResolvedValue({ id: 'new' });
  db.socialPost!.findMany!.mockResolvedValue([]);
  db.socialIntegration!.findMany!.mockResolvedValue([YT]);
  db.socialCustomer!.findMany!.mockResolvedValue([]);
  library({ ...video, customerId: 'client-a' }, { ...picture, customerId: 'client-a' });
});

describe('saving channel options', () => {
  it('stores nothing for a post without options', async () => {
    await postService.create(scope, body());
    await postService.create(scope, body({ youtube: { title: '' } }));
    for (const [{ data }] of db.socialPost!.create!.mock.calls) {
      expect(data).not.toHaveProperty('settings');
    }
  });

  it('stores what belongs to the channel and gives it back to the composer', async () => {
    const options = { youtube: { title: 'Film', privacy: 'unlisted' } };
    await postService.create(scope, body({ ...options, pinterest: { title: 'Pin' } }));
    expect(saved().settings).toEqual({ options });
    stored(saved().settings);
    expect((await postService.getGroup(scope, 'group-1')).posts[0]).toMatchObject({ options });
  });

  it('refuses a [HOLD] in the title when the post is scheduled', async () => {
    const held = body({ youtube: { title: '[HOLD: price] Film' } }, { type: 'schedule' });
    await expect(postService.create(scope, held)).rejects.toThrow(/\[HOLD\]/);
  });
});

describe('editing a post with channel options', () => {
  const options = { youtube: { title: 'Film' } };
  const notes = [{ at: '2026-12-26T10:00:00.000Z', text: 'Nice', approverId: 'apr-a' }];
  const seriesDate = '2099-01-01T05:30:00.000Z';

  it('keeps options, notes and every other setting', async () => {
    stored({ options, clientNotes: notes, seriesDate, somethingNew: { a: 1 } });
    await postService.update(scope, 'group-1', body(options));
    expect(saved()).toMatchObject({ approvalStep: 'CLIENT' });
    expect(saved().settings).toEqual({
      options,
      clientNotes: notes,
      seriesDate,
      somethingNew: { a: 1 },
    });
  });

  it('forgets the planned date of a series when somebody picks a new date', async () => {
    stored({ options, seriesDate });
    await postService.update(scope, 'group-1', body(options, { date: '2099-02-01T05:30:00Z' }));
    expect(saved().settings).toEqual({ options });
  });

  it('keeps them when the caller does not know about options, and clears them with null', async () => {
    stored({ options });
    await postService.update(scope, 'group-1', body());
    expect(saved()).toMatchObject({ settings: { options }, approvalStep: 'CLIENT' });
    db.socialPost!.create!.mockClear();
    await postService.update(scope, 'group-1', body(null));
    expect(saved()).not.toHaveProperty('settings');
    expect(saved().approvalStep).toBe('INTERNAL');
  });

  it('goes back to review when the title changes while the client looks at it', async () => {
    stored({ options });
    await postService.update(scope, 'group-1', body({ youtube: { title: 'Other film' } }));
    expect(saved().approvalStep).toBe('INTERNAL');
  });

  it('asks a client who approved it again', async () => {
    db.socialCustomer!.findMany!.mockResolvedValue([{ id: 'client-a', name: 'Brand A' }]);
    const approved = {
      state: 'QUEUE',
      approvalStep: 'APPROVED',
      customer: { clientApprovalSince: new Date('2026-12-01T00:00:00Z') },
    };
    stored({ options }, approved);
    await postService.update(scope, 'group-1', body(options, { type: 'schedule' }));
    expect(saved()).toMatchObject({ state: 'QUEUE', approvalStep: 'APPROVED' });
    db.socialPost!.create!.mockClear();
    const changed = body({ youtube: { title: 'Other film' } }, { type: 'schedule' });
    await postService.update(scope, 'group-1', changed);
    expect(saved()).toMatchObject({ state: 'DRAFT', approvalStep: 'CLIENT' });
  });
});

describe('the thumbnail', () => {
  const withThumbnail = () => body({ youtube: { thumbnailMediaId: 'thumb' } });

  it.each([
    ['of the client', 'client-a'],
    ['of the agency', null],
  ])('can be a picture %s', async (_name, customerId) => {
    library({ ...video, customerId: 'client-a' }, { ...picture, customerId });
    await postService.create(scope, withThumbnail());
    expect(saved().settings).toEqual({ options: { youtube: { thumbnailMediaId: 'thumb' } } });
    expect(mediaRepository.findManyByIds).toHaveBeenCalledWith('org-a', ['film', 'thumb']);
  });

  it('cannot be a picture of another client, not even in a draft of an owner', async () => {
    library({ ...video, customerId: 'client-a' }, { ...picture, customerId: 'client-b' });
    await expect(postService.create(scope, withThumbnail())).rejects.toMatchObject({
      status: 400,
      message: expect.stringMatching(/not in the media library of this client/),
    });
    const member = { organizationId: 'org-a', customerIds: ['client-a'] };
    await expect(postService.create(member, withThumbnail())).rejects.toMatchObject({
      status: 400,
    });
    expect(db.socialPost!.create).not.toHaveBeenCalled();
  });

  it('has to exist in this workspace and be a picture', async () => {
    library({ ...video, customerId: 'client-a' });
    await expect(postService.create(scope, withThumbnail())).rejects.toThrow(/no longer exist/);
    library({ ...video, customerId: null }, {
      ...picture,
      type: 'VIDEO',
      customerId: null,
    } as never);
    await expect(postService.create(scope, withThumbnail())).rejects.toThrow(/must be a picture/);
  });
});

describe('saving the options of an Instagram post', () => {
  const IG = {
    ...YT,
    id: 'ig',
    name: 'Shop',
    providerIdentifier: 'instagram',
    additionalSettings: { facebookPageId: 'page-1' },
  };
  const tag = (mediaId: string) => ({ mediaId, username: 'asha', x: 0.5, y: 0.5 });
  const post = (instagram: object | undefined, mediaIds: string[], type = 'draft') =>
    savePostSchema.parse({
      type,
      date: DATE,
      posts: [
        {
          integrationId: 'ig',
          ...(instagram ? { options: { instagram } } : {}),
          values: [{ content: 'New', mediaIds }],
        },
      ],
    });
  const jpeg = (id: string) => ({ ...picture, id, mimeType: 'image/jpeg', customerId: null });

  beforeEach(() => {
    db.socialIntegration!.findMany!.mockResolvedValue([IG]);
    library(jpeg('a'), jpeg('b'));
  });

  it('drops the people on a picture that is not in the post', async () => {
    const instagram = { userTags: [tag('a'), tag('gone')], collaborators: ['@Zoya'] };
    await postService.create(scope, post(instagram, ['a']));
    expect(saved().settings.options.instagram).toEqual({
      userTags: [tag('a')],
      collaborators: ['zoya'],
    });
  });

  it('drops them too when an edit takes the picture out without sending options', async () => {
    const options = { instagram: { userTags: [tag('a'), tag('b')] } };
    const fields = { integrationId: 'ig', integration: IG, media: [{ id: 'a' }, { id: 'b' }] };
    stored({ options }, fields);
    await postService.update(scope, 'group-1', post(undefined, ['b']));
    expect(saved().settings.options).toEqual({ instagram: { userTags: [tag('b')] } });
    // The client saw something else, so the team looks at it first.
    expect(saved().approvalStep).toBe('INTERNAL');
  });

  it('takes only the address of the own Page', async () => {
    const at = (locationId: string) => post({ locationId, locationName: 'Shop' }, ['a']);
    await postService.create(scope, at('page-1'));
    expect(saved().settings.options.instagram).toMatchObject({ locationId: 'page-1' });
    await expect(postService.create(scope, at('page-2'))).rejects.toThrow(/Shop: the location/);
    db.socialIntegration!.findMany!.mockResolvedValue([{ ...IG, additionalSettings: null }]);
    await expect(postService.create(scope, at('page-1'))).rejects.toThrow(/Shop: the location/);
  });

  it('checks them when the post is scheduled, not while it is a draft', async () => {
    const trial = { trial: 'MANUAL' };
    await postService.create(scope, post(trial, ['a']));
    await expect(postService.create(scope, post(trial, ['a'], 'schedule'))).rejects.toThrow(
      /exactly one video/
    );
  });
});

describe('the alt text of a post', () => {
  const IG = { ...YT, id: 'ig', name: 'Shop', providerIdentifier: 'instagram' };
  const post = (mediaAlts?: Record<string, string>, type = 'draft') =>
    savePostSchema.parse({
      type,
      date: DATE,
      posts: [{ integrationId: 'ig', values: [{ content: 'New', mediaIds: ['a'], mediaAlts }] }],
    });
  const inLibrary = (alt: string | null) =>
    library({ ...picture, id: 'a', customerId: 'client-a', mimeType: 'image/jpeg', alt } as never);
  const media = () => saved().media[0];
  const old = (alt: string, fields: object = {}) =>
    stored(
      {},
      {
        integrationId: 'ig',
        integration: IG,
        content: 'New',
        media: [{ id: 'a', type: 'image', format: 'post', alt }],
        ...fields,
      }
    );

  beforeEach(() => {
    db.socialIntegration!.findMany!.mockResolvedValue([IG]);
    inLibrary('From the library');
  });

  it('is the one that was sent with it, also when that is none', async () => {
    await postService.create(scope, post({ a: ' A vase ' }));
    expect(media()).toMatchObject({ alt: 'A vase', ownAlt: true });
    db.socialPost!.create!.mockClear();
    await postService.create(scope, post({ a: '' }));
    expect(media()).toMatchObject({ alt: null, ownAlt: true });
    expect(() => post({ a: 'x'.repeat(501) })).toThrow(/at most 500/);
  });

  it('starts as the one of the library, and stays when that one changes', async () => {
    await postService.create(scope, post());
    expect(media()).toMatchObject({ alt: 'From the library', ownAlt: true });
    old('Of this post', { media: [{ ...media(), alt: 'Of this post' }] });
    db.socialPost!.create!.mockClear();
    await postService.update(scope, 'group-1', post());
    expect(media()).toMatchObject({ alt: 'Of this post', ownAlt: true });
    expect(saved().approvalStep).toBe('CLIENT');
  });

  it('of an old post counts as its own only once somebody saved it with the post', async () => {
    old('Automatic');
    await postService.update(scope, 'group-1', post());
    expect(media()).toMatchObject({ alt: 'Automatic' });
    expect(media()).not.toHaveProperty('ownAlt');
    db.socialPost!.create!.mockClear();
    await postService.update(scope, 'group-1', post({ a: 'Automatic' }));
    expect(media()).toMatchObject({ alt: 'Automatic', ownAlt: true });
  });

  it('asks a client who approved the post again, but not when nothing changed', async () => {
    db.socialCustomer!.findMany!.mockResolvedValue([{ id: 'client-a', name: 'Brand A' }]);
    old('Automatic', {
      state: 'QUEUE',
      approvalStep: 'APPROVED',
      customer: { clientApprovalSince: new Date('2026-12-01T00:00:00Z') },
    });
    await postService.update(scope, 'group-1', post({ a: 'Automatic' }, 'schedule'));
    expect(saved()).toMatchObject({ state: 'QUEUE', approvalStep: 'APPROVED' });
    db.socialPost!.create!.mockClear();
    await postService.update(scope, 'group-1', post({ a: 'A vase' }, 'schedule'));
    expect(saved()).toMatchObject({ state: 'DRAFT', approvalStep: 'CLIENT' });
  });
});
