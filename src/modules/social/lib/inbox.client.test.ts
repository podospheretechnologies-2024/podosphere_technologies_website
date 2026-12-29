import { describe, expect, it } from 'vitest';
import type { InboxMessageItem, InboxNoteItem, InboxThreadItem } from '../types/inbox';
import {
  addTags,
  appendText,
  autoReplyBlocker,
  autoPostLabel,
  autoRuleProblem,
  autoSettingsProblem,
  buildTimeline,
  bulkDoneText,
  cleanAutoRule,
  dayLabel,
  defaultComposerMode,
  filesLeft,
  inboxListUrl,
  initials,
  isLongForInstagram,
  LONG_FOR_INSTAGRAM,
  mergePages,
  limitToPost,
  newAutoRule,
  NO_INBOX_FILTERS,
  partlySentText,
  platformName,
  replyFileProblem,
  timeLeft,
} from './inbox.client';

function message(id: string, createdAt: string, rest: Partial<InboxMessageItem> = {}) {
  return {
    id,
    direction: 'inbound',
    body: id,
    media: [],
    kind: 'dm',
    sentBy: null,
    senderName: null,
    hiddenAt: null,
    createdAt,
    ...rest,
  } as InboxMessageItem;
}

function note(id: string, createdAt: string): InboxNoteItem {
  return { id, body: id, authorName: 'Asha', createdAt };
}

describe('inboxListUrl', () => {
  it('sends only what is set', () => {
    expect(inboxListUrl('open', '  ', NO_INBOX_FILTERS)).toBe(
      '/api/social/inbox?view=open&limit=50'
    );
    const url = inboxListUrl(
      'unread',
      ' price ',
      { ...NO_INBOX_FILTERS, platform: 'instagram', assigneeId: 'unassigned' },
      '2026-12-26T10:00:00.000Z'
    );
    expect(Object.fromEntries(new URL(url, 'https://x.test').searchParams)).toEqual({
      view: 'unread',
      limit: '50',
      platform: 'instagram',
      assigneeId: 'unassigned',
      q: 'price',
      before: '2026-12-26T10:00:00.000Z',
    });
  });

  it('leaves the assignee out of "Mine"', () => {
    expect(inboxListUrl('mine', '', { ...NO_INBOX_FILTERS, assigneeId: 'u1' })).not.toContain(
      'assigneeId'
    );
  });
});

describe('mergePages', () => {
  it('keeps a chat once', () => {
    const thread = (id: string) => ({ id }) as InboxThreadItem;
    const ids = mergePages([
      [thread('a'), thread('b')],
      [thread('b'), thread('c')],
    ]);
    expect(ids.map((item) => item.id)).toEqual(['a', 'b', 'c']);
  });
});

describe('bulkDoneText', () => {
  const members = [
    { id: 'user-1', name: 'Riya', email: 'riya@example.com', inboxClients: 'all' as const },
  ];
  const text = (input: Parameters<typeof bulkDoneText>[0], updated: number, skipped = 0) =>
    bulkDoneText(input, { updated, skipped }, members);

  it('says what happened to how many chats', () => {
    expect(text({ action: 'close' }, 3)).toBe('3 chats closed.');
    expect(text({ action: 'read' }, 1)).toBe('1 chat marked read.');
    expect(text({ action: 'assign', assigneeId: 'user-1' }, 2)).toBe('2 chats assigned to Riya.');
    expect(text({ action: 'assign', assigneeId: null }, 2)).toBe('2 chats no longer assigned.');
    expect(text({ action: 'label', label: 'VIP' }, 2, 1)).toBe(
      '2 chats labelled “VIP”. 1 skipped.'
    );
  });
});

describe('platformName', () => {
  it('names every channel of the inbox', () => {
    expect(['instagram', 'facebook', 'website'].map(platformName)).toEqual([
      'Instagram',
      'Facebook',
      'Website',
    ]);
  });
});

describe('buildTimeline', () => {
  it('puts notes between messages in time order', () => {
    const items = buildTimeline(
      [message('m1', '2026-12-26T09:00:00Z'), message('m2', '2026-12-26T09:10:00Z')],
      [note('n1', '2026-12-26T09:05:00Z')]
    );
    expect(items.map((item) => item.type)).toEqual(['day', 'kind', 'message', 'note', 'message']);
    expect(items.at(-1)).toMatchObject({ id: 'm2', startsRun: true });
  });

  it('tags the kind only where it changes and ignores old messages without one', () => {
    const items = buildTimeline(
      [
        message('m1', '2026-12-26T09:00:00Z', { kind: 'comment' }),
        message('m2', '2026-12-26T09:01:00Z', { kind: null }),
        message('m3', '2026-12-26T09:02:00Z', { kind: 'comment' }),
        message('m4', '2026-12-26T09:03:00Z', { kind: 'dm' }),
      ],
      []
    );
    const kinds = items.filter((item) => item.type === 'kind').map((item) => item.kind);
    expect(kinds).toEqual(['comment', 'dm']);
  });

  it('starts a new run when someone else on our side writes', () => {
    const items = buildTimeline(
      [
        message('m1', '2026-12-26T09:00:00Z', { direction: 'outbound', sentBy: 'auto' }),
        message('m2', '2026-12-26T09:01:00Z', { direction: 'outbound', sentBy: 'team' }),
        message('m3', '2026-12-26T09:02:00Z', { direction: 'outbound', sentBy: 'team' }),
      ],
      []
    );
    const runs = items.filter((item) => item.type === 'message').map((item) => item.startsRun);
    expect(runs).toEqual([true, true, false]);
  });
});

describe('defaultComposerMode', () => {
  it('answers the way the person wrote', () => {
    expect(defaultComposerMode('dm', ['comment', 'dm'])).toBe('dm');
    expect(defaultComposerMode('comment', ['comment', 'dm'])).toBe('comment');
    expect(defaultComposerMode(null, ['dm'])).toBe('dm');
  });

  it('never turns a private chat into a public answer', () => {
    expect(defaultComposerMode('dm', ['comment'])).toBe('note');
    expect(defaultComposerMode(null, [])).toBe('note');
  });
});

describe('dates', () => {
  const now = new Date(2026, 11, 26, 12, 0);

  it('names the day', () => {
    expect(dayLabel(new Date(2026, 11, 26, 1).toISOString(), now)).toBe('Today');
    expect(dayLabel(new Date(2026, 11, 25, 23).toISOString(), now)).toBe('Yesterday');
    expect(dayLabel(new Date(2025, 11, 26).toISOString(), now)).toContain('2025');
  });

  it('counts the reply window down', () => {
    const inMinutes = (minutes: number) =>
      timeLeft(new Date(now.getTime() + minutes * 60_000).toISOString(), now.getTime());
    expect(inMinutes(312)).toBe('5h 12m left');
    expect(inMinutes(9)).toBe('9m left');
    expect(inMinutes(0.5)).toBe('less than a minute left');
    expect(inMinutes(-1)).toBeNull();
    expect(timeLeft(null, now.getTime())).toBeNull();
  });
});

describe('text helpers', () => {
  it('makes initials', () => {
    expect(initials('Asha Rao')).toBe('AR');
    expect(initials('siyara')).toBe('SI');
    expect(initials('🌸 flower')).toBe('🌸F');
    expect(initials(null)).toBe('?');
  });

  it('keeps typed text when a saved reply is added', () => {
    expect(appendText('Hi  ', 'Thanks')).toBe('Hi\nThanks');
    expect(appendText(' ', 'Thanks')).toBe('Thanks');
  });

  it('adds tags once, trimmed and within the limits', () => {
    expect(addTags(['VIP'], ' vip , New   lead ,')).toEqual(['VIP', 'New lead']);
    expect(addTags(['a'], 'b, c', { max: 2, maxLength: 5 })).toEqual(['a', 'b']);
    expect(addTags([], 'abcdef', { max: 2, maxLength: 3 })).toEqual(['abc']);
  });

  it('measures Instagram messages in bytes', () => {
    expect(isLongForInstagram('a'.repeat(1000))).toBe(false);
    expect(isLongForInstagram('न'.repeat(334))).toBe(true);
  });
});

describe('auto rules', () => {
  const rule = { ...newAutoRule(), name: 'Price', keywords: ['price'], replyWith: 'text' as const };

  it('drops text of hidden fields', () => {
    const texts = { commentText: 'Sent!', dmText: ' Hi ', aiNotes: 'Notes' };
    expect(cleanAutoRule({ ...rule, ...texts, source: 'dm' })).toMatchObject({
      commentText: null,
      dmText: 'Hi',
      aiNotes: null,
    });
    expect(cleanAutoRule({ ...rule, ...texts, replyWith: 'ai_draft' })).toMatchObject({
      commentText: null,
      dmText: null,
      aiNotes: 'Notes',
    });
    expect(
      cleanAutoRule({ ...rule, ...texts, trigger: 'any', replyWith: 'ai_send' })
    ).toMatchObject({ keywords: [], commentText: null, dmText: 'Hi' });
  });

  it('limits a rule to one post', () => {
    const post = {
      externalId: 'p7',
      platform: 'instagram' as const,
      publishedAt: '2026-12-26T10:00:00Z',
      text: 'Comment DEMO',
      thumbnailUrl: null,
    };
    const limited = { ...rule, ...limitToPost(post) };
    expect(limited).toMatchObject({
      postExternalId: 'p7',
      source: 'comment',
      platform: 'instagram',
    });
    expect({ ...limited, ...limitToPost(null) }).toMatchObject({ postExternalId: null });
    expect(autoPostLabel(post)).toMatch(/Dec.*Instagram: Comment DEMO/);
    expect(autoPostLabel({ ...post, text: '' })).toMatch(/No text/);
  });

  it('says what is missing', () => {
    expect(autoRuleProblem({ ...rule, name: ' ' })).toMatch(/name/);
    expect(autoRuleProblem({ ...rule, keywords: [] })).toMatch(/word/);
    expect(autoRuleProblem({ ...rule, commentText: 'Hi' })).toMatch(/private message/);
    expect(autoRuleProblem({ ...rule, source: 'comment', commentText: 'Hi' })).toBeNull();
    expect(autoRuleProblem({ ...rule, dmText: 'Hi' })).toBeNull();
    expect(autoRuleProblem({ ...rule, replyWith: 'ai_draft' })).toBeNull();
    expect(
      autoRuleProblem({ ...rule, trigger: 'first_message', source: 'comment', commentText: 'Hi' })
    ).toMatch(/DM/);
  });

  it('checks the Instagram length unless the rule is for Facebook only', () => {
    const dmText = 'न'.repeat(400);
    expect(autoRuleProblem({ ...rule, dmText })).toBe(LONG_FOR_INSTAGRAM);
    expect(autoRuleProblem({ ...rule, dmText, platform: 'facebook' })).toBeNull();
  });

  it('checks the settings', () => {
    const settings = {
      enabled: false,
      hoursStart: '10:00',
      hoursEnd: '19:00',
      hoursTimezone: 'Asia/Kolkata',
      hoursDays: [1],
      handoverKeywords: ['team'],
      handoverMessage: 'Sure.',
      signature: '',
      assigneeId: null,
    };
    expect(autoSettingsProblem(settings)).toBeNull();
    expect(autoSettingsProblem({ ...settings, hoursDays: [] })).toMatch(/day/);
    expect(autoSettingsProblem({ ...settings, handoverMessage: ' ' })).toMatch(/message/);
  });
});

describe('autoReplyBlocker', () => {
  const channel = { id: 'c', platform: 'instagram', name: 'shop', needsReconnect: false };
  const active = { id: 'r', ...newAutoRule() };

  it('needs a working account and an active rule', () => {
    expect(autoReplyBlocker({ channels: [], rules: [active] })).toMatch(/Connect/);
    expect(
      autoReplyBlocker({ channels: [{ ...channel, needsReconnect: true }], rules: [active] })
    ).toMatch(/Reconnect/);
    expect(
      autoReplyBlocker({ channels: [channel], rules: [{ ...active, active: false }] })
    ).toMatch(/rule/);
    expect(autoReplyBlocker({ channels: [channel], rules: [active] })).toBeNull();
  });
});

describe('photos in a chat', () => {
  const photo = (id: string, createdAt: string, rest: Partial<InboxMessageItem> = {}) =>
    message(id, createdAt, {
      direction: 'outbound',
      body: '',
      media: [{ type: 'image', url: `/api/social/media/files/${id}.jpg`, name: null }],
      ...rest,
    });

  it('shows photos sent one after the other as one block, and nothing else with them', () => {
    const items = buildTimeline(
      [
        photo('a', '2026-12-28T10:00:00Z'),
        photo('b', '2026-12-28T10:00:05Z'),
        message('text', '2026-12-28T10:00:09Z', { direction: 'outbound' }),
        photo('c', '2026-12-28T10:00:12Z'),
        photo('later', '2026-12-28T10:30:00Z'),
        photo('theirs', '2026-12-28T10:30:05Z', { direction: 'inbound' }),
      ],
      []
    ).filter((item) => item.type === 'message');
    expect(items.map((item) => [item.id, item.message.media.length])).toEqual([
      ['a', 2],
      ['text', 0],
      ['c', 1],
      ['later', 1],
      ['theirs', 1],
    ]);
  });

  it('keeps only the files that did not go out, in their order', () => {
    const uploaded = ['t1', 't2', 't3', 't4', 't5'].map((token) => ({ token }) as never);
    const messages = [photo('a', ''), photo('b', '')];
    const unsent = { files: ['t3', 't4', 't5'], text: '', reason: 'Meta is slow right now.' };
    expect(filesLeft(uploaded, { messages, unsent } as never)).toEqual({
      left: uploaded.slice(2),
      problem: expect.stringMatching(/^2 of 5 sent\./),
    });
    expect(filesLeft(uploaded, { messages, unsent: null } as never)).toBeNull();
    // Only the text is left: that goes on in the text box.
    const onlyText = { files: [], text: 'Hi', reason: 'No' };
    expect(filesLeft(uploaded, { messages, unsent: onlyText } as never)).toBeNull();
  });

  it('says how much of a reply went out', () => {
    const result = { messages: [photo('a', ''), photo('b', '')], unsent: null };
    expect(partlySentText(result as never)).toBeNull();
    const unsent = { files: ['t3'], text: 'Here you go', reason: 'Meta is slow right now.' };
    expect(partlySentText({ ...result, unsent } as never)).toMatch(
      /^2 of 4 sent\. Meta is slow right now\./
    );
  });
});

describe('replyFileProblem', () => {
  const file = (name: string, type: string, size = 1000) => ({ name, type, size });

  it.each([
    [file('a.jpg', 'image/jpeg'), null],
    [file('a.mp4', 'video/mp4'), null],
    [file('a.pdf', 'application/pdf'), null],
    [file('a.heic', ''), /HEIC/],
    [file('a.mov', 'video/quicktime'), /MOV/],
    [file('a.docx', 'application/msword'), /only photos, MP4 videos and PDF/],
    [file('a.mp4', 'video/mp4', 26 * 1024 * 1024), /larger than 25 MB/],
  ])('%j', (picked, problem) => {
    const answer = replyFileProblem(picked);
    if (problem) expect(answer).toMatch(problem);
    else expect(answer).toBeNull();
  });
});
