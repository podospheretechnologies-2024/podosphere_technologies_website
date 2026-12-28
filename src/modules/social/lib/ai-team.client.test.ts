import { describe, expect, it } from 'vitest';
import { MADE_LIMITS, SLIDE_LIMITS } from '../config/ai-team';
import type {
  AiTeamOverview,
  MadePost,
  ReviewFinding,
  TeamJobInfo,
  TeamPostItem,
} from '../types/ai-team';
import {
  addSlide,
  aiTeamUrl,
  canMake,
  canReview,
  changesOf,
  costLine,
  draftOf,
  draftProblem,
  EMPTY_SLIDE,
  findingsFor,
  findingsLabel,
  isMissing,
  isSlideChanged,
  isTeamBusy,
  matchesFilter,
  moveSlide,
  pageLink,
  parseHashtags,
  postDateLabel,
  removeSlide,
  reviewLabel,
  slideImageUrl,
  stepOf,
  usd,
  wishFromFindings,
} from './ai-team.client';

const job = (over: Partial<TeamJobInfo> = {}): TeamJobInfo => ({
  id: 'job',
  state: 'READY',
  note: null,
  wish: null,
  outdated: false,
  updatedAt: '2027-01-01T00:00:00.000Z',
  ...over,
});

const post = (over: Partial<TeamPostItem> = {}): TeamPostItem => ({
  group: 'g1',
  title: 'Seven checks',
  publishDate: '2027-01-04T13:00:00.000Z',
  channels: ['Instagram'],
  step: 'TO_MAKE',
  format: 'carousel',
  hasMedia: false,
  locked: null,
  made: null,
  review: null,
  ...over,
});

const finding = (over: Partial<ReviewFinding> = {}): ReviewFinding => ({
  slide: 0,
  weight: 'must',
  problem: 'The price is wrong',
  fix: 'Write 499',
  by: 'ai',
  ...over,
});

const slide = (title: string) => ({ ...EMPTY_SLIDE, title });

const made = (over: Partial<MadePost> = {}): MadePost => ({
  format: 'carousel',
  look: 'brand',
  slides: [slide('One'), slide('Two'), slide('Three')],
  reel: null,
  caption: 'Hello',
  hashtags: ['#one', '#two'],
  altTexts: ['', '', ''],
  leftOut: [],
  ...over,
});

const titles = (slides: { slide: { title: string } }[]) => slides.map((entry) => entry.slide.title);

describe('addresses', () => {
  it('names the client, and leaves out an empty value', () => {
    expect(aiTeamUrl('c 1', '', { month: null })).toBe('/api/social/ai-team?client=c+1');
    expect(aiTeamUrl('c1', '', { month: '2027-01' })).toBe(
      '/api/social/ai-team?client=c1&month=2027-01'
    );
    expect(slideImageUrl('c1', 'g/1', 2, '2027')).toBe(
      '/api/social/ai-team/posts/g%2F1/slides/2?client=c1&v=2027'
    );
  });

  it('only links to web pages', () => {
    expect(pageLink('https://www.example.com/pricing/')).toEqual({
      href: 'https://www.example.com/pricing/',
      label: 'example.com/pricing',
    });
    expect(pageLink('javascript:alert(1)')).toBeNull();
    expect(pageLink('no page')).toBeNull();
  });
});

describe('the step of a reel', () => {
  it('asks for the video once the script is in the post', () => {
    const made = job({ state: 'ACCEPTED' });
    expect(stepOf(post({ step: 'TO_MAKE', made })).label).toBe(
      'Script is in the post, add the video'
    );
    expect(stepOf(post({ step: 'TO_MAKE', made: null })).label).toBe('To make');
  });
});

describe('cost', () => {
  it('says the cost before the press, and never "nothing" for a small one', () => {
    expect(costLine(12, 0.0017, { aiReady: true, clientKey: true })).toBe(
      'About $0.02 for 12 posts, on the client’s own AI key.'
    );
    expect(costLine(1, 0.0017, { aiReady: true, clientKey: false })).toBe(
      'About $0.002 for 1 post, on the AI key of your workspace.'
    );
    expect(costLine(3, 0.0017, { aiReady: false, clientKey: false })).toContain('work file');
    expect(usd(0)).toBe('$0.00');
    expect(usd(0.00001)).toBe('$0.001');
  });
});

describe('which posts can be picked', () => {
  it('leaves out locked posts and posts that are being made', () => {
    expect(canMake(post())).toBe(true);
    expect(canMake(post({ locked: 'At the client' }))).toBe(false);
    for (const state of ['QUEUED', 'RUNNING', 'NEEDS_ANSWER'] as const) {
      expect(canMake(post({ made: job({ state }) }))).toBe(false);
    }
  });

  it('counts as missing only what has nothing yet, or failed', () => {
    expect(isMissing(post())).toBe(true);
    expect(isMissing(post({ made: job({ state: 'FAILED' }) }))).toBe(true);
    expect(isMissing(post({ hasMedia: true }))).toBe(false);
    // Waits for a person: making it again would throw the version away.
    expect(isMissing(post({ made: job() }))).toBe(false);
    expect(isMissing(post({ locked: 'On hold' }))).toBe(false);
  });

  it('gives the reviewer only posts with something to see that can still change', () => {
    expect(canReview(post())).toBe(false);
    expect(canReview(post({ made: job() }))).toBe(true);
    expect(canReview(post({ hasMedia: true, locked: 'At the client' }))).toBe(true);
    expect(canReview(post({ hasMedia: true, step: 'PUBLISHED' }))).toBe(false);
    const review = { ...job({ state: 'RUNNING' }), must: 0, look: 0 };
    expect(canReview(post({ made: job(), review }))).toBe(false);
  });

  it('shows open mistakes only', () => {
    const review = { ...job(), must: 1, look: 0 };
    expect(matchesFilter(post({ review }), 'mistakes')).toBe(true);
    expect(matchesFilter(post({ review: { ...review, outdated: true } }), 'mistakes')).toBe(false);
  });
});

describe('labels', () => {
  it('says what the reviewer found', () => {
    expect(findingsLabel({ must: 2, look: 1 })).toBe('2 to fix, 1 to look at');
    expect(findingsLabel({ must: 0, look: 3 })).toBe('3 to look at');
    expect(findingsLabel({ must: 0, look: 0 })).toBe('Nothing found');
    expect(reviewLabel(null)).toBeNull();
    expect(reviewLabel({ ...job({ outdated: true }), must: 2, look: 0 })?.label).toBe(
      'Changed since the review'
    );
  });

  it('says why a post is not made yet', () => {
    const label = (state: TeamJobInfo['state']) =>
      stepOf(post({ step: 'MAKING', made: job({ state }) })).label;
    expect(label('QUEUED')).toBe('Waits for its turn');
    expect(label('RUNNING')).toBe('Being made');
    expect(label('NEEDS_ANSWER')).toBe('Waits for the work file');
  });

  it('uses the clock of the workspace', () => {
    expect(postDateLabel('2027-01-04T20:00:00.000Z', 'Asia/Kolkata')).toMatch(/Tue.*5 Jan.*1:30/);
  });
});

describe('isTeamBusy', () => {
  const overview = (over: Partial<AiTeamOverview> = {}) =>
    ({ research: null, message: null, posts: [], roles: [], ...over }) as unknown as AiTeamOverview;

  it('is quiet when a person has to act', () => {
    expect(isTeamBusy(overview())).toBe(false);
    expect(isTeamBusy(overview({ posts: [post({ made: job({ state: 'NEEDS_ANSWER' }) })] }))).toBe(
      false
    );
  });

  it('looks again while something runs', () => {
    expect(isTeamBusy(overview({ posts: [post({ made: job({ state: 'QUEUED' }) })] }))).toBe(true);
    expect(
      isTeamBusy(
        overview({ research: { job: job({ state: 'RUNNING' }), result: null, readAt: null } })
      )
    ).toBe(true);
    expect(isTeamBusy(overview({ roles: [{ role: 'PLANNER', state: 'working', line: '' }] }))).toBe(
      true
    );
  });
});

describe('wishFromFindings', () => {
  it('puts what must be fixed first and names the place', () => {
    const { wish, leftOut } = wishFromFindings([
      finding({ slide: 3, weight: 'look', problem: 'Long title.', fix: 'Shorten it' }),
      finding(),
    ]);
    expect(wish).toBe(
      'Fix only this:\n- Caption or whole post: The price is wrong. Write 499.\n- Slide 3: Long title. Shorten it.'
    );
    expect(leftOut).toBe(0);
  });

  it('leaves out whole findings that do not fit', () => {
    const many = Array.from({ length: 20 }, (_, index) => finding({ slide: index + 1 }));
    const { wish, leftOut } = wishFromFindings(many);
    expect(wish.length).toBeLessThanOrEqual(MADE_LIMITS.wish);
    expect(wish.endsWith('Write 499.')).toBe(true);
    expect(leftOut).toBe(20 - (wish.split('\n').length - 1));
    expect(leftOut).toBeGreaterThan(0);
  });

  it('cuts one finding that is longer than a wish may be', () => {
    const { wish, leftOut } = wishFromFindings([finding({ problem: 'क'.repeat(900) })]);
    expect(wish.length).toBe(MADE_LIMITS.wish);
    expect(leftOut).toBe(0);
  });
});

describe('own edits', () => {
  const start = () => draftOf(made(), 'v1');

  it('has no changes at the start, or for an empty line in a list', () => {
    expect(changesOf(start(), made())).toBeNull();
    const draft = start();
    draft.slides[0] = { ...draft.slides[0], slide: { ...draft.slides[0].slide, items: [' '] } };
    expect(changesOf(draft, made())).toBeNull();
  });

  it('does not see a change in how hashtags are written', () => {
    expect(changesOf(start(), made({ hashtags: ['one', 'two'] }))).toBeNull();
  });

  it('sends only what changed', () => {
    expect(changesOf({ ...start(), caption: 'Hi' }, made())).toEqual({ caption: 'Hi' });
    expect(changesOf({ ...start(), hashtags: '#one' }, made())).toEqual({ hashtags: ['#one'] });
  });

  it('moves a slide and keeps its picture and findings with it', () => {
    const moved = moveSlide(start().slides, 0, 2);
    expect(titles(moved)).toEqual(['Two', 'Three', 'One']);
    expect(moved[2].saved).toBe(1);
    expect(isSlideChanged(moved[2], made())).toBe(false);
    expect(findingsFor([finding({ slide: 1 })], moved[2].saved)).toHaveLength(1);
    expect(changesOf({ ...start(), slides: moved }, made())?.slides?.map((s) => s.title)).toEqual([
      'Two',
      'Three',
      'One',
    ]);
    expect(titles(moveSlide(start().slides, 0, 9))).toEqual(['One', 'Two', 'Three']);
  });

  it('adds after the slide on screen, up to the limit, and without old findings', () => {
    const added = addSlide(start().slides, 0, 'new');
    expect(titles(added)).toEqual(['One', '', 'Two', 'Three']);
    expect(isSlideChanged(added[1], made())).toBe(true);
    expect(findingsFor([finding()], added[1].saved)).toEqual([]);
    let slides = start().slides;
    for (let turn = 0; turn < 20; turn += 1) slides = addSlide(slides, 0, `new-${turn}`);
    expect(slides).toHaveLength(SLIDE_LIMITS.slides);
  });

  it('never removes the last slide', () => {
    expect(titles(removeSlide(start().slides, 1))).toEqual(['One', 'Three']);
    expect(removeSlide(start().slides.slice(0, 1), 0)).toHaveLength(1);
  });

  it('says why it cannot be saved', () => {
    expect(draftProblem(start())).toBeNull();
    expect(draftProblem({ ...start(), slides: addSlide(start().slides, 0, 'new') })).toBe(
      'Slide 2 needs a title.'
    );
    expect(draftProblem({ ...start(), hashtags: '#a #b #c #d #e #f' })).toContain('hashtags');
  });

  it('reads hashtags the way people type them', () => {
    expect(parseHashtags(' #one, two  ##ONE #दीवाली ')).toEqual(['#one', '#two', '#दीवाली']);
  });
});
