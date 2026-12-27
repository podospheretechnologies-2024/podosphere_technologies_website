import { describe, expect, it } from 'vitest';
import { aiAnswerProblem } from './inbox-auto.guard';

const facts =
  'Websites start from ₹30,000. Onboarding is ₹20,000. See podospheretechnologies.com/contact';
const problem = (answer: string) => aiAnswerProblem(answer, facts, 900);

describe('aiAnswerProblem', () => {
  it.each([
    'Websites start from ₹30,000.',
    'Website 30000 se shuru hai. Onboarding ₹20,000.00 hai.',
    'वेबसाइट ₹३०,००० से शुरू है।',
    'See podospheretechnologies.com/contact.',
    'Yes, we do that. What do you sell?',
  ])('lets "%s" through', (answer) => expect(problem(answer)).toBeNull());

  it.each([
    'We deliver in 2 days.',
    '12 months warranty',
    '99/- only',
    '50 percent off',
    'सिर्फ ₹५००',
    'See bit.ly/abc',
    'See brand.shop/sale',
    'Message wa.me/abc',
    'Pay at https://example.com/pay',
    'The price is [PRICE].',
    '',
    'x'.repeat(901),
  ])('holds "%s" back', (answer) => expect(problem(answer)).not.toBeNull());
});
