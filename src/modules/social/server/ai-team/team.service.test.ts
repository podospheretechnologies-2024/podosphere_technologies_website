import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/prisma', () => ({ prisma: {} }));
vi.mock('@/shared/server/audit.service', () => ({ logAudit: vi.fn() }));
vi.mock('../ai/ai-settings.service', () => ({ aiSettingsService: {} }));
vi.mock('../ai/branded-template.service', () => ({ resolveBrandVisuals: vi.fn() }));
vi.mock('../ai/claude.client', () => ({ costFromTokenSums: vi.fn(), startOfUtcMonth: vi.fn() }));
vi.mock('../ai/post-helper.service', () => ({ textKey: vi.fn() }));
vi.mock('../billing/plan.service', () => ({ planService: {} }));
vi.mock('../client-chat/client-chat.service', () => ({ chatTabLevel: vi.fn() }));
vi.mock('../media/media.service', () => ({ mediaService: {} }));
vi.mock('../posts/post.service', () => ({ postService: {} }));
vi.mock('./team-jobs', () => ({}));
vi.mock('./team-posts', () => ({}));
vi.mock('./team-run.service', () => ({ startReview: vi.fn() }));

import type { AiTeamRole } from '../../config/ai-team';
import type {
  ResearchIdea,
  TeamJobInfo,
  TeamJobState,
  TeamPostItem,
  TeamResearch,
} from '../../types/ai-team';
import { describeTeam } from './team.service';

type Input = Parameters<typeof describeTeam>[0];

const jobOf = (state: TeamJobState, part: Partial<TeamJobInfo> = {}): TeamJobInfo => ({
  id: 'job-1',
  state,
  note: null,
  wish: null,
  outdated: false,
  updatedAt: '2026-12-28T06:00:00.000Z',
  ...part,
});

const postOf = (part: Partial<TeamPostItem> = {}): TeamPostItem => ({
  group: 'g1',
  title: '"Silk care"',
  publishDate: '2027-01-05T06:00:00.000Z',
  channels: ['Instagram'],
  step: 'TO_MAKE',
  format: 'carousel',
  hasMedia: false,
  locked: null,
  made: null,
  review: null,
  ...part,
});
const reviewed = (must: number, part: Partial<TeamJobInfo> = {}) => ({
  ...jobOf('READY', part),
  must,
  look: 0,
});

const ideaOf = (kept: boolean): ResearchIdea => ({
  id: kept ? 'kept' : 'new',
  title: 'A care guide',
  seen: '',
  ourVersion: '',
  use: 'post',
  format: null,
  sources: [],
  kept,
});
const researchOf = (ideas: ResearchIdea[]): TeamResearch => ({
  read: [],
  findings: [],
  ideas,
  leftOut: 0,
});

function describeWith(part: Partial<Input>) {
  const { roles, waiting } = describeTeam({
    month: '2027-01',
    posts: [],
    research: null,
    competitors: 0,
    isPlanning: false,
    themeTitle: null,
    message: null,
    clientWaits: false,
    aiReady: true,
    ...part,
  });
  const role = (name: AiTeamRole) => {
    const { state, line } = roles.find((item) => item.role === name)!;
    return [state, line];
  };
  return { role, waiting };
}

describe('describeTeam', () => {
  it('asks nothing of a person when a client is new', () => {
    const { role, waiting } = describeWith({});
    expect(waiting).toEqual([]);
    expect(role('RESEARCHER')).toEqual(['idle', 'Add a competitor to start']);
    expect(role('PLANNER')).toEqual(['idle', 'January has no posts yet']);
    expect(role('MAKER')).toEqual(['idle', 'Waits for a plan']);
    expect(role('REVIEWER')).toEqual(['idle', 'Checks each post after the maker']);
    expect(role('CLIENT_HELPER')).toEqual(['idle', 'Nothing to send yet']);
    expect(describeWith({ competitors: 1 }).role('RESEARCHER')[1]).toBe(
      'Ready to read the websites'
    );
  });

  it('asks to pick from the ideas until one is picked', () => {
    const job = jobOf('READY');
    const open = describeWith({
      research: { job, result: researchOf([ideaOf(false)]), readAt: null },
    });
    expect(open.role('RESEARCHER')).toEqual(['waits', '1 idea to look at']);
    expect(open.waiting).toEqual([
      { role: 'RESEARCHER', text: 'Pick from 1 idea of the research.' },
    ]);
    const picked = describeWith({
      research: { job, result: researchOf([ideaOf(false), ideaOf(true)]), readAt: null },
    });
    expect(picked.role('RESEARCHER')).toEqual(['done', '1 idea given to the planner and maker']);
    expect(picked.waiting).toEqual([]);
  });

  it.each<[TeamJobState, string, string]>([
    ['RUNNING', 'working', 'Reading the websites'],
    ['NEEDS_ANSWER', 'waits', 'Waits for the work file'],
    ['FAILED', 'waits', 'Could not finish'],
  ])('shows research that is %s, not the ideas from before', (state, roleState, line) => {
    const { role, waiting } = describeWith({
      research: { job: jobOf(state), result: researchOf([ideaOf(false)]), readAt: null },
    });
    expect(role('RESEARCHER')).toEqual([roleState, line]);
    expect(waiting).toEqual([]);
  });

  it('counts only posts the maker can still make', () => {
    const posts = [
      postOf(),
      postOf({ hasMedia: true, step: 'READY' }),
      postOf({ locked: 'It is published.', step: 'PUBLISHED' }),
    ];
    expect(describeWith({ posts }).role('MAKER')).toEqual(['idle', '1 post still to make']);
    expect(describeWith({ posts: posts.slice(1) }).role('MAKER')).toEqual([
      'done',
      'Nothing left to make',
    ]);
  });

  it('asks a person to look at finished posts, also while the maker goes on', () => {
    const posts = [
      postOf({ step: 'TO_CHECK', made: jobOf('READY') }),
      postOf({ step: 'MAKING', made: jobOf('RUNNING') }),
    ];
    const { role, waiting } = describeWith({ posts });
    expect(role('MAKER')).toEqual(['working', 'Making 1 post']);
    expect(waiting).toEqual([
      { role: 'MAKER', text: 'Look at 1 finished post and use it or ask for a change.' },
    ]);
  });

  it('warns of posts with something to fix, not of old or locked ones', () => {
    const posts = [
      postOf({ review: reviewed(2) }),
      postOf({ review: reviewed(1, { outdated: true }) }),
      postOf({ review: reviewed(1), locked: 'It is published.' }),
      postOf({ review: reviewed(0) }),
    ];
    const { role, waiting } = describeWith({ posts });
    expect(role('REVIEWER')).toEqual(['waits', '1 post with something to fix']);
    expect(waiting).toEqual([
      {
        role: 'REVIEWER',
        text: '1 post has something to fix before the client sees it.',
      },
    ]);
  });

  it('is honest that without an AI key only the fixed rules looked', () => {
    const posts = [postOf({ review: reviewed(0) })];
    expect(describeWith({ posts }).role('REVIEWER')[1]).toBe('1 post checked, nothing to fix');
    expect(describeWith({ posts, aiReady: false }).role('REVIEWER')[1]).toBe(
      '1 post checked by the fixed rules only, nothing to fix'
    );
  });

  it('puts a client who waits for an answer first', () => {
    const posts = [
      postOf({ step: 'TO_CHECK', made: jobOf('READY') }),
      postOf({ step: 'CLIENT_ASKED_CHANGE' }),
    ];
    const { role, waiting } = describeWith({ posts, clientWaits: true });
    expect(role('CLIENT_HELPER')).toEqual(['waits', 'The client waits for an answer']);
    expect(waiting.map((item) => item.role)).toEqual(['CLIENT_HELPER', 'MAKER', 'MAKER']);
    expect(waiting[2].text).toBe('The client asked for a change on 1 post.');
  });

  it('asks to send a written message, else to send the ready posts', () => {
    const posts = [postOf({ step: 'READY', hasMedia: true })];
    expect(describeWith({ posts }).waiting).toEqual([
      { role: 'CLIENT_HELPER', text: '1 post is ready to go to the client.' },
    ]);
    const written = describeWith({ posts, message: { job: jobOf('READY'), result: null } });
    expect(written.role('CLIENT_HELPER')).toEqual(['waits', 'A message is ready to send']);
    expect(written.waiting).toEqual([
      {
        role: 'CLIENT_HELPER',
        text: 'A message for the client is written. Read it and send it.',
      },
    ]);
  });

  it('rests when everything is with the client', () => {
    const posts = [postOf({ step: 'AT_CLIENT', locked: 'It is with the client now.' })];
    const { role, waiting } = describeWith({ posts });
    expect(role('CLIENT_HELPER')).toEqual(['done', '1 post with the client']);
    expect(waiting).toEqual([]);
  });
});
