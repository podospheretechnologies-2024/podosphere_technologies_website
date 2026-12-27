import { describe, expect, it } from 'vitest';
import { readGoal } from './goal-input';

const leads = (raw: string) => readGoal('Leads', raw, { max: 1_000_000, whole: true });
const budget = (raw: string) => readGoal('Ad budget', raw, { max: 100_000_000, whole: false });

describe('goal fields', () => {
  it('reads numbers the way people write them', () => {
    expect(leads(' 500 ')).toEqual({ value: 500 });
    expect(leads('1,000')).toEqual({ value: 1000 });
    expect(budget('₹25,000.50')).toEqual({ value: 25000.5 });
  });

  it('takes only an empty field as "no goal"', () => {
    expect(leads('')).toEqual({ value: null });
    expect(leads('  ')).toEqual({ value: null });
    for (const typed of ['abc', '-5', '12.5', '1e9', '10 leads']) {
      expect(leads(typed)).toEqual({
        error: 'Leads: enter a whole number of 0 or more, or leave it empty.',
      });
    }
  });

  it('names the highest number', () => {
    expect(leads('1000001')).toEqual({ error: 'Leads: at most 10,00,000.' });
  });
});
