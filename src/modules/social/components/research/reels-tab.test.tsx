import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SWRConfig } from 'swr';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const address = vi.hoisted(() => ({ query: '' }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(address.query),
}));

import { reelsUrl, reelUrl } from '../../lib/research-reels.client';
import type { TeamJobInfo, TeamJobState } from '../../types/ai-team';
import type { ReelOverview, ReelStudyDetail } from '../../types/research';
import { ReelsTab } from './reels-tab';

const jobOf = (state: TeamJobState, note: string | null = null): TeamJobInfo => ({
  id: 'j1',
  state,
  note,
  wish: null,
  outdated: false,
  updatedAt: '2026-12-29T10:00:00.000Z',
});
const study: ReelStudyDetail = {
  id: 's1',
  origin: 'COMPETITOR',
  title: 'Three ways to brew',
  handle: '@rival.tea',
  link: 'https://www.instagram.com/reel/KNOWN123/',
  numbers: { views: 12_400, likes: null, comments: 3 },
  seconds: 24,
  videoUntil: '2027-01-12T10:00:00.000Z',
  createdAt: '2026-12-29T10:00:00.000Z',
  job: null,
  caption: null,
  usd: 0.024,
  breakdown: null,
  version: null,
};
const overview: ReelOverview = {
  studies: [study],
  choices: [],
  canWatch: true,
  watchKeyIsClients: true,
  usd30: 0.03,
  aiReady: true,
  clientKey: false,
  versionUsd: 0.012,
};
const breakdown: NonNullable<ReelStudyDetail['breakdown']> = {
  summary: 'A person brews tea.',
  language: 'Hindi',
  hook: { until: 2, what: 'a question', why: 'Probably familiar.' },
  shots: [
    {
      from: 0,
      to: 4.5,
      seen: 'A cup',
      camera: 'close-up',
      screenText: '<b>Tip</b>',
      spoken: '',
      sound: '',
      purpose: '',
    },
    {
      from: 4.5,
      to: 24,
      seen: 'A pot',
      camera: '',
      screenText: '',
      spoken: '',
      sound: '',
      purpose: '',
    },
  ],
  audio: { voice: '', music: 'calm', effects: '' },
  callToAction: '',
  whyItWorks: [],
  pace: { cuts: 1, averageSeconds: 12 },
  seconds: 24,
};

function render(
  over: Partial<ReelStudyDetail> = {},
  { canDraft = true, overview: part = {} as Partial<ReelOverview> } = {}
): string {
  const page: ReactElement = (
    <SWRConfig
      value={{
        fallback: {
          [reelsUrl('c1')]: { ...overview, ...part },
          [reelUrl('c1', 's1')]: { ...study, ...over },
        },
      }}
    >
      <ReelsTab clientId="c1" canDraft={canDraft} onOpen={() => undefined} />
    </SWRConfig>
  );
  return renderToStaticMarkup(page);
}

describe('the list', () => {
  beforeEach(() => {
    address.query = 'tab=reels';
  });

  it('offers the file first, then the link', () => {
    const page = render();
    expect(page.indexOf('Choose a video file')).toBeGreaterThan(0);
    expect(page.indexOf('Choose a video file')).toBeLessThan(page.indexOf('paste its Instagram'));
    expect(page).toContain('Not taken apart yet');
  });

  it('lets people who only look add nothing', () => {
    expect(render({}, { canDraft: false })).not.toContain('Add a reel');
  });
});

describe('a reel in the address that is not one of this client', () => {
  it('shows the list', () => {
    address.query = 'tab=reels&reel=other';
    const page = render();
    expect(page).toContain('Your reels (1)');
    expect(page).not.toContain('All reels');
  });
});

describe('one reel', () => {
  beforeEach(() => {
    address.query = 'tab=reels&reel=s1';
  });

  it('says the cost and who pays before the press', () => {
    const page = render();
    expect(page).toContain('Take it apart');
    expect(page).toContain('About $0.02, on the client’s own AI key.');
    expect(page).toContain('/api/social/research/reels/s1/video?client=c1');
  });

  it('sends people without a Gemini key to the page where it is added', () => {
    const page = render({}, { overview: { canWatch: false } });
    expect(page).toContain('/dashboard/social/ai"');
    expect(page).not.toContain('Take it apart<');
  });

  it('says why it failed, and lets people try again', () => {
    const page = render({ job: jobOf('FAILED', 'Google could not read this video.') });
    expect(page).toContain('Google could not read this video.');
    expect(page).toContain('Try again');
  });

  it('keeps the words when the video is gone, with nothing to press that needs it', () => {
    const page = render({ breakdown, job: jobOf('READY'), videoUntil: null });
    expect(page).toContain('The video was deleted.');
    expect(page).not.toContain('<video');
    expect(page).not.toContain('Go to shot');
    expect(page).toContain('Shot 2, 0:04.5 to 0:24');
    expect(page).toContain('&lt;b&gt;Tip&lt;/b&gt;');
    expect(page).toContain('A guess of the AI');
  });

  it('lets a shot be pressed while the video is there', () => {
    const page = render({ breakdown, job: jobOf('READY') });
    expect(page).toContain('Go to shot 2, at 0:04.5');
    expect(page).toContain('Make our own version');
    expect(page).toContain('About $0.01, on the AI key of your workspace.');
  });

  it('tells where our version waits when there is no AI key', () => {
    const page = render(
      { breakdown, job: jobOf('READY'), version: { job: jobOf('NEEDS_ANSWER'), result: null } },
      { overview: { aiReady: false } }
    );
    expect(page).toContain('/dashboard/social/ai-team');
    expect(page).toContain('Take it out of the work file');
    expect(page).not.toContain('Make our own version');
  });
});
