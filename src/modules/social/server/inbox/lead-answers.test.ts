import { describe, expect, it } from 'vitest';
import { leadAnswers } from './lead-answers';

describe('leadAnswers', () => {
  it('shows the form’s own questions, not the contact fields', () => {
    expect(
      leadAnswers({
        answers: {
          full_name: 'Asha',
          email: 'a@example.com',
          'what_is_your_budget?': ' 50,000 ',
          city: 'Jaipur',
          empty: ' ',
        },
      })
    ).toEqual([
      { question: 'What is your budget?', answer: '50,000' },
      { question: 'City', answer: 'Jaipur' },
    ]);
  });

  it('is empty for leads without answers and stops at 20', () => {
    for (const payload of [null, 'x', {}, { answers: [] }])
      expect(leadAnswers(payload)).toEqual([]);
    const many = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`q${i}`, 'a']));
    expect(leadAnswers({ answers: many })).toHaveLength(20);
  });
});
