import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SWRConfig } from 'swr';
import { describe, expect, it, vi } from 'vitest';
import { calendarUrl, reportUrl, researchCostUrl } from '../../lib/research-report';
import type {
  AccountNumbers,
  CalendarOverview,
  PlanPost,
  ReportOverview,
  ResearchCost,
  ResearchReport,
} from '../../types/research';
import { CalendarTab } from './calendar-tab';
import { ReportTab } from './report-tab';

vi.mock('../../hooks/use-channels', () => ({
  useChannels: () => ({ data: { channels: [] } }),
}));

const cost: ResearchCost = {
  aiReady: true,
  clientKey: true,
  monthUsd: 0.4,
  reportUsd: 0.12,
  calendarUsd: 0.1,
  versionUsd: 0.05,
};
const numbers: AccountNumbers = {
  followers: 124000,
  posts: 30,
  postsPerWeek: 2.3,
  mix: { reel: 0.5, carousel: 0.3, picture: 0.2 },
  usual: 56,
  usualRate: null,
  bestKind: 'reel',
  bestDay: null,
};
const report: ResearchReport = {
  summary: 'Care tips do well. Others show drapes. Make more carousels.',
  numbers: {
    days: 90,
    accounts: [
      { handle: '@silkhouse', isOurs: true, numbers },
      { handle: '@rivalsareesofficialstorejaipur', isOurs: false, numbers },
    ],
  },
  findings: [
    {
      area: 'ours',
      what: 'The carousel about storing silk did best of all posts.',
      soWhat: 'Make more care tips.',
      isSeen: true,
      sources: [{ label: 'Our post: Five ways to store silk', url: 'https://insta.example/p/1' }],
    },
    {
      area: 'gap',
      what: 'Nobody says what a saree costs.',
      soWhat: 'Show a price range.',
      isSeen: false,
      sources: [{ label: 'Price list', url: null }],
    },
  ],
  ideas: [
    {
      id: 'i1',
      title: 'Store silk the right way',
      seen: 'Care tips do well on our page.',
      ourVersion: 'A carousel that shows how to fold and store a silk saree.',
      use: 'post',
      format: 'carousel',
      sources: ['https://insta.example/p/1', 'Price list'],
      kept: true,
    },
  ],
  mix: [
    { format: 'carousel', percent: 60, why: 'It did best on our page.' },
    { format: 'reel', percent: 40, why: '' },
  ],
  read: [{ label: 'News about "silk": 0 titles', note: 'No news of the last month was found.' }],
  leftOut: 2,
};
const reportOverview = (over: Partial<ReportOverview> = {}): ReportOverview => ({
  client: 'Silkhouse',
  willRead: [
    { label: 'Texts in client data', count: 3 },
    { label: 'Reels taken apart', count: 0 },
    { label: 'Trends of the Trends page', count: null },
  ],
  job: null,
  result: report,
  readAt: '2026-12-29T06:00:00.000Z',
  topics: ['silk sarees', 'bridal lehengas'],
  ...over,
});
const planPost = (over: Partial<PlanPost>): PlanPost => ({
  id: 'p1',
  day: '2027-01-04',
  format: 'reel',
  title: 'How a silk border is woven by hand on an old loom',
  hook: 'Look at this border.',
  caption: '[HOLD: fill in price] One border takes days. The set is at [PRICE].',
  hashtags: ['#silk', '#handloom'],
  brief: 'Film the hands of the weaver.',
  why: 'Reels work best.',
  sources: [{ label: 'Report: Reels work best', url: null }],
  draftGroup: null,
  ...over,
});
const calendarOverview = (over: Partial<CalendarOverview> = {}): CalendarOverview => ({
  willRead: [
    { label: 'Report', count: 1 },
    { label: 'Ideas you ticked', count: 2 },
  ],
  startDay: '2027-01-02',
  themes: ['Silk for the big day'],
  busyDays: ['2027-01-04'],
  job: null,
  result: {
    posts: [
      planPost({}),
      planPost({ id: 'p2', day: '2027-01-06', caption: 'Done.', draftGroup: 'g1', title: 'Two' }),
      planPost({ id: 'p3', day: '2027-01-01', caption: 'Late.', title: 'Three' }),
    ],
    leftOut: 1,
  },
  madeAt: '2026-12-29T06:00:00.000Z',
  ...over,
});

const render = (tab: ReactElement, fallback: Record<string, unknown>) =>
  renderToStaticMarkup(
    <SWRConfig value={{ fallback: { [researchCostUrl('c1')]: cost, ...fallback } }}>
      {tab}
    </SWRConfig>
  );
const props = { clientId: 'c1', canDraft: true, onOpen: () => undefined };
const showReport = (over: Partial<ReportOverview> = {}, more = {}, canDraft = true) =>
  render(<ReportTab {...props} canDraft={canDraft} />, {
    [reportUrl('c1')]: reportOverview(over),
    ...more,
  });
const showCalendar = (over: Partial<CalendarOverview> = {}, canDraft = true) =>
  render(<CalendarTab {...props} canDraft={canDraft} />, {
    [calendarUrl('c1')]: calendarOverview(over),
  });

describe('ReportTab', () => {
  it('shows cost, news source, guesses and what was read', () => {
    const html = showReport();
    expect(html).toContain('One press costs about $0.12');
    expect(html).toContain('https://www.gdeltproject.org');
    expect(html.match(/>Guess</g)).toHaveLength(1);
    expect(html).toContain('1,24,000');
    expect(html).toContain('No news of the last month was found.');
    expect(html).toContain('silk sarees\nbridal lehengas');
  });

  it('keeps the last report on screen while a new one runs, and says when one failed', () => {
    const job = { id: 'j', note: 'Busy.', wish: null, outdated: false, updatedAt: '' };
    const running = showReport({ job: { ...job, state: 'RUNNING' } });
    expect(running).toContain('You can leave this page');
    expect(running).toContain('Care tips do well.');
    expect(showReport({ job: { ...job, state: 'FAILED' } })).toContain('did not work. Busy.');
    expect(showReport({ job: { ...job, state: 'NEEDS_ANSWER' } })).toContain(
      'href="/dashboard/social/ai-team"'
    );
  });

  it('says that the work file is used without a key', () => {
    const html = showReport({}, { [researchCostUrl('c1')]: { ...cost, aiReady: false } });
    expect(html).toContain('goes into the work file. No cost.');
  });

  it('gives a person who may only look no buttons that change something', () => {
    const html = showReport({}, {}, false);
    expect(html).not.toContain('Make a new report');
    expect(html).toMatch(/type="checkbox"[^>]*disabled/);
  });
});

describe('CalendarTab', () => {
  it('shows the state of each post, and says how it differs from the planner', () => {
    const html = showCalendar();
    expect(html).toContain('One press costs about $0.10');
    expect(html).toContain('Both write into the same calendar');
    expect(html).toContain('Silk for the big day');
    expect(html).toContain('A fact is missing');
    expect(html).toContain('Day has a post already');
    expect(html).toContain('Draft in the calendar');
    expect(html).toContain('This day is over');
    expect(html.match(/type="checkbox"/g)).toHaveLength(2);
    expect(html).toContain('Tick a post first.');
  });

  it('has no submit button for the press that costs, so that Enter in a field is free', () => {
    for (const [html, label] of [
      [showCalendar(), 'Make a new plan'],
      [showReport(), 'Make a new report'],
    ]) {
      expect(html).toMatch(new RegExp(`<button type="button"[^>]*>(?:(?!<button).)*${label}`));
      expect(html).not.toContain('type="submit"');
    }
  });

  it('gives a person who may only look the plan without buttons', () => {
    const html = showCalendar({}, false);
    expect(html).not.toContain('Make a new plan');
    expect(html).not.toContain('type="checkbox"');
    expect(html).toContain('One border takes days.');
  });
});
