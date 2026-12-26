import { describe, expect, it } from 'vitest';
import type { ChatMessage, ChatPage } from '../types/client-chat';
import { withNewestPage, withOlderPage, withSentMessage } from './client-chat.client';
import { readClientNotes, settingsForNextRun } from './client-notes';
import { isSafeFileUrl, linkParts } from './safe-url';

const message = (id: number): ChatMessage => ({
  id: String(id).padStart(3, '0'),
  from: 'CLIENT',
  senderName: 'A',
  text: '',
  files: [],
  about: null,
  createdAt: new Date(id * 1000).toISOString(),
});
const page = (ids: number[], hasMore = false): ChatPage => ({ messages: ids.map(message), hasMore });
const ids = (chat: ChatPage) => chat.messages.map((entry) => Number(entry.id));

describe('chat pages', () => {
  it('adds new messages and keeps the older ones on screen', () => {
    const shown = withOlderPage(page([3, 4], true), page([1, 2], false));
    expect(ids(shown)).toEqual([1, 2, 3, 4]);
    const next = withNewestPage(shown, page([3, 4, 5], true));
    expect(ids(next)).toEqual([1, 2, 3, 4, 5]);
    expect(next.hasMore).toBe(false);
  });

  it('starts over when more than a page arrived, so no gap is hidden', () => {
    const next = withNewestPage(page([1, 2]), page([8, 9], true));
    expect(ids(next)).toEqual([8, 9]);
    expect(next.hasMore).toBe(true);
  });

  it('never mixes two clients who use the same browser', () => {
    const next = withNewestPage(
      { ...page([1, 2]), chatId: 'client-a' },
      { ...page([3]), chatId: 'client-b' }
    );
    expect(next).toMatchObject({ chatId: 'client-b', hasMore: false });
    expect(ids(next)).toEqual([3]);
  });

  it('keeps an own message last when an answer from before it comes in late', () => {
    const shown = withSentMessage(page([1, 2]), message(3));
    expect(ids(withNewestPage(shown, page([1, 2])))).toEqual([1, 2, 3]);
    expect(ids(withSentMessage(shown, message(3)))).toEqual([1, 2, 3]);
  });
});

describe('linkParts', () => {
  it('links http and https only and keeps the text the same', () => {
    const text = 'See https://a.test/x?y=1. Or (http://b.test), not javascript:alert(1) <b>hi</b>';
    const parts = linkParts(text);
    expect(parts.map((part) => part.text).join('')).toBe(text);
    expect(parts.flatMap((part) => part.href ?? [])).toEqual(['https://a.test/x?y=1', 'http://b.test']);
  });

  it('does not run into markup or quotes', () => {
    const [, link] = linkParts('x https://a.test/"onclick="alert(1)');
    expect(link).toEqual({ text: 'https://a.test/', href: 'https://a.test/' });
  });

  it('leaves text without links alone', () => {
    expect(linkParts('hello')).toEqual([{ text: 'hello' }]);
    expect(linkParts('')).toEqual([]);
    expect(linkParts('https://')).toEqual([{ text: 'https://' }]);
  });
});

describe('isSafeFileUrl', () => {
  it('accepts own routes and http(s) only', () => {
    expect(isSafeFileUrl('/api/social/media/files/2026/12/a.jpg')).toBe(true);
    expect(isSafeFileUrl('https://cdn.test/a.jpg')).toBe(true);
    for (const bad of ['javascript:alert(1)', 'data:text/html,x', '//evil.test/a', '/\\evil.test', '', null]) {
      expect(isSafeFileUrl(bad)).toBe(false);
    }
  });
});

describe('client notes', () => {
  it('reads notes without who wrote them and skips broken ones', () => {
    const settings = { clientNotes: [{ at: '2026-12-26', text: 'Hi', approverId: 'apr' }, { text: 1 }, null] };
    expect(readClientNotes(settings)).toEqual([{ at: '2026-12-26', text: 'Hi' }]);
    expect(readClientNotes(null)).toEqual([]);
  });

  it('are left out of the next run of a repeating post', () => {
    expect(settingsForNextRun({ clientNotes: [{}], seriesDate: 'x', boardId: 'b' })).toEqual({ boardId: 'b' });
    expect(settingsForNextRun(null)).toEqual({});
  });
});
