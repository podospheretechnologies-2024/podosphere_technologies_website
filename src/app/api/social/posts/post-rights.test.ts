import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({
  selected: 'client-a' as string | undefined,
  memberships: [] as { customerId: string; permissions: string[] }[],
}));

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === 'podo_client' && session.selected ? { value: session.selected } : undefined,
  }),
  headers: async () => new Headers(),
}));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: { socialClientMember: { findMany: async () => session.memberships } },
}));
vi.mock('@/modules/auth/server/session', () => ({ getCurrentUser: vi.fn() }));
vi.mock('@/modules/social/server/posts/post.repository', () => ({
  postRepository: { listGroupOwners: vi.fn() },
}));
vi.mock('@/modules/social/server/posts/post.service', () => ({
  postService: {
    create: vi.fn().mockResolvedValue({ group: 'g1' }),
    update: vi.fn().mockResolvedValue({ group: 'g1' }),
    reschedule: vi.fn(),
    remove: vi.fn(),
    retryFailed: vi.fn(),
  },
}));
vi.mock('@/modules/social/server/posts/csv-import.service', () => ({
  csvImportService: {
    preview: vi.fn().mockResolvedValue({}),
    create: vi.fn().mockResolvedValue({}),
  },
}));
vi.mock('@/modules/social/server/approvals/approval.service', () => ({
  approvalService: { agencyAction: vi.fn().mockResolvedValue({ approvalStep: 'INTERNAL' }) },
}));
vi.mock('@/modules/social/server/media/media.service', () => ({
  mediaService: { upload: vi.fn().mockResolvedValue({ id: 'm1' }), remove: vi.fn() },
}));

import { getCurrentUser } from '@/modules/auth/server/session';
import { approvalService } from '@/modules/social/server/approvals/approval.service';
import { mediaService } from '@/modules/social/server/media/media.service';
import { csvImportService } from '@/modules/social/server/posts/csv-import.service';
import { postRepository } from '@/modules/social/server/posts/post.repository';
import { postService } from '@/modules/social/server/posts/post.service';
import { DELETE as deleteMedia } from '../media/[id]/route';
import { POST as uploadMedia } from '../media/route';
import { DELETE, PATCH, PUT } from './[group]/route';
import { POST as approval } from './[group]/approval/route';
import { POST as retry } from './[group]/retry/route';
import { POST as csvPreview } from './csv/preview/route';
import { POST as csvCreate } from './csv/route';
import { POST } from './route';

type Row = { customerId: string | null; state: 'DRAFT' | 'QUEUE' | 'PUBLISHED' | 'ERROR' };

const DATE = '2030-01-05T05:30:00Z';
const ctx = { params: Promise.resolve({ group: 'g1' }) };

function request(body?: unknown, headers?: Record<string, string>) {
  return new NextRequest('https://social.example.com/api/social/posts', {
    method: 'POST',
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

function savePost(type: 'draft' | 'schedule' | 'now') {
  return {
    type,
    date: DATE,
    posts: [{ integrationId: 'channel-1', values: [{ content: 'Hello' }] }],
  };
}

const csvRows = [{ rowIndex: 2, publishAt: DATE, channelIds: ['channel-1'], text: 'Hello' }];

function signIn(role: 'OWNER' | 'ADMIN' | 'MEMBER') {
  vi.mocked(getCurrentUser).mockResolvedValue({
    id: 'user-1',
    role,
    isPlatformAdmin: false,
    organization: { id: 'org-a' },
  } as never);
}

function member(...permissions: string[]) {
  signIn('MEMBER');
  session.memberships = [{ customerId: 'client-a', permissions }];
}

function groupHas(...rows: Row[]) {
  vi.mocked(postRepository.listGroupOwners).mockResolvedValue(rows);
}

const draft: Row = { customerId: 'client-a', state: 'DRAFT' };
const scheduled: Row = { customerId: 'client-a', state: 'QUEUE' };
const failed: Row = { customerId: 'client-a', state: 'ERROR' };
const published: Row = { customerId: 'client-a', state: 'PUBLISHED' };

/** Every way to change posts: the call, the posts it works on, the service it ends in, who may. */
const ACTIONS: {
  name: string;
  rows?: Row[];
  run: () => Promise<Response>;
  service: () => unknown;
  allowed: string[];
}[] = [
  {
    name: 'create a draft',
    run: () => POST(request(savePost('draft'))),
    service: () => postService.create,
    allowed: ['draft', 'publish'],
  },
  {
    name: 'create a scheduled post',
    run: () => POST(request(savePost('schedule'))),
    service: () => postService.create,
    allowed: ['publish'],
  },
  {
    name: 'post now',
    run: () => POST(request(savePost('now'))),
    service: () => postService.create,
    allowed: ['publish'],
  },
  {
    name: 'edit a draft',
    rows: [draft],
    run: () => PUT(request(savePost('draft')), ctx),
    service: () => postService.update,
    allowed: ['draft', 'publish'],
  },
  {
    name: 'schedule a draft',
    rows: [draft],
    run: () => PUT(request(savePost('schedule')), ctx),
    service: () => postService.update,
    allowed: ['publish'],
  },
  {
    name: 'edit a scheduled post',
    rows: [scheduled],
    run: () => PUT(request(savePost('schedule')), ctx),
    service: () => postService.update,
    allowed: ['publish'],
  },
  {
    name: 'turn a scheduled post back into a draft',
    rows: [scheduled],
    run: () => PUT(request(savePost('draft')), ctx),
    service: () => postService.update,
    allowed: ['publish'],
  },
  {
    name: 'move a draft',
    rows: [draft],
    run: () => PATCH(request({ date: DATE }), ctx),
    service: () => postService.reschedule,
    allowed: ['draft', 'publish'],
  },
  {
    name: 'move a scheduled post',
    rows: [scheduled],
    run: () => PATCH(request({ date: DATE }), ctx),
    service: () => postService.reschedule,
    allowed: ['publish'],
  },
  {
    name: 'move a failed post',
    rows: [failed],
    run: () => PATCH(request({ date: DATE }), ctx),
    service: () => postService.reschedule,
    allowed: ['publish'],
  },
  {
    name: 'delete a draft',
    rows: [draft],
    run: () => DELETE(request(), ctx),
    service: () => postService.remove,
    allowed: ['draft', 'publish'],
  },
  {
    name: 'delete a scheduled post',
    rows: [scheduled],
    run: () => DELETE(request(), ctx),
    service: () => postService.remove,
    allowed: ['publish'],
  },
  {
    name: 'delete a published post',
    rows: [published],
    run: () => DELETE(request(), ctx),
    service: () => postService.remove,
    allowed: ['publish'],
  },
  {
    name: 'retry a failed post',
    rows: [failed],
    run: () => retry(request(), ctx),
    service: () => postService.retryFailed,
    allowed: ['publish'],
  },
  {
    name: 'send for internal review',
    rows: [draft],
    run: () => approval(request({ action: 'submit_internal' }), ctx),
    service: () => approvalService.agencyAction,
    allowed: ['draft', 'approve'],
  },
  {
    name: 'send to the client',
    rows: [draft],
    run: () => approval(request({ action: 'submit_client' }), ctx),
    service: () => approvalService.agencyAction,
    allowed: ['approve'],
  },
  {
    name: 'approve',
    rows: [draft],
    run: () => approval(request({ action: 'approve' }), ctx),
    service: () => approvalService.agencyAction,
    allowed: ['approve'],
  },
  {
    name: 'reject',
    rows: [draft],
    run: () => approval(request({ action: 'reject', reason: 'No' }), ctx),
    service: () => approvalService.agencyAction,
    allowed: ['approve'],
  },
  {
    name: 'check a CSV of drafts',
    run: () => csvPreview(request({ csv: 'date,text\n', mode: 'draft' })),
    service: () => csvImportService.preview,
    allowed: ['draft', 'publish'],
  },
  {
    name: 'import a CSV of drafts',
    run: () => csvCreate(request({ rows: csvRows, mode: 'draft' })),
    service: () => csvImportService.create,
    allowed: ['draft', 'publish'],
  },
  {
    name: 'import a CSV of scheduled posts',
    run: () => csvCreate(request({ rows: csvRows, mode: 'schedule' })),
    service: () => csvImportService.create,
    allowed: ['publish'],
  },
  {
    name: 'upload media',
    run: () => uploadMedia(request({}, { 'x-file-name': 'a.png' })),
    service: () => mediaService.upload,
    allowed: ['draft', 'publish'],
  },
  {
    name: 'delete media',
    run: () => deleteMedia(request(), { params: Promise.resolve({ id: 'm1' }) }),
    service: () => mediaService.remove,
    allowed: ['draft'],
  },
];

const PERMISSIONS = ['view', 'draft', 'publish', 'approve', 'reports', 'ads_manage'];

describe('who may change posts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    session.selected = 'client-a';
    session.memberships = [];
  });

  describe.each(ACTIONS)('$name', ({ rows, run, service, allowed }) => {
    beforeEach(() => groupHas(...(rows ?? [])));

    it.each(PERMISSIONS)('member with only the "%s" right, own client', async (permission) => {
      member(permission);
      const { status } = await run();
      if (allowed.includes(permission)) {
        expect(status).toBeLessThan(300);
        expect(service()).toHaveBeenCalledTimes(1);
      } else {
        expect([403, 404]).toContain(status);
        expect(service()).not.toHaveBeenCalled();
      }
    });

    it('member with every right on another client only', async () => {
      member('view');
      session.memberships = [
        { customerId: 'client-a', permissions: ['view'] },
        { customerId: 'client-b', permissions: ['draft', 'publish', 'approve'] },
      ];
      expect((await run()).status).toBe(404);
      expect(service()).not.toHaveBeenCalled();
    });

    it('member who selects a client that is not theirs', async () => {
      member('draft', 'publish', 'approve');
      session.selected = 'client-b';
      expect((await run()).status).toBe(404);
      expect(service()).not.toHaveBeenCalled();
    });

    it.each(['OWNER', 'ADMIN'] as const)('%s, also under "All clients"', async (role) => {
      signIn(role);
      session.selected = undefined;
      expect((await run()).status).toBeLessThan(300);
      expect(service()).toHaveBeenCalledTimes(1);
      expect(postRepository.listGroupOwners).not.toHaveBeenCalled();
    });
  });

  describe.each(ACTIONS.filter((action) => action.rows))('$name', ({ rows, run, service }) => {
    const state = rows![0].state;

    it("refuses another client's post", async () => {
      member('draft', 'publish', 'approve');
      groupHas({ customerId: 'client-b', state });
      expect((await run()).status).toBe(404);
      expect(service()).not.toHaveBeenCalled();
    });

    it.each(['client-b', null])('refuses a post shared with %s', async (customerId) => {
      member('draft', 'publish', 'approve');
      groupHas({ customerId: 'client-a', state }, { customerId, state });
      expect((await run()).status).toBe(403);
      expect(service()).not.toHaveBeenCalled();
    });
  });

  it('passes the scope of the one client to the service', async () => {
    member('draft');
    await POST(request(savePost('draft')));
    expect(postService.create).toHaveBeenCalledWith(
      { organizationId: 'org-a', customerIds: ['client-a'] },
      expect.objectContaining({ type: 'draft' })
    );
  });
});
