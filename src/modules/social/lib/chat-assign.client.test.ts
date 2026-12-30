import { describe, expect, it } from 'vitest';
import { memberNote, movedRule, ruleSummary } from './chat-assign.client';

describe('movedRule', () => {
  const ids = ['a', 'b', 'c'];
  it('swaps with the neighbour', () => {
    expect(movedRule(ids, 'b', -1)).toEqual(['b', 'a', 'c']);
    expect(movedRule(ids, 'b', 1)).toEqual(['a', 'c', 'b']);
  });
  it('stays at the ends', () => {
    expect(movedRule(ids, 'a', -1)).toEqual(ids);
    expect(movedRule(ids, 'c', 1)).toEqual(ids);
  });
});

it('says what a rule takes', () => {
  const rule = { name: 'x', active: true, memberIds: [] };
  expect(ruleSummary({ ...rule, channels: [], countries: [], productWords: [] })).toBe(
    'Every new chat and lead'
  );
  expect(
    ruleSummary({
      ...rule,
      channels: ['whatsapp_ad'],
      countries: ['IN', 'NP'],
      productWords: ['sofa', 'bed'],
    })
  ).toBe('WhatsApp ad · India, Nepal · “sofa” or “bed”');
});

it('says when someone gets only one kind', () => {
  const member = { id: 'a', name: 'A' };
  expect(memberNote({ ...member, chats: true, leads: true })).toBeNull();
  expect(memberNote({ ...member, chats: true, leads: false })).toBe('chats only');
  expect(memberNote({ ...member, chats: false, leads: true })).toBe('leads only');
});
