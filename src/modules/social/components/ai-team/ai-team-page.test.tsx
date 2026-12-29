import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SWRConfig } from 'swr';
import { describe, expect, it, vi } from 'vitest';
import type { ClientRights } from '@/shared/config/client-scope';
import { AI_TEAM_ROLES } from '../../config/ai-team';
import { ClientScopeContext, type ClientScopeContextValue } from '../../hooks/use-client-scope';
import { aiTeamUrl, EMPTY_SLIDE, postDetailUrl, teamSwitchUrl } from '../../lib/ai-team.client';
import type {
  AiTeamOverview,
  TeamJobInfo,
  TeamPostDetail,
  TeamPostItem,
} from '../../types/ai-team';
import { WorkspaceRoleProvider } from '../shell/workspace-role-context';
import { AiTeamPage } from './ai-team-page';
import { PostPanel } from './post-panel';

const job: TeamJobInfo = {
  id: 'job',
  state: 'READY',
  note: null,
  wish: null,
  outdated: false,
  updatedAt: '2027-01-02T00:00:00.000Z',
};

const post = (index: number, over: Partial<TeamPostItem> = {}): TeamPostItem => ({
  group: `g${index}`,
  title: `पोस्ट ${index} ${'बहुत लंबा शीर्षक '.repeat(6)}`,
  publishDate: '2027-01-04T13:00:00.000Z',
  channels: ['Instagram', 'Facebook'],
  step: 'TO_MAKE',
  format: 'carousel',
  hasMedia: false,
  locked: null,
  made: null,
  review: null,
  ...over,
});

const overview = (over: Partial<AiTeamOverview> = {}): AiTeamOverview => ({
  client: { id: 'c1', name: 'Aroma' },
  aiReady: true,
  clientKey: true,
  canChat: true,
  month: '2027-01',
  months: ['2027-01', '2027-02', '2027-03'],
  timeZone: 'Asia/Kolkata',
  roles: AI_TEAM_ROLES.map((role) => ({ role, state: 'idle', line: `${role} line` })),
  waiting: [],
  competitors: [],
  research: null,
  posts: [],
  message: null,
  chatOpen: false,
  clientWaits: false,
  waitingForFile: 0,
  cost: { monthUsd: 0.34, postUsd: 0.0017 },
  ...over,
});

function render(
  element: ReactElement,
  fallback: Record<string, unknown>,
  { client = 'c1' as string | null, draft = true, role = 'MEMBER' as 'MEMBER' | 'ADMIN' } = {}
): string {
  const rights = { draft, publish: false, approve: false, adsView: false } as ClientRights;
  const scope: ClientScopeContextValue = {
    selectedClientId: client,
    clients: [{ id: 'c1', name: 'Aroma', rights }],
    scopeKey: client ?? 'all',
    setSelectedClientId: vi.fn(),
    isLoading: false,
    isSwitching: false,
    switchingToName: null,
  };
  return renderToStaticMarkup(
    <SWRConfig value={{ fallback }}>
      <ClientScopeContext.Provider value={scope}>
        <WorkspaceRoleProvider role={role}>{element}</WorkspaceRoleProvider>
      </ClientScopeContext.Provider>
    </SWRConfig>
  );
}

const page = (over: Partial<AiTeamOverview>, options?: Parameters<typeof render>[2]) =>
  render(
    <AiTeamPage />,
    {
      [aiTeamUrl('c1')]: overview(over),
      [teamSwitchUrl('c1')]: { client: 'Aroma', enabled: true },
    },
    options
  );

describe('AI team page', () => {
  it('asks for a client, and says that it loads', () => {
    expect(render(<AiTeamPage />, {}, { client: null })).toContain('Pick a client first');
    expect(render(<AiTeamPage />, {})).toContain('Loading the AI team');
  });

  it('is off until an admin switches it on', () => {
    const off = { [teamSwitchUrl('c1')]: { client: 'Aroma', enabled: false } };
    const member = render(<AiTeamPage />, off);
    expect(member).toContain('The AI team is off for Aroma');
    expect(member).not.toContain('Switch on for');
    expect(render(<AiTeamPage />, off, { role: 'ADMIN' })).toContain('Switch on for Aroma');
  });

  it('says plainly when nothing waits and nothing is there', () => {
    const html = page({});
    expect(html).toContain('Nothing waits for you right now.');
    expect(html).toContain('No posts in this month yet.');
    for (const role of AI_TEAM_ROLES) expect(html).toContain(`${role} line`);
  });

  it('shows a full month with the cost before the press', () => {
    const posts = Array.from({ length: 31 }, (_, index) => post(index));
    posts[3] = post(3, { locked: 'It is with the client', step: 'AT_CLIENT' });
    posts[4] = post(4, {
      step: 'TO_CHECK',
      made: job,
      review: { ...job, must: 2, look: 1 },
    });
    const html = page({ posts });
    expect(html).toContain('Make all that are missing (29)');
    expect(html).toContain('About $0.05 for 29 posts');
    expect(html).toContain('It is with the client');
    expect(html).toContain('2 to fix, 1 to look at');
  });

  it('hides every button that changes something from people who only look', () => {
    const html = page({ posts: [post(1)] }, { draft: false });
    expect(html).not.toMatch(/Make all|Start research|Plan the month|Write it|Add website/);
    expect(html).toContain('पोस्ट 1');
  });

  it('works with the work file when there is no AI key', () => {
    const html = page({ aiReady: false, waitingForFile: 3, posts: [post(1)] });
    expect(html).toContain('Download the work file (3 tasks)');
    expect(html).toContain('No cost.');
  });
});

describe('post panel', () => {
  const detail: TeamPostDetail = {
    ...post(1, { step: 'TO_CHECK', made: job, review: { ...job, must: 1, look: 0 } }),
    content: 'Old text',
    brief: null,
    media: [],
    madePost: {
      format: 'carousel',
      look: 'brand',
      slides: [
        { ...EMPTY_SLIDE, layout: 'cover', title: 'Seven checks' },
        { ...EMPTY_SLIDE, layout: 'list', title: 'First', items: ['Photos'] },
      ],
      reel: null,
      caption: 'New caption',
      hashtags: ['one'],
      altTexts: ['Cover', 'List'],
      leftOut: [],
    },
    reviewResult: {
      findings: [
        { slide: 1, weight: 'must', problem: 'Seven, but two', fix: 'Say two', by: 'rule' },
      ],
      aiLooked: false,
    },
  };
  const panel = (data: TeamPostDetail) =>
    render(
      <PostPanel
        clientId="c1"
        group="g1"
        timeZone="Asia/Kolkata"
        aiKey={{ aiReady: true, clientKey: true }}
        postUsd={0.0017}
        canDraft
        onChanged={async () => undefined}
        onClose={() => undefined}
      />,
      { [postDetailUrl('c1', 'g1')]: data }
    );

  it('shows the real pictures of this version and the finding beside its slide', () => {
    const html = panel(detail);
    expect(html).toContain('/posts/g1/slides/2?client=c1&amp;v=2027-01-02');
    expect(html).toContain('Seven, but two');
    expect(html).toContain('#one');
    expect(html).toContain('Use in the post');
    expect(html).toContain('Ask the maker to fix these');
  });

  it('offers to make a post that has nothing yet', () => {
    const html = panel({ ...detail, ...post(1), madePost: null, reviewResult: null });
    expect(html).toContain('Make this post');
    expect(html).not.toContain('Use in the post');
  });
});
