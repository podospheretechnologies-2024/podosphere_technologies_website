import { describe, expect, it } from 'vitest';
import { leadsUrl, markAfter, mergeLeads, NO_LEAD_FILTERS } from './leads.client';

const lead = (id: string, day: number, stage = 'new') => ({
  id,
  stage,
  createdAt: `2027-01-0${day}T00:00:00.000Z`,
});

describe('leads board', () => {
  it('asks with every filter together, and after the last lead that is shown', () => {
    expect(leadsUrl(NO_LEAD_FILTERS)).toBe('/api/social/leads');
    expect(
      leadsUrl(
        { id: '', stage: 'won', source: 'facebook', formId: 'f1', search: 'a b' },
        lead('x', 1)
      )
    ).toBe(
      '/api/social/leads?stage=won&source=facebook&formId=f1&search=a+b&before=2027-01-01T00%3A00%3A00.000Z&beforeId=x'
    );
  });

  it('stops at the end of the list', () => {
    const page = {
      leads: [lead('b', 2), lead('a', 1)],
      more: true,
      counts: {},
      sources: [],
      team: [],
    };
    expect(markAfter(page)).toEqual({ id: 'a', createdAt: '2027-01-01T00:00:00.000Z' });
    expect(markAfter({ ...page, more: false })).toBeNull();
  });

  it('adds a page without showing a lead twice, newest first', () => {
    const merged = mergeLeads(
      [lead('c', 3), lead('a', 1)],
      [lead('b', 2), lead('a', 1, 'won'), lead('a2', 1)]
    );
    expect(merged.map(({ id, stage }) => `${id} ${stage}`)).toEqual([
      'c new',
      'b new',
      'a2 new',
      'a won',
    ]);
  });
});
