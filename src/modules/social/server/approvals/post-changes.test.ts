import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

type Row = Record<string, unknown>;

// A small in-memory database, so the tests see which rows really come back.
const { store, prisma } = vi.hoisted(() => {
  const plain = (value: unknown) => (value instanceof Date ? value.getTime() : (value ?? null));
  const matches = (row: Row, where: Row): boolean =>
    Object.entries(where).every(([key, want]) => {
      if (want === undefined) return true;
      if (want === null || typeof want !== 'object') return plain(row[key]) === want;
      return Object.entries(want).every(([op, operand]) => {
        if (op === 'in') return (operand as unknown[]).includes(row[key]);
        if (op === 'gte') return Number(plain(row[key])) >= Number(plain(operand));
        if (op === 'not') return plain(row[key]) !== operand;
        throw new Error(`unknown filter ${op}`);
      });
    });
  const store: Record<string, Row[]> = {};
  const model = (name: string) => ({
    findMany: async ({ where, orderBy }: { where: Row; orderBy?: Record<string, string> }) => {
      const rows = (store[name] ?? []).filter((row) => matches(row, where));
      const [key, direction] = Object.entries(orderBy ?? {})[0] ?? [];
      if (!key) return rows;
      const sign = direction === 'desc' ? -1 : 1;
      return rows.sort((a, b) => sign * (Number(plain(a[key])) - Number(plain(b[key]))));
    },
  });
  return { store, prisma: { socialPost: model('socialPost'), auditLog: model('auditLog') } };
});
vi.mock('@/shared/lib/prisma', () => ({ prisma }));

import type { ClientScope } from '@/shared/server/client-scope';
import { postChangesService } from './post-changes.service';

const tenant = { organizationId: 'org-a', customerId: 'client-a' };
const scope = (customerId: string): ClientScope => ({
  organizationId: 'org-a',
  customerIds: [customerId],
});
const at = (time: string) => new Date(`2026-12-${time}:00Z`);
const picture = (name: string) => ({ id: name, url: `/files/${name}.jpg`, type: 'image' });
const asked = (text: string, extra: Row = {}) => ({
  clientNotes: [
    { at: '2026-12-20T10:00:00.000Z', text, approverId: 'apr-a', kind: 'change', ...extra },
  ],
});

let nextId = 0;
function post(content: string, extra: Row = {}): Row {
  nextId += 1;
  const deletedAt = (extra.deletedAt as Date) ?? null;
  return {
    id: `p${nextId}`,
    organizationId: 'org-a',
    customerId: 'client-a',
    group: 'g1',
    integrationId: 'ig',
    integration: { name: 'Aroma', providerIdentifier: 'instagram' },
    parentPostId: null,
    state: 'DRAFT',
    approvalStep: null,
    publishDate: new Date('2027-01-10T05:00:00Z'),
    content,
    firstComment: null,
    description: 'INTERNAL BRIEF',
    media: [picture('one'), picture('two')],
    settings: {},
    error: null,
    createdAt: new Date(at('18T10:00').getTime() + nextId),
    updatedAt: deletedAt ?? at('26T10:00'),
    deletedAt,
    ...extra,
  };
}

const forClient = async (customer = tenant) =>
  (await postChangesService.forClient(customer, ['g1'])).get('g1');

/** The client sent "Old text" back; the team wrote two drafts and sent the second. */
function newVersion(): Row[] {
  const ask = asked('Shorter, and another photo', {
    slide: 2,
    plannedFor: '2027-01-08T05:00:00.000Z',
  });
  return [
    post('Old text', {
      approvalStep: 'REJECTED',
      error: 'Shorter, and another photo',
      settings: ask,
      deletedAt: at('21T10:00'),
    }),
    post('SECRET first try', { settings: ask, deletedAt: at('22T10:00') }),
    post('SECRET in review', {
      approvalStep: 'INTERNAL',
      settings: ask,
      deletedAt: at('23T10:00'),
    }),
    post('SECRET refused by the team', {
      approvalStep: 'REJECTED',
      error: 'Off brand, ask Ravi',
      settings: ask,
      deletedAt: at('24T10:00'),
    }),
    post('New text', {
      approvalStep: 'CLIENT',
      settings: ask,
      media: [picture('one'), picture('three')],
    }),
  ];
}

beforeEach(() => {
  for (const key of Object.keys(store)) delete store[key];
});

describe('what changed since the client saw it', () => {
  it('compares with the version the client sent back, never with a draft in between', async () => {
    store.socialPost = newVersion();
    const changes = await forClient();
    expect(changes).toMatchObject({
      asked: { text: 'Shorter, and another photo', slide: 2 },
      // The time it had when the client answered; moving a post changes the old rows too.
      date: { before: '2027-01-08T05:00:00.000Z', now: '2027-01-10T05:00:00.000Z' },
      channels: [
        {
          channels: 'Instagram',
          text: { before: 'Old text', now: 'New text' },
          media: {
            before: [{ url: '/files/one.jpg' }, { url: '/files/two.jpg', mark: 'gone' }],
            now: [{ url: '/files/one.jpg' }, { url: '/files/three.jpg', mark: 'new' }],
          },
        },
      ],
    });
    expect(JSON.stringify(changes)).not.toMatch(/SECRET|INTERNAL|Ravi|apr-a/);
  });

  it('shows the client only the version that waits for them', async () => {
    store.socialPost = newVersion().map((row) =>
      row.deletedAt ? row : { ...row, approvalStep: 'INTERNAL' }
    );
    expect(await forClient()).toBeUndefined();
    // The team may compare before they send it.
    const changes = await postChangesService.forTeam(scope('client-a'), 'g1');
    expect(changes?.channels[0]?.text?.now).toBe('New text');
  });

  it('gives another client and another agency nothing', async () => {
    store.socialPost = newVersion();
    expect(await forClient({ ...tenant, customerId: 'client-b' })).toBeUndefined();
    expect(await forClient({ ...tenant, organizationId: 'org-x' })).toBeUndefined();
    await expect(postChangesService.forTeam(scope('client-b'), 'g1')).rejects.toMatchObject({
      status: 404,
    });
  });

  it('leaves out old versions that moved here with their channel from another client', async () => {
    store.socialPost = [
      post('Other brand', {
        approvalStep: 'CLIENT',
        deletedAt: at('21T10:00'),
        updatedAt: at('25T10:00'),
      }),
      post('Our post', { approvalStep: 'CLIENT' }),
    ];
    expect(await forClient()).toBeUndefined();
  });

  it('compares with a version that waited for them, or that they approved', async () => {
    const now = post('New text', { approvalStep: 'CLIENT' });
    store.socialPost = [post('Waited', { approvalStep: 'CLIENT', deletedAt: at('21T10:00') }), now];
    expect(await forClient()).toMatchObject({
      asked: null,
      channels: [{ text: { before: 'Waited' } }],
    });

    const approved = post('Approved', {
      approvalStep: 'APPROVED',
      state: 'QUEUE',
      deletedAt: at('23T10:00'),
    });
    store.socialPost = [approved, now];
    // Without the client's yes in the log it was the agency's own.
    expect(await forClient()).toBeUndefined();
    const yes = (customerId: string) => ({
      organizationId: 'org-a',
      action: 'approval.client_approve',
      targetType: 'post_group',
      targetId: 'g1',
      createdAt: at('22T10:00'),
      metadata: { customerId },
    });
    store.auditLog = [yes('client-b')];
    expect(await forClient()).toBeUndefined();
    store.auditLog = [yes('client-a')];
    const readLog = vi.spyOn(prisma.auditLog, 'findMany');
    expect(await forClient()).toMatchObject({ channels: [{ text: { before: 'Approved' } }] });
    // Only the part of the log since that version was made: the whole log is long and has no index.
    expect(readLog.mock.calls[0]![0].where.createdAt).toEqual({ gte: approved.createdAt });
  });

  it('says so when the post came back the same, and when only the time moved', async () => {
    const same = (extra: Row) =>
      post('Same', { approvalStep: 'CLIENT', settings: asked('Later please', extra) });
    store.socialPost = [same({ plannedFor: '2027-01-10T05:00:00.000Z' })];
    expect(await forClient()).toEqual({
      asked: { text: 'Later please', at: '2026-12-20T10:00:00.000Z' },
      channels: [],
      added: [],
      removed: [],
    });
    store.socialPost = [same({ plannedFor: '2027-01-08T05:00:00.000Z' })];
    expect(await forClient()).toMatchObject({ date: { before: '2027-01-08T05:00:00.000Z' } });
  });

  it('shows a file that goes out another way, and slides in another order', async () => {
    const story = (format: string) => [{ ...picture('one'), format }];
    const version = (media: object[], extra: Row = {}) =>
      post('Same', { approvalStep: 'CLIENT', media, ...extra });
    const old = { deletedAt: at('21T10:00') };
    store.socialPost = [version(story('post'), old), version(story('story'))];
    expect((await forClient())?.channels).toEqual([
      { channels: 'Instagram', format: { before: 'post', now: 'story' } },
    ]);

    store.socialPost = [
      version([picture('one'), picture('two')], old),
      version([picture('two'), picture('one')]),
    ];
    const media = (await forClient())?.channels[0]?.media;
    expect(media?.before.map((file) => file.mark)).toEqual([undefined, undefined]);
    expect(media?.now.map((file) => file.mark)).toEqual(['moved', 'moved']);
  });

  it('shows another title of a YouTube video', async () => {
    const video = (title: string, extra: Row = {}) =>
      post('Same', {
        approvalStep: 'CLIENT',
        integration: { name: 'Aroma', providerIdentifier: 'youtube' },
        settings: { options: { youtube: { title } } },
        ...extra,
      });
    store.socialPost = [video('Old title', { deletedAt: at('21T10:00') }), video('New title')];
    expect((await forClient())?.channels).toEqual([
      {
        channels: 'YouTube',
        details: {
          before: [{ label: 'Title', value: 'Old title' }],
          now: [{ label: 'Title', value: 'New title' }],
        },
      },
    ]);
  });

  it('has nothing to show the team while the change is still open', async () => {
    store.socialPost = [
      post('Old text', { approvalStep: 'REJECTED', error: 'Shorter', settings: asked('Shorter') }),
    ];
    expect(await postChangesService.forTeam(scope('client-a'), 'g1')).toBeNull();
  });

  it('shows an alt text that changed on the same picture, and only that one', async () => {
    const media = (alt: string | null) => [picture('one'), { ...picture('two'), alt }];
    store.socialPost = [
      post('Text', { approvalStep: 'CLIENT', media: media('A lamp'), deletedAt: at('21T10:00') }),
      post('Text', { approvalStep: 'CLIENT', media: media(null) }),
    ];
    expect((await forClient())?.channels).toEqual([
      {
        channels: 'Instagram',
        details: {
          before: [{ label: 'Alt text of slide 2', value: 'A lamp' }],
          now: [{ label: 'Alt text of slide 2', value: 'None' }],
        },
      },
    ]);
  });

  it('names one change on two channels once, with comments and a channel that was added', async () => {
    const fb = {
      integrationId: 'fb',
      integration: { name: 'Aroma', providerIdentifier: 'facebook' },
    };
    const li = {
      integrationId: 'li',
      integration: { name: 'Aroma', providerIdentifier: 'linkedin' },
    };
    const old = { approvalStep: 'CLIENT', deletedAt: at('21T10:00') };
    const now = { approvalStep: 'CLIENT', firstComment: '#tea' };
    store.socialPost = [
      post('Old', old),
      post('Old', { ...old, ...fb }),
      post('New', now),
      post('New', { ...now, ...fb }),
      post('New', { ...now, ...li }),
    ];
    expect(await forClient()).toEqual({
      asked: null,
      channels: [
        {
          channels: 'Instagram, Facebook',
          text: { before: 'Old', now: 'New' },
          comments: { before: [], now: ['#tea'] },
        },
      ],
      added: ['LinkedIn'],
      removed: [],
    });
  });
});
