import { describe, expect, it } from 'vitest';
import { leadAnswers, leadConsents, leadFormName, leadOrigin } from './lead-answers';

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

describe('where a lead came from', () => {
  it('shows consents as answers', () => {
    expect(
      leadConsents({ consents: [{ key: 'marketing_ok', agreed: true }, { key: 'news' }, null] })
    ).toEqual([
      { question: 'Marketing ok', answer: 'Yes' },
      { question: 'News', answer: 'No' },
    ]);
    expect(leadConsents(null)).toEqual([]);
  });

  it('reads old leads, that have the form id in the payload only', () => {
    const payload = { form_id: 77, is_organic: true, platform: 'ig', form_name: ' Diwali ' };
    expect(leadOrigin({ payload, formId: null, catchUpAt: new Date() })).toEqual({
      formId: '77',
      organic: true,
      fromInstagram: true,
      recovered: true,
    });
    expect(leadFormName(payload)).toBe('Diwali');
    expect(leadOrigin({ payload: null })).toEqual({
      formId: null,
      organic: null,
      fromInstagram: false,
      recovered: false,
    });
  });
});
