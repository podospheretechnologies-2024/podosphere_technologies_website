import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import type { ResearchReport } from '../../types/research';
import type { PlanTheme } from '../ai/campaign-theme.prompt';
import { addDays, planWindows, weekdayOf } from './calendar.days';
import { calendarMaterial, cleanCalendar, holdGaps, type CalendarAnswer } from './calendar.prompt';

describe('planWindows', () => {
  const base = { from: '2027-01-04', weeks: 2, perWeek: 3, taken: new Set<string>() };

  it('leaves out days with a post and days that are over', () => {
    const [first, second] = planWindows({
      ...base,
      taken: new Set(['2027-01-06', '2027-01-07', '2027-01-08', '2027-01-09']),
      earliest: '2027-01-05',
    });
    expect(first).toMatchObject({
      from: '2027-01-04',
      to: '2027-01-10',
      free: ['2027-01-05', '2027-01-10'],
      posts: 2,
    });
    expect(second.posts).toBe(3);
  });

  it('never asks for more than 20, and shares that out', () => {
    const windows = planWindows({ ...base, weeks: 4, perWeek: 6, earliest: '2027-01-01' });
    expect(windows.map((window) => window.posts)).toEqual([5, 5, 5, 5]);
  });

  it('counts days over the end of a month', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(weekdayOf('2027-01-04')).toBe(1);
  });
});

describe('holdGaps', () => {
  it('puts a post with a gap on hold, once', () => {
    const held = holdGaps('New set at [PRICE]. Ask for [Shop Hours].');
    expect(held).toBe(
      '[HOLD: fill in price, shop hours] New set at [PRICE]. Ask for [Shop Hours].'
    );
    expect(holdGaps(held)).toBe(held);
    expect(holdGaps('All is said.')).toBe('All is said.');
    expect(holdGaps('Text [HOLD: price] here')).toMatch(/^\[HOLD: see the note/);
  });
});

const report: ResearchReport = {
  summary: 'Care tips work.',
  numbers: { days: 90, accounts: [] },
  findings: [
    { area: 'ours', what: 'Care tips reach 1500 people.', soWhat: '', isSeen: true, sources: [] },
  ],
  ideas: [],
  mix: [{ format: 'carousel', percent: 60, why: '' }],
  read: [],
  leftOut: 0,
};
const theme = {
  id: 't1',
  month: '2027-01',
  goal: 'AWARENESS',
  focus: 'Bridal silk at ₹9,000',
  launchDate: null,
  title: 'Silk for the big day',
  message: 'Silk that lasts',
  hook: '',
  cta: '',
  angle: 'How it is woven',
  tagId: null,
} as unknown as PlanTheme;
const windows = planWindows({
  from: '2027-01-04',
  weeks: 1,
  perWeek: 3,
  taken: new Set(['2027-01-06']),
  earliest: '2027-01-01',
});
const material = calendarMaterial({
  clientName: 'Silkhouse',
  windows,
  report,
  ideas: ['Store silk: a carousel on folding (carousel)'],
  own: [],
  reels: [],
  occasions: [{ name: 'Lohri', date: '2027-01-13' }],
  themes: [
    { theme, from: '2027-01-04', to: '2027-01-10' },
    { theme: { ...theme, angle: 'Who wears it' }, from: '2027-01-11', to: '2027-01-17' },
  ],
  usedTopics: ['Washing cotton sarees gently at home without colour loss'],
  otherNames: ['Rival Sarees'],
  hasBrandKit: true,
  wish: null,
});

describe('calendarMaterial', () => {
  it('names the open days and every source, a theme once with all its weeks', () => {
    expect(material.sources.map((source) => source.key)).toEqual(['B1', 'K1', 'F1', 'D1', 'E1']);
    expect(material.input).toContain('Week 1: 3 posts. Open days: 2027-01-04 (Mon), 2027-01-05');
    expect(material.input).not.toContain('2027-01-06 (Wed)');
    expect(material.input).toContain('How it is woven');
    expect(material.input).toContain('Who wears it');
  });
});

type Raw = CalendarAnswer['posts'][number];
const raw = (over: Partial<Raw> = {}): Raw => ({
  day: '2027-01-04',
  format: 'carousel',
  title: 'Fold silk right',
  hook: 'Your silk hates the hanger.',
  caption: 'Fold your silk saree along new lines each month so the threads rest. Save this.',
  hashtags: ['#silkcare', 'saree tips', '#50%off'],
  brief: 'Four slides, one fold each.',
  why: 'Care tips reach 1500 people.',
  sources: ['F1', 'D1'],
  ...over,
});
const clean = (posts: Raw[]) =>
  cleanCalendar(
    { posts },
    {
      material,
      windows,
      usedTopics: ['Washing cotton sarees gently at home without colour loss'],
      checks: { known: material.factsText, avoid: 'cheap' },
    }
  );

describe('cleanCalendar', () => {
  it('keeps a good post, with its sources in words', () => {
    const { posts, leftOut } = clean([raw()]);
    expect(leftOut).toBe(0);
    expect(posts[0]).toMatchObject({
      day: '2027-01-04',
      hashtags: ['#silkcare', '#sareetips'],
      why: 'Care tips reach 1500 people.',
      draftGroup: null,
      sources: [
        { label: 'Report: Care tips reach 1500 people.', url: null },
        { label: 'Picked idea: Store silk: a carousel on folding (carousel)', url: null },
      ],
    });
  });

  it('keeps no reason with a link of somebody else', () => {
    expect(clean([raw({ why: 'As seen on prize-page.example.' })]).posts[0].why).toBe('');
  });

  it('keeps a gap and puts that post on hold; a price of the theme is fine', () => {
    const { posts } = clean([
      raw({ caption: 'The bridal set is at ₹9,000. Visit us at [SHOP ADDRESS] this week.' }),
    ]);
    expect(posts[0].caption).toMatch(/^\[HOLD: fill in shop address\] The bridal set/);
  });

  it('drops what is invented, taken, repeated or names a competitor', () => {
    const other = (day: string, caption: string, over: Partial<Raw> = {}) =>
      raw({ day, caption, ...over });
    const { posts, leftOut } = clean([
      raw(),
      other('2027-01-04', 'A second post about looms and weavers on one day.'),
      other('2027-01-06', 'A day that has a post already gets nothing from us.'),
      other('2027-01-20', 'A day outside the weeks that were asked for here.'),
      other('2027-01-05', 'Get 40% off on every bridal set until Sunday evening.'),
      other('2027-01-05', 'Call us on 98000 11111 for your bridal fitting today.'),
      other('2027-01-05', 'Nicer than what Rival Sarees shows in its window.'),
      other('2027-01-05', 'Cheap bridal silk for the whole family this month.'),
      other(
        '2027-01-05',
        'Washing cotton sarees gently at home without colour loss, step by step.'
      ),
      other('2027-01-05', 'Meet the weaver behind the border of your wedding saree.', {
        sources: ['X1'],
      }),
    ]);
    expect(posts).toHaveLength(1);
    // Twice as many as asked for are looked at, never more.
    expect(leftOut).toBe(9);
  });

  it('never keeps more than asked for in a week, in the order of the days', () => {
    const topics = [
      'Weavers start before sunrise with warm tea beside wooden looms.',
      'Border patterns carry names from temples along river towns.',
      'Bridal fitting appointments begin with choosing blouse fabric.',
      'Storage boxes should breathe, therefore avoid plastic covers entirely.',
    ];
    const days = ['2027-01-10', '2027-01-05', '2027-01-07', '2027-01-08'];
    const { posts } = clean(topics.map((caption, index) => raw({ caption, day: days[index] })));
    expect(posts.map((post) => post.day)).toEqual(['2027-01-05', '2027-01-07', '2027-01-10']);
  });
});
