import { describe, expect, it } from 'vitest';
import type { InboxAutoRuleItem, InboxAutoSettings } from '../../types/inbox';
import { decideAutoReply, hasKeyword, type InboxAutoEvent } from './inbox-auto.match';

const settings: InboxAutoSettings = {
  enabled: true,
  enabledAt: null,
  hoursStart: '10:00',
  hoursEnd: '19:00',
  hoursTimezone: 'Asia/Kolkata',
  hoursDays: [1, 2, 3, 4, 5, 6],
  handoverKeywords: ['team'],
  handoverMessage: 'Someone will reply here.',
  signature: '',
  assigneeId: null,
};
const rule = (over: Partial<InboxAutoRuleItem>): InboxAutoRuleItem => ({
  id: 'price',
  name: 'Price',
  active: true,
  source: 'both',
  platform: null,
  postExternalId: null,
  trigger: 'keyword',
  keywords: ['price'],
  when: 'always',
  replyWith: 'text',
  commentText: 'Sent you a message',
  dmText: 'Our prices…',
  aiNotes: null,
  handOver: false,
  priority: 100,
  ...over,
});
const event = (over: Partial<InboxAutoEvent> = {}): InboxAutoEvent => ({
  kind: 'dm',
  platform: 'instagram',
  text: 'price?',
  firstMessage: true,
  postExternalId: null,
  ...over,
});
// Monday 28 Dec 2026, 12:00 and 21:00 in India.
const noon = new Date('2026-12-28T06:30:00Z');
const night = new Date('2026-12-28T15:30:00Z');

const pick = (rules: InboxAutoRuleItem[], over: Partial<InboxAutoEvent> = {}, now = noon) => {
  const decision = decideAutoReply(settings, rules, event(over), now);
  return decision.type === 'rule' ? decision.rule.id : decision.type;
};

describe('hasKeyword', () => {
  it.each([
    ['What is the PRICE?', 'price', true],
    ['priceless work', 'price', false],
    ['call  me please', 'call me', true],
    ['separate', 'rate', false],
    ['इसकी कीमत क्या है', 'कीमत', true],
    ['कीमती', 'कीमत', false],
    ['c++ course?', 'c++', true],
    ['anything', '  ', false],
    // Accents, in both directions and in both ways to store them.
    ['PREÇO por favor', 'preco', true],
    ['quanto e o preco?', 'preço', true],
    ['pre\u0063\u0327o', 'preço', true],
    // Hindi vowel signs and nukta are letters, not accents.
    ['कीमत', 'कमत', false],
    ['दिन', 'दीन', false],
    ['सड़क कहाँ है', 'सडक', false],
    // Signs and emoji around the word, in the rule or in the comment.
    ['demo', '#demo', true],
    ['#Demo🔥', '“demo”!', true],
    ['🔥DEMO🔥🔥', 'demo 🔥', true],
    ['demos', '#demo', false],
    ['love it 🔥', '🔥', true],
    ['love it ❤', '❤️', true],
    ['send 1️⃣ please', '1', true],
    ['call-me', 'call me', true],
    ['recall me', 'call me', false],
    ['I don’t know', "don't know", true],
    // The sign is part of the word.
    ['vitamin c', 'c++', false],
    ['vitamin c', 'c#', false],
    ['net banking', '.net', false],
    ['a flat 50 please', '50%', false],
    // The letter O and the digit 0.
    ['O8', '08', true],
    ['i want o8!', '#08', true],
    ['08', 'O8', true],
    ['1O8', '08', false],
    ['l0ve', 'love', false],
    ['o preço', '0', false],
  ])('%s / %s', (text, keyword, expected) => {
    expect(hasKeyword(text, [keyword])).toBe(expected);
  });
});

describe('decideAutoReply', () => {
  const greeting = rule({ id: 'greeting', trigger: 'first_message', source: 'dm', priority: 1 });
  const any = rule({ id: 'any', trigger: 'any', priority: 0 });

  it('prefers a keyword, then the greeting, then the catch-all', () => {
    const rules = [any, greeting, rule({})];
    expect(pick(rules)).toBe('price');
    expect(pick(rules, { text: 'hello' })).toBe('greeting');
    expect(pick(rules, { text: 'hello', firstMessage: false })).toBe('any');
  });

  it('uses the lower priority number between two keyword rules', () => {
    expect(pick([rule({ id: 'b', priority: 20 }), rule({ id: 'a', priority: 10 })])).toBe('a');
  });

  it('respects the source, the platform and the on/off switch', () => {
    expect(pick([rule({ source: 'comment' })])).toBe('none');
    expect(pick([rule({ platform: 'facebook' })])).toBe('none');
    expect(pick([rule({ active: false })])).toBe('none');
  });

  it('answers for one post only under that post, before any other rule', () => {
    const demo = rule({
      id: 'demo',
      source: 'comment',
      trigger: 'any',
      postExternalId: 'post-7',
      priority: 500,
    });
    const rules = [rule({}), any, demo];
    const comment = { kind: 'comment' as const, text: 'price please' };
    expect(pick(rules, { ...comment, postExternalId: 'post-7' })).toBe('demo');
    expect(pick(rules, { ...comment, postExternalId: 'post-8' })).toBe('price');
    // Meta did not say, or the comment was stored before posts were.
    expect(pick(rules, comment)).toBe('price');
    expect(pick([demo], comment)).toBe('none');
    expect(pick([{ ...demo, source: 'both' }], { text: 'price' })).toBe('none');
  });

  it('respects working hours', () => {
    const away = rule({ id: 'away', trigger: 'any', when: 'closed_hours' });
    const open = rule({ id: 'open', trigger: 'any', when: 'open_hours' });
    expect(pick([away, open], { text: 'hello' }, noon)).toBe('open');
    expect(pick([away, open], { text: 'hello' }, night)).toBe('away');
    expect(pick([away, open], { text: 'hello' }, new Date('2026-12-27T06:30:00Z'))).toBe('away');
  });

  it('hands over when the person asks for the team, in messages only', () => {
    expect(pick([rule({})], { text: 'price, and connect me to your team' })).toBe('handover');
    expect(pick([rule({})], { kind: 'comment', text: 'price? great team' })).toBe('price');
  });

  it('does not answer an emoji under a post with the catch-all', () => {
    expect(pick([any], { kind: 'comment', text: '🔥🔥' })).toBe('none');
    expect(pick([any], { kind: 'comment', text: 'Do you ship to Pune?' })).toBe('any');
  });
});
