import { describe, expect, it } from 'vitest';
import type { ResearchReport } from '../types/research';
import { pressCost, readTopics, reportText, sourceLink } from './research-report';

describe('research report on screen', () => {
  it('says the cost, or that the work file is used', () => {
    expect(pressCost(0.244, { aiReady: true, clientKey: false })).toBe(
      'One press costs about $0.24, on the AI key of your workspace.'
    );
    expect(pressCost(0, { aiReady: false, clientKey: false })).toContain('work file');
  });

  it('reads one topic per line', () => {
    expect(readTopics(' silk  sarees \n\nweddings\nweddings')).toEqual({
      topics: ['silk sarees', 'weddings'],
      problem: null,
    });
    expect(readTopics('a\nb\nc\nd\ne\nf').problem).toContain('At most 5');
    expect(readTopics('x'.repeat(61)).problem).toContain('shorter');
  });

  it('links only to web pages', () => {
    expect(sourceLink({ label: 'Post', url: 'https://a.example/p' }).href).toBe(
      'https://a.example/p'
    );
    expect(sourceLink({ label: 'Post', url: 'javascript:alert(1)' }).href).toBeNull();
    expect(sourceLink({ label: 'Note', url: null }).href).toBeNull();
  });

  it('copies the report with guesses marked and the news source named', () => {
    const report: ResearchReport = {
      summary: 'All fine.',
      numbers: { days: 90, accounts: [] },
      findings: [
        {
          area: 'gap',
          what: 'No prices are shown.',
          soWhat: '',
          isSeen: false,
          sources: [{ label: 'Our website', url: 'https://silkhouse.example/' }],
        },
      ],
      ideas: [],
      mix: [{ format: 'reel', percent: 100, why: '' }],
      read: [],
      leftOut: 0,
    };
    const text = reportText(report, 'Silkhouse', '29 Dec 2026');
    expect(text).toContain('What is missing\n- Guess: No prices are shown.');
    expect(text).toContain('Our website (https://silkhouse.example/)');
    expect(text).toContain('GDELT Project');
    expect(text).not.toContain('Ideas\n');
  });
});
