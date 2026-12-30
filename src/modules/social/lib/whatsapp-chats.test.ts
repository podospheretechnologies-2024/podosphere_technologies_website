import { describe, expect, it } from 'vitest';
import { firstChatId, repliesFrom } from './whatsapp-chats';

describe('the chat that opens by itself', () => {
  const shown = [{ id: 'a' }, { id: 'b' }];
  it('is the first one, unless one is open', () => {
    expect(firstChatId(shown, null, null)).toBe('a');
    expect(firstChatId(shown, 'b', null)).toBe('b');
    expect(firstChatId([], null, null)).toBeNull();
  });
  it('is none right after a chat was given away: the old list still starts with it', () =>
    expect(firstChatId(shown, null, 'Asha')).toBeNull());
});

it('says which number a reply goes out from', () => {
  expect(repliesFrom(false, '+91 98000 00001')).toContain('+91 98000 00001');
  expect(repliesFrom(false, null)).toContain('the number this person wrote to');
  expect(repliesFrom(true, null)).toContain('PodoCRM');
});
