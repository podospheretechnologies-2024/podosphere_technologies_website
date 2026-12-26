import { readFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { AgencyChatListItem, ChatMessage } from '../types/client-chat';
import type { TeamChatListItem, TeamMessage, TeamPerson } from '../types/team-chat';
import {
  asRemoved,
  chatRows,
  clientChatEntries,
  clientEntryRun,
  filterChatRows,
  insertMention,
  matchPeople,
  mentionAt,
  mentionedIds,
  mentionParts,
  olderCursor,
  peopleWithoutChat,
  rowTitle,
  toTimeline,
  withNewestClientPage,
  withOlderClientPage,
  type ClientChatState,
} from './team-chat.client';

const at = (minute: number) => new Date(2026, 11, 26, 10, minute).toISOString();

const message = (minute: number, from: ChatMessage['from'] = 'CLIENT'): ChatMessage => ({
  id: `m${minute}`,
  from,
  senderName: from,
  text: `message ${minute}`,
  files: [],
  about: null,
  createdAt: at(minute),
});

const note = (minute: number, text = `note ${minute}`): TeamMessage => ({
  id: `n${minute}`,
  sender: { id: 'neha', name: 'Neha' },
  text,
  files: [],
  mentions: [],
  removed: false,
  canRemove: true,
  createdAt: at(minute),
});

const page = (
  messages: number[],
  notes: number[],
  extra: Partial<ClientChatState> = {}
): ClientChatState => ({
  chatId: 'client-a',
  messages: messages.map((minute) => message(minute)),
  notes: notes.map((minute) => note(minute)),
  hasMore: false,
  ...extra,
});

const order = (state: ClientChatState) => clientChatEntries(state).map((entry) => entry.id);

describe('notes between client messages', () => {
  it('puts messages and notes in time order', () => {
    expect(order(page([1, 5], [3, 7]))).toEqual(['m1', 'n3', 'm5', 'n7']);
  });

  it('keeps older pages while new messages and notes come in', () => {
    const first = page([10, 12], [11], { hasMore: true, olderFrom: 'm10' });
    const older = withOlderClientPage(first, page([2, 4], [3], { olderFrom: null }));
    expect(order(older)).toEqual(['m2', 'n3', 'm4', 'm10', 'n11', 'm12']);
    const next = withNewestClientPage(
      older,
      page([12, 14], [11, 13], { hasMore: true, olderFrom: 'm12' })
    );
    expect(order(next)).toEqual(['m2', 'n3', 'm4', 'm10', 'n11', 'm12', 'n13', 'm14']);
    expect(next).toMatchObject({ hasMore: false, olderFrom: null });
  });

  it('starts over with messages and notes when more than a page arrived', () => {
    const newest = page([50, 51], [52], { hasMore: true, olderFrom: 'm50' });
    expect(withNewestClientPage(page([1, 2], [3]), newest)).toEqual(newest);
  });

  it('keeps loaded notes of a chat without any message', () => {
    const shown = withOlderClientPage(
      page([], [5, 6], { hasMore: true, olderFrom: 'n5' }),
      page([], [3, 4], { hasMore: true, olderFrom: 'n3' })
    );
    const next = withNewestClientPage(shown, page([], [6, 7], { hasMore: true, olderFrom: 'n6' }));
    expect(order(next)).toEqual(['n3', 'n4', 'n5', 'n6', 'n7']);
    expect(olderCursor(next)).toBe('n3');
  });

  it('takes the newer state of a note, so one that was taken back disappears', () => {
    const removed = { ...page([1], [2]), notes: asRemoved([note(2, 'secret')], 'n2') };
    const next = withNewestClientPage(page([1], [2]), removed);
    expect(next.notes).toEqual([
      expect.objectContaining({ id: 'n2', removed: true, canRemove: false, text: '' }),
    ]);
  });

  it('never mixes two clients', () => {
    const other = page([9], [8], { chatId: 'client-b' });
    expect(withNewestClientPage(page([1], [2]), other)).toEqual(other);
  });

  it('asks for older entries from the first one when the server names no other', () => {
    expect(olderCursor(page([4], [3]))).toBe('n3');
    expect(olderCursor(page([], []))).toBeUndefined();
  });

  it('starts a block for a new writer, a note and a new day', () => {
    const entries = clientChatEntries({
      messages: [message(1), message(2), message(5), message(24 * 60)],
      notes: [note(3), note(4)],
    });
    const rows = toTimeline(entries, clientEntryRun);
    expect(rows.map(({ entry, startsRun }) => [entry.id, startsRun])).toEqual([
      ['m1', true],
      ['m2', false],
      ['n3', true],
      ['n4', false],
      ['m5', true],
      ['m1440', true],
    ]);
    expect(rows.filter((row) => row.startsDay).map((row) => row.entry.id)).toEqual(['m1', 'm1440']);
  });
});

const client = (clientName: string, minute?: number, text = 'Hello'): AgencyChatListItem => ({
  clientId: clientName,
  clientName,
  tab: 'act',
  unread: 0,
  last:
    minute === undefined ? null : { from: 'CLIENT', senderName: 'A', text, createdAt: at(minute) },
});
const team = (title: string, minute: number, kind: 'DIRECT' | 'GROUP' = 'DIRECT') =>
  ({
    id: title,
    kind,
    title,
    memberCount: 2,
    unread: 0,
    mentioned: false,
    createdAt: at(0),
    last: { senderName: 'B', text: 'Lunch?', createdAt: at(minute) },
  }) satisfies TeamChatListItem;
const person = (id: string, name: string): TeamPerson => ({ id, name, role: 'MEMBER' });

describe('list of chats', () => {
  const rows = chatRows([client('Zinnia'), client('Aster', 3), client('Birch'), client('Clover')], {
    chats: [team('Design', 9, 'GROUP'), team('Ravi Rao', 1)],
    noteMentions: [{ clientId: 'Clover', count: 2 }],
  });
  const titles = (list: typeof rows) => list.map(rowTitle);

  it('sorts by last message, then a mention, then the name', () => {
    expect(titles(rows)).toEqual(['Design', 'Aster', 'Ravi Rao', 'Clover', 'Birch', 'Zinnia']);
  });

  it('puts a new group without a message where it was made', () => {
    const fresh = { ...team('Launch', 0, 'GROUP'), createdAt: at(5), last: null };
    const list = chatRows([client('Aster', 3), client('Birch'), client('Clover', 8)], {
      chats: [fresh],
      noteMentions: [],
    });
    expect(titles(list)).toEqual(['Clover', 'Launch', 'Aster', 'Birch']);
  });

  it('shows the clients while the team part is not there yet', () => {
    expect(titles(chatRows([client('Aster', 3)], undefined))).toEqual(['Aster']);
  });

  it('filters by kind and searches names and last messages', () => {
    expect(titles(filterChatRows(rows, 'team', ''))).toEqual(['Design', 'Ravi Rao']);
    expect(titles(filterChatRows(rows, 'client', ' AS '))).toEqual(['Aster']);
    expect(titles(filterChatRows(rows, 'all', 'lunch'))).toEqual(['Design', 'Ravi Rao']);
  });

  it('offers teammates without a chat, and both of two with one name', () => {
    const chats = [team('Ravi Rao', 1), team('Asha Rao', 2), team('Tara Rao', 3, 'GROUP')];
    const people = [
      person('1', 'Ravi Rao'),
      person('2', 'Tara Rao'),
      person('3', 'Asha Rao'),
      person('4', 'Asha Rao'),
    ];
    expect(peopleWithoutChat(people, chats, 'rao').map(({ id }) => id)).toEqual(['2', '3', '4']);
    expect(peopleWithoutChat(people, chats, '')).toEqual([]);
  });
});

describe('mentions', () => {
  const people = [
    { id: 'ana', name: 'Ana' },
    { id: 'ana-roy', name: 'Ana Roy' },
    { id: 'zoe', name: 'Zoë' },
  ];

  it('finds what is typed after @ at the caret', () => {
    expect(mentionAt('Hi @an', 6)).toEqual({ start: 3, query: 'an' });
    expect(mentionAt('Hi @an', 2)).toBeNull();
    expect(mentionAt('mail@test', 9)).toBeNull();
    expect(mentionAt('@Ana\nnext', 9)).toBeNull();
  });

  it('matches the first or a later name', () => {
    expect(matchPeople(people, 'ro', 5).map(({ id }) => id)).toEqual(['ana-roy']);
    expect(matchPeople(people, '', 2)).toHaveLength(2);
    expect(matchPeople(people, 'Ana Roy ', 5)).toEqual([]);
  });

  it('puts the name in and the caret behind it', () => {
    const next = insertMention('Hi @an there', 3, 6, 'Ana Roy');
    expect(next).toEqual({ text: 'Hi @Ana Roy there', caret: 12 });
  });

  it('splits the text without changing it', () => {
    const text = 'Hi @Ana Roy, @Ana @Anabel x@Ana (@Zoë) https://a.test/@Ana';
    const parts = mentionParts(text, people);
    expect(parts.map((part) => part.text).join('')).toBe(text);
    expect(parts.flatMap((part) => part.person?.id ?? [])).toEqual(['ana-roy', 'ana', 'zoe']);
    expect(mentionParts('<b>@Ana</b>', people)).toEqual([{ text: '<b>@Ana</b>' }]);
  });

  it('sends only people who are still in the text, and the picked one of two with one name', () => {
    const twins = [...people, { id: 'ana-2', name: 'Ana' }];
    expect(mentionedIds('Ask @Ana Roy', twins, ['zoe', 'ana-roy'])).toEqual(['ana-roy']);
    expect(mentionedIds('Ask @Ana', twins, ['ana-2'])).toEqual(['ana-2']);
    expect(mentionedIds('Ask @Ana', twins, [])).toEqual(['ana', 'ana-2']);
    expect(mentionedIds('Ask Ana', twins, ['ana'])).toEqual([]);
  });
});

describe('client portal', () => {
  const src = fileURLToPath(new URL('../../..', import.meta.url));

  function imports(file: string, seen = new Set<string>()): Set<string> {
    if (seen.has(file)) return seen;
    seen.add(file);
    for (const [, path] of readFileSync(file, 'utf8').matchAll(/from '([^']+)'/g)) {
      if (!/^(\.|@\/)/.test(path!)) continue;
      const base = path!.startsWith('@/')
        ? resolve(src, path!.slice(2))
        : resolve(dirname(file), path!);
      const found = [`${base}.tsx`, `${base}.ts`, `${base}/index.ts`].find((name) => {
        try {
          return readFileSync(name).length > 0;
        } catch {
          return false;
        }
      });
      if (found) imports(found, seen);
    }
    return seen;
  }

  it('does not load anything of the team chat', () => {
    const files = [
      ...imports(resolve(src, 'modules/social/components/portal/portal-chat-panel.tsx')),
    ];
    expect(files.some((file) => file.endsWith('client-chat/composer-form.tsx'))).toBe(true);
    expect(files.filter((file) => relative(src, file).includes('team-chat'))).toEqual([]);
  });
});
