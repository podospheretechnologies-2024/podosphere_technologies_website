import { describe, expect, it } from 'vitest';
import type { InboxAutoRuleItem, InboxAutoSettings } from '../../types/inbox';
import { aiAnswerProblem } from './inbox-auto.guard';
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

describe('aiAnswerProblem', () => {
  const facts = 'Websites start from ₹30,000. Site: https://podospheretechnologies.com';
  it.each([
    ['Websites start from ₹30,000.', null],
    ['Websites start from 30000 rupees.', null],
    ['Websites start from ₹25,000.', 'number'],
    ['You get 20% off!', 'number'],
    ['We can call you in 2 steps.', null],
    ['The offer is [OFFER DETAILS].', 'blank'],
    ['See podospheretechnologies.com.', null],
    ['See https://example.com/pay', 'link'],
    ['  ', 'no answer'],
    ['x'.repeat(301), 'too long'],
  ])('%s', (answer, problem) => {
    const result = aiAnswerProblem(answer, facts, 300);
    if (problem) expect(result).toContain(problem);
    else expect(result).toBeNull();
  });
});
