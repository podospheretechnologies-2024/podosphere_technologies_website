import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

type Row = Record<string, unknown>;

// A small in-memory database, so the tests see which rows really come back.
const { store, prisma } = vi.hoisted(() => {
  const plain = (value: unknown) => (value instanceof Date ? value.getTime() : (value ?? null));
  const matches = (row: Row, where: Row): boolean =>
    Object.entries(where).every(([key, want]) => {
      if (key === 'AND') return (want as Row[]).every((entry) => matches(row, entry));
      if (key === 'OR') return (want as Row[]).some((entry) => matches(row, entry));
      const value = plain(row[key]) as number;
      if (want === null || typeof want !== 'object') return value === want;
      return Object.entries(want).every(([op, operand]) => {
        // The JSON filter of MySQL, as far as the notes of a client need it.
        if (op === 'path') return true;
        if (op === 'array_contains') {
          const key = (want as { path: string }).path.replace('$.', '');
          const list = (row.settings as Row | undefined)?.[key];
          return Array.isArray(list) && list.some((entry) => matches(entry, operand as Row));
        }
        if (op === 'in') return (operand as unknown[]).includes(value);
        if (op === 'not') return value !== operand;
        if (op === 'gte') return value >= (plain(operand) as number);
        if (op === 'lt') return value < (plain(operand) as number);
        if (op === 'lte') return value <= (plain(operand) as number);
        throw new Error(`unknown filter ${op}`);
      });
    });
  const store: Record<string, Row[]> = {};
  const model = (name: string) => ({
    findMany: async ({ where }: { where: Row }) =>
      (store[name] ?? []).filter((row) => matches(row, where)),
    findUnique: async ({ where }: { where: Row }) =>
      (store[name] ?? []).find((row) => matches(row, where)) ?? null,
  });
  const names = [
    'organization',
    'socialIntegration',
    'socialPost',
    'socialExternalPost',
    'auditLog',
  ];
  return { store, prisma: Object.fromEntries(names.map((name) => [name, model(name)])) };
});
vi.mock('@/shared/lib/prisma', () => ({ prisma }));

import { postVersion, type VersionRow } from '../approvals/post-version';
import { UnconfirmedPublishError } from '../integrations/core/provider.errors';
import { portalContentService } from './portal-content.service';
import { portalGrowthContentService } from './portal-growth-content.service';

const INTERRUPTED =
  'Publishing was interrupted. The post may already be live, so check Instagram before trying again.';
const session = { organizationId: 'org-a', customerId: 'client-a' };
const channel = (
  id: string,
  provider: string,
  customerId = 'client-a',
  organizationId = 'org-a'
) => ({
  id,
  organizationId,
  customerId,
  deletedAt: null,
  name: `${provider} of ${customerId}`,
  username: null,
  picture: null,
  providerIdentifier: provider,
});
const channels = [
  channel('ig', 'instagram'),
  channel('fb', 'facebook'),
  channel('yt', 'youtube'),
  channel('pin', 'pinterest'),
  channel('ig-b', 'instagram', 'client-b'),
  channel('ig-x', 'instagram', 'client-a', 'org-x'),
];

let nextId = 0;
/** A post on Instagram of client A, planned for 10 January 2027 at 10:30 India time. */
function post(content: string, extra: Row = {}): Row {
  const integrationId = (extra.integrationId as string) ?? 'ig';
  const integration = channels.find((row) => row.id === integrationId)!;
  nextId += 1;
  return {
    id: `p${nextId}`,
    organizationId: integration.organizationId,
    customerId: integration.customerId,
    integrationId,
    integration,
    group: `g${nextId}`,
    parentPostId: null,
    state: 'DRAFT',
    approvalStep: null,
    publishDate: new Date('2027-01-10T05:00:00Z'),
    title: null,
    content,
    firstComment: null,
    media: [],
    settings: {},
    error: null,
    releaseId: null,
    releaseUrl: null,
    createdAt: new Date('2026-12-20T05:00:00Z'),
    deletedAt: null,
    ...extra,
  };
}
const live = (caption: string, publishedAt: string, extra: Row = {}): Row => ({
  id: `x-${caption}`,
  integrationId: 'ig',
  externalId: `ext-${caption}`,
  caption,
  permalink: null,
  thumbnailUrl: null,
  publishedAt: new Date(publishedAt),
  ...extra,
});
const note = (text: string) => ({ clientNotes: [{ at: '2026-12-20T10:00:00.000Z', text }] });

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-26T06:00:00Z') });
  for (const key of Object.keys(store)) delete store[key];
  store.organization = [
    { id: 'org-a', timeZone: 'Asia/Kolkata' },
    { id: 'org-x', timeZone: 'Asia/Kolkata' },
  ];
  store.socialIntegration = channels;
});
afterEach(() => vi.useRealTimers());

const january = () => portalContentService.get(session, '2027-01');

describe('what a client sees in the calendar', () => {
  it('leaves out everything the agency is still working on', async () => {
    store.socialPost = [
      post('Plain draft'),
      post('In our review', { approvalStep: 'INTERNAL' }),
      post('Agency said no', { approvalStep: 'REJECTED', error: 'Wrong price, ask Ravi' }),
      post('Agency said no after a client note', {
        approvalStep: 'REJECTED',
        error: 'Off brand',
        settings: note('Nice'),
      }),
      post('Deleted', { approvalStep: 'CLIENT', deletedAt: new Date() }),
    ];
    const page = await january();
    expect(page.items).toEqual([]);
    expect(page.needsYou).toEqual([]);
    const growth = await portalGrowthContentService.summary(session);
    expect(growth.items).toEqual([]);
    expect(Object.values(growth.counts)).toEqual(Array(7).fill(0));
  });

  it('shows what was sent, asked to change, agreed and published', async () => {
    store.socialPost = [
      post('Sent', { approvalStep: 'CLIENT' }),
      post('Change', { approvalStep: 'REJECTED', error: 'New photo', settings: note('New photo') }),
      post('Agreed', { state: 'QUEUE', approvalStep: 'APPROVED' }),
      post('Never asked', { state: 'QUEUE' }),
      post('Failed', { state: 'ERROR', approvalStep: 'APPROVED' }),
      post('Unsure', { state: 'ERROR', error: INTERRUPTED }),
      post('Out', { state: 'PUBLISHED', releaseUrl: 'https://instagram.com/p/1' }),
    ];
    const { items, needsYou } = await january();
    expect(items.map(({ text, state }) => [text, state])).toEqual([
      ['Sent', 'needs_you'],
      ['Change', 'changes_asked'],
      ['Agreed', 'approved'],
      ['Never asked', 'planned'],
      ['Failed', 'delayed'],
      ['Unsure', 'checking'],
      ['Out', 'published'],
    ]);
    expect(items[1]).toMatchObject({ reason: 'New photo', decidedAt: '2026-12-20T10:00:00.000Z' });
    expect(items.at(-1)!.channels[0]!.permalink).toBe('https://instagram.com/p/1');
    expect(needsYou.map((item) => item.text)).toEqual(['Sent']);
    const growth = await portalGrowthContentService.summary(session);
    expect(Object.values(growth.counts)).toEqual(Array(7).fill(1));
  });

  it('opens from a reminder on the month of the next waiting post', async () => {
    store.socialPost = [
      post('Late', { approvalStep: 'CLIENT', publishDate: new Date('2026-11-10T05:00:00Z') }),
      post('Next', { approvalStep: 'CLIENT' }),
    ];
    expect((await portalContentService.get(session)).month).toBe('2026-12');
    expect((await portalContentService.get(session, undefined, true)).month).toBe('2027-01');
    expect((await portalContentService.get(session, '2027-03', true)).month).toBe('2027-03');
  });

  it('counts a post on two channels once on the Growth page, what needs the client first', async () => {
    const both = (text: string, extra: Row) => [
      post(text, { ...extra, group: text }),
      post(text, { ...extra, group: text, integrationId: 'fb' }),
    ];
    store.socialPost = [
      ...both('Out', { state: 'PUBLISHED', publishDate: new Date('2026-12-20T05:00:00Z') }),
      ...both('Newer', { state: 'PUBLISHED', publishDate: new Date('2026-12-22T05:00:00Z') }),
      ...both('Coming', { state: 'QUEUE' }),
      // Planned long ago and still waiting: the Overview counts it too.
      ...both('Sent', { approvalStep: 'CLIENT', publishDate: new Date('2026-10-01T05:00:00Z') }),
    ];
    const { counts, items } = await portalGrowthContentService.summary(session);
    expect(counts).toMatchObject({ needs_you: 1, planned: 1, published: 2 });
    expect(items.map(({ title, channel }) => [title, channel])).toEqual([
      ['Sent', 'Instagram, Facebook'],
      ['Coming', 'Instagram, Facebook'],
      ['Newer', 'Instagram, Facebook'],
      ['Out', 'Instagram, Facebook'],
    ]);
  });

  it('shows the channel options in words, without ids', async () => {
    const options = {
      youtube: { title: 'Diwali film', privacy: 'unlisted', thumbnailMediaId: 'media-SECRET' },
      pinterest: { boardId: 'board-SECRET', boardName: 'Lamps', link: 'https://shop.in/lamp' },
    };
    const sent = { approvalStep: 'CLIENT', group: 'one', settings: { options } };
    store.socialPost = [
      post('Video', { ...sent, integrationId: 'yt' }),
      post('Pin', { ...sent, integrationId: 'pin' }),
      // Options of another platform on this channel would not be published.
      post('Photo', { ...sent, integrationId: 'ig' }),
    ];
    const { needsYou } = await january();
    expect(needsYou[0]!.channels.map((entry) => entry.details)).toEqual([
      [
        { label: 'Title', value: 'Diwali film' },
        { label: 'Visibility', value: 'Unlisted' },
        { label: 'Thumbnail', value: 'Own picture' },
      ],
      [
        { label: 'Board', value: 'Lamps' },
        { label: 'Link', value: 'https://shop.in/lamp' },
      ],
      undefined,
    ]);
    expect(JSON.stringify(needsYou)).not.toContain('SECRET');
  });

  it('says who shares an Instagram post, who is on it and where it is', async () => {
    const instagram = {
      collaborators: ['asha.decor'],
      userTags: [{ mediaId: 'media-SECRET', username: 'ravi', x: 0.5, y: 0.5 }],
      locationId: 'page-SECRET',
      locationName: 'Clay House',
    };
    store.socialPost = [
      post('Photo', {
        approvalStep: 'CLIENT',
        integrationId: 'ig',
        settings: { options: { instagram } },
      }),
    ];
    const { needsYou } = await january();
    expect(needsYou[0]!.channels[0]!.details).toEqual([
      { label: 'Collaborators', value: '@asha.decor' },
      { label: 'Tagged people', value: '@ravi' },
      { label: 'Location', value: 'Clay House' },
    ]);
    expect(JSON.stringify(needsYou)).not.toContain('SECRET');
  });

  it('says that the team works on a change, without the unfinished version', async () => {
    const asked = {
      clientNotes: [
        { at: '2026-12-20T10:00:00.000Z', text: 'New photo', approverId: 'x', kind: 'change' },
      ],
    };
    const options = { youtube: { title: 'SECRET option' } };
    const edited = {
      settings: { ...asked, options },
      title: 'SECRET title',
      media: [{ url: '/SECRET.jpg' }],
    };
    store.socialPost = [
      post('SECRET edited', { ...edited, group: 'one', firstComment: 'SECRET comment' }),
      post('SECRET reply', { group: 'one', parentPostId: `p${nextId}` }),
      post('SECRET in review', { ...edited, approvalStep: 'INTERNAL' }),
      post('SECRET refused', { ...edited, approvalStep: 'REJECTED', error: 'SECRET reason' }),
      post('Sent again', { settings: asked, approvalStep: 'CLIENT' }),
      post('SECRET approved, then edited', {
        settings: { clientNotes: [{ ...asked.clientNotes[0], kind: 'answered' }] },
      }),
    ];
    const page = await january();
    expect(page.items).toHaveLength(4);
    for (const item of page.items.slice(0, 3)) {
      expect(item).toMatchObject({
        state: 'changes_asked',
        working: true,
        text: '',
        media: [],
        reason: 'New photo',
      });
      expect(item.channels[0]).toMatchObject({ provider: 'instagram', text: '', comments: [] });
      expect(item.version).toBeUndefined();
    }
    expect(page.items[3]).toMatchObject({ text: 'Sent again', state: 'needs_you' });
    expect(page.needsYou).toHaveLength(1);
    const growth = await portalGrowthContentService.summary(session);
    expect(growth.items.map((item) => item.title)).toEqual([
      'Sent again',
      ...Array(3).fill('Your team is working on your change'),
    ]);
    expect(JSON.stringify([page, growth])).not.toContain('SECRET');
  });

  it('gives a post that needs the client the version their yes is checked against', async () => {
    const root = post('Text', { group: 'g', approvalStep: 'CLIENT', firstComment: '#a' });
    const rows = [
      root,
      post('Reply', { group: 'g', approvalStep: 'CLIENT', parentPostId: root.id }),
      post('Text', { group: 'g', approvalStep: 'CLIENT', integrationId: 'fb' }),
    ];
    store.socialPost = [...rows, post('Agreed', { state: 'QUEUE' })];
    const page = await january();
    const version = postVersion(rows as unknown as VersionRow[]);
    expect(page.needsYou[0]!.version).toBe(version);
    expect(page.items.map((item) => item.version)).toEqual([version, undefined]);
  });

  it('shows a failed post as delayed and says nothing about the error', async () => {
    store.socialPost = [post('Failed', { state: 'ERROR', error: 'Token of page 42 expired' })];
    const page = await january();
    expect(page.items).toMatchObject([{ text: 'Failed', state: 'delayed' }]);
    expect(JSON.stringify(page)).not.toMatch(/Token|error|ERROR|failed"/);
  });

  it('does not call a post delayed that may be live, nor one of which only a comment failed', async () => {
    const root = post('Live', { group: 'g', state: 'PUBLISHED' });
    store.socialPost = [
      root,
      post('Comment', { group: 'g', state: 'ERROR', parentPostId: root.id, error: INTERRUPTED }),
      post('Unsure', { state: 'ERROR', error: INTERRUPTED }),
      post('Unconfirmed', {
        state: 'ERROR',
        error: new UnconfirmedPublishError('instagram', 'Instagram').message,
      }),
    ];
    const page = await january();
    expect(page.items.map(({ text, state }) => [text, state])).toEqual([
      ['Live', 'published'],
      ['Unsure', 'checking'],
      ['Unconfirmed', 'checking'],
    ]);
    expect(JSON.stringify(page)).not.toMatch(/interrupted|confirm this/);
    expect((await portalGrowthContentService.summary(session)).counts).toMatchObject({
      published: 1,
      checking: 2,
      delayed: 0,
    });
  });

  it('calls a post approved only when the yes was the client’s own', async () => {
    const agreed = { state: 'QUEUE', approvalStep: 'APPROVED' };
    store.socialPost = ['client', 'agency', 'both', 'other', 'old'].map((group) =>
      post(group, { ...agreed, group })
    );
    const yes = (targetId: string, action: string, metadata: Row = {}): Row => ({
      organizationId: 'org-a',
      targetId,
      action: `approval.${action}`,
      metadata: { customerId: 'client-a', ...metadata },
      createdAt: new Date('2026-12-21T05:00:00Z'),
    });
    const scheduled = { scheduledFor: '2027-01-10T05:00:00.000Z' };
    store.auditLog = [
      yes('client', 'internal_approve'),
      yes('client', 'client_approve'),
      yes('agency', 'internal_approve', scheduled),
      yes('both', 'client_approve'),
      yes('both', 'internal_approve', scheduled),
      yes('other', 'internal_approve', { ...scheduled, customerId: 'client-b' }),
    ];
    const states = (await january()).items.map(({ text, state }) => [text, state]);
    expect(states).toEqual([
      ['client', 'approved'],
      ['agency', 'planned'],
      ['both', 'planned'],
      ['other', 'approved'],
      ['old', 'approved'],
    ]);
    expect((await portalGrowthContentService.summary(session)).counts).toMatchObject({
      approved: 3,
      planned: 2,
    });
  });

  it('never returns posts of another client or another organization', async () => {
    const states = [
      { approvalStep: 'CLIENT' },
      { state: 'QUEUE' },
      { state: 'PUBLISHED', releaseId: 'r1' },
    ];
    store.socialPost = ['ig-b', 'ig-x'].flatMap((integrationId) =>
      states.map((state) => post('Secret', { integrationId, group: 'shared', ...state }))
    );
    store.socialPost.push(post('Mine', { group: 'shared', approvalStep: 'CLIENT' }));
    store.socialExternalPost = [
      live('Secret', '2027-01-10T05:00:00Z', { integrationId: 'ig-b' }),
      live('Secret too', '2027-01-10T05:00:00Z', { integrationId: 'ig-x' }),
    ];
    const page = await january();
    expect(page.items.map((item) => item.text)).toEqual(['Mine']);
    expect(page.items[0]!.channels).toHaveLength(1);
    expect(page.needsYou).toHaveLength(1);
    expect(JSON.stringify(page)).not.toContain('Secret');
  });

  it('keeps settings and notes of the agency out of the answer', async () => {
    store.socialPost = [
      post('Sent', {
        approvalStep: 'CLIENT',
        settings: { ...note('Swap the photo'), mediaBrief: 'cheap stock photo' },
      }),
    ];
    const page = await january();
    expect(page.needsYou[0]!.notes).toEqual([
      { at: '2026-12-20T10:00:00.000Z', text: 'Swap the photo' },
    ]);
    expect(JSON.stringify(page)).not.toMatch(/cheap|settings/);
  });
});

describe('one entry per post', () => {
  it('joins the channels of a post and keeps the text of each', async () => {
    const group = { group: 'g', approvalStep: 'CLIENT' };
    const root = post('Short', { ...group, firstComment: '#sale' });
    store.socialPost = [
      root,
      post('Second part', { ...group, parentPostId: root.id }),
      post('Long text', { ...group, integrationId: 'fb' }),
    ];
    const { items } = await january();
    expect(items).toHaveLength(1);
    expect(items[0]!.channels.map(({ provider, text }) => [provider, text])).toEqual([
      ['instagram', 'Short'],
      ['facebook', 'Long text'],
    ]);
    expect(items[0]!.channels[0]!.comments.map((comment) => comment.text)).toEqual([
      '#sale',
      'Second part',
    ]);
  });

  it('does not call a channel published when only the other one is', async () => {
    store.socialPost = [
      post('Both', { group: 'g', state: 'PUBLISHED' }),
      post('Both', { group: 'g', state: 'ERROR', integrationId: 'fb' }),
    ];
    const { items } = await january();
    expect(items.map(({ state, channels: on }) => [state, on.map((c) => c.provider)])).toEqual([
      ['published', ['instagram']],
      ['delayed', ['facebook']],
    ]);
  });

  it('shows a published post once, also when the sync found it on the platform', async () => {
    store.socialPost = [
      post('Ours', { state: 'PUBLISHED', releaseId: '178' }),
      post('Our video', { state: 'PUBLISHED', integrationId: 'fb', releaseId: '555' }),
      // Planned well before this month and published late: it belongs to its planned day.
      post('Long ago', {
        state: 'PUBLISHED',
        releaseId: '179',
        publishDate: new Date('2026-11-28T18:29:00Z'),
      }),
    ];
    store.socialExternalPost = [
      live('Ours', '2027-01-10T05:00:09Z', { externalId: '178' }),
      live('Our video', '2027-01-10T05:01:00Z', {
        integrationId: 'fb',
        externalId: '42_900',
        permalink: 'https://www.facebook.com/42/videos/555/',
      }),
      live('Long ago', '2027-01-10T05:00:00Z', { externalId: '179' }),
      live('Posted by hand', '2027-01-11T05:00:00Z', {
        permalink: 'https://instagram.com/p/2',
        thumbnailUrl: 'https://cdn.test/2.jpg',
      }),
    ];
    const { items } = await january();
    expect(items.map((item) => item.text)).toEqual(['Ours', 'Our video', 'Posted by hand']);
    expect(items[2]).toMatchObject({
      group: null,
      state: 'published',
      media: [{ url: 'https://cdn.test/2.jpg' }],
    });
  });
});

describe('days and months in India time', () => {
  const at = (text: string, publishDate: string) =>
    post(text, { state: 'QUEUE', publishDate: new Date(publishDate) });

  it('puts posts between 00:00 and 05:29 on the Indian day', async () => {
    store.socialPost = [
      at('Before the grid', '2026-12-27T18:29:59Z'),
      at('First minute of the grid', '2026-12-27T18:30:00Z'),
      at('1 January 00:00', '2026-12-31T18:30:00Z'),
      at('Last minute of the grid', '2027-01-31T18:29:00Z'),
      at('After the grid', '2027-01-31T18:30:00Z'),
    ];
    // January 2027 is shown in the weeks of Monday 28 December to Sunday 31 January.
    expect((await january()).items.map((item) => item.text)).toEqual([
      'First minute of the grid',
      '1 January 00:00',
      'Last minute of the grid',
    ]);
  });

  it('opens the month and day it is in India', async () => {
    vi.setSystemTime(new Date('2026-12-31T19:00:00Z'));
    expect(await portalContentService.get(session)).toMatchObject({
      month: '2027-01',
      today: '2027-01-01',
      timeZone: 'Asia/Kolkata',
    });
    expect((await portalContentService.get(session, '2026-13')).month).toBe('2027-01');
  });

  it('lists what waits for the client whatever its month', async () => {
    store.socialPost = [
      post('Late', { approvalStep: 'CLIENT', publishDate: new Date('2026-11-01T05:00:00Z') }),
    ];
    const page = await january();
    expect(page.items).toEqual([]);
    expect(page.needsYou.map((item) => item.text)).toEqual(['Late']);
  });
});
