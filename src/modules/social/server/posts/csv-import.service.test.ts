import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/server/audit.service', () => ({ logAudit: vi.fn() }));
vi.mock('@/shared/server/client-scope', () => ({
  organizationScope: (organizationId: string) => ({ organizationId, customerIds: 'all' }),
}));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialCustomer: { findMany: vi.fn().mockResolvedValue([]) },
    clientApprover: { count: vi.fn().mockResolvedValue(1) },
  },
}));
vi.mock('../portal/portal-approval-alert.service', () => ({
  portalApprovalAlertService: { notifyClientApprovalNeeded: vi.fn().mockResolvedValue(undefined) },
}));
vi.mock('../integrations/integration.repository', () => ({
  integrationRepository: { list: vi.fn(), findManyByIds: vi.fn() },
}));
vi.mock('../media/media.service', () => ({ mediaService: { uploadFromUrl: vi.fn() } }));
vi.mock('../publishing/publish.queue', () => ({ publishQueue: { schedule: vi.fn() } }));
vi.mock('./post.repository', () => ({
  postRepository: { createGroups: vi.fn(), findGroup: vi.fn().mockResolvedValue([]) },
}));

import { prisma } from '@/shared/lib/prisma';
import { logAudit } from '@/shared/server/audit.service';
import type { ClientScope } from '@/shared/server/client-scope';
import { csvTemplate } from '../../lib/csv-import.client';
import { integrationRepository } from '../integrations/integration.repository';
import { mediaService } from '../media/media.service';
import { portalApprovalAlertService } from '../portal/portal-approval-alert.service';
import { publishQueue } from '../publishing/publish.queue';
import { csvImportCreateSchema, csvImportPreviewSchema } from './csv-import.schema';
import { csvImportService } from './csv-import.service';
import { postRepository } from './post.repository';

const mocked = (fn: unknown) => fn as ReturnType<typeof vi.fn>;
const scope: ClientScope = { organizationId: 'org-a', customerIds: ['client-a'] };
const IG = {
  id: 'ig',
  name: 'Insta',
  username: 'insta',
  providerIdentifier: 'instagram',
  customerId: 'client-a',
  disabled: false,
  refreshNeeded: false,
};
const LI = { ...IG, id: 'li', name: 'Page', username: 'page', providerIdentifier: 'linkedin' };
const FUTURE = '2099-01-05';

function preview(csv: string, mode?: string) {
  return csvImportService.preview(scope, csvImportPreviewSchema.parse({ csv, mode }));
}

function createRow(fields: Record<string, unknown> = {}) {
  return {
    rowIndex: 2,
    publishAt: `${FUTURE}T05:30:00.000Z`,
    channelIds: ['ig'],
    text: 'Hello',
    ...fields,
  };
}

function create(rows: unknown[], mode?: string) {
  return csvImportService.create(scope, csvImportCreateSchema.parse({ rows, mode }));
}

const savedGroups = () => mocked(postRepository.createGroups).mock.calls[0]?.[0];

beforeEach(() => {
  vi.clearAllMocks();
  mocked(prisma.socialCustomer.findMany).mockResolvedValue([]);
  mocked(integrationRepository.list).mockResolvedValue([IG, LI]);
  mocked(integrationRepository.findManyByIds).mockImplementation(async (_org, ids: string[]) =>
    [IG, LI].filter((row) => ids.includes(row.id))
  );
});

describe('CSV preview', () => {
  const noMedia = `date,time,channels,text\n${FUTURE},09:30,instagram,Hello\n`;

  it('blocks a row without media when scheduling, also for callers that send no mode', async () => {
    const result = await preview(noMedia);
    expect(result).toMatchObject({ mode: 'schedule', validCount: 0 });
    expect(result.rows[0]).toMatchObject({
      errors: ['Insta: Instagram posts need at least one image or video'],
      warnings: [],
    });
  });

  it('only warns about it for a draft', async () => {
    const result = await preview(noMedia, 'draft');
    expect(result).toMatchObject({ mode: 'draft', validCount: 1 });
    expect(result.rows[0]).toMatchObject({
      valid: true,
      errors: [],
      warnings: ['Insta: Instagram posts need at least one image or video'],
    });
  });

  it('warns on a draft for a channel that must be reconnected', async () => {
    mocked(integrationRepository.list).mockResolvedValue([{ ...LI, refreshNeeded: true }]);
    const result = await preview(noMedia.replace('instagram', 'linkedin'), 'draft');
    expect(result.rows[0]).toMatchObject({ valid: true, warnings: ['Page must be reconnected'] });
  });

  it('knows a LinkedIn page and a LinkedIn profile apart', async () => {
    const page = { ...LI, id: 'li-page', name: 'Brand', username: 'brand' };
    const PAGE = { ...page, providerIdentifier: 'linkedin-page' };
    const channelsOf = async (name: string) =>
      (await preview(noMedia.replace('instagram', name))).rows[0];
    mocked(integrationRepository.list).mockResolvedValue([IG, LI, PAGE]);
    for (const name of ['LinkedIn Page', 'linkedin-page', 'linkedin_page']) {
      expect(await channelsOf(name)).toMatchObject({ channelIds: ['li-page'], errors: [] });
    }
    expect((await channelsOf('LinkedIn'))?.channelIds).toEqual(['li']);
    mocked(integrationRepository.list).mockResolvedValue([IG, PAGE]);
    expect((await channelsOf('LinkedIn'))?.channelIds).toEqual(['li-page']);
    mocked(integrationRepository.list).mockResolvedValue([IG, LI]);
    expect((await channelsOf('LinkedIn Page'))?.errors).toEqual([
      'Unknown channel "LinkedIn Page"',
    ]);
  });

  it('refuses a past date in both modes', async () => {
    const past = noMedia.replace(FUTURE, '2020-01-05').replace('instagram', 'linkedin');
    expect((await preview(past, 'draft')).rows[0]?.errors).toEqual(['Date must be in the future']);
    expect((await preview(past)).rows[0]?.errors).toEqual(['Schedule time must be in the future']);
  });

  it('reads the date and time in the chosen time zone', async () => {
    const row = (await preview(noMedia, 'draft')).rows[0];
    expect(row).toMatchObject({ date: FUTURE, time: '09:30' });
    expect(row?.publishAt).toBe(`${FUTURE}T04:00:00.000Z`);
  });

  it('keeps the day of a written date whatever zone the server runs in', async () => {
    vi.stubEnv('TZ', 'Asia/Kolkata');
    const result = await preview(noMedia.replace(FUTURE, '5 Jan 2099'), 'draft');
    vi.unstubAllEnvs();
    expect(result.rows[0]?.date).toBe('2099-01-05');
  });

  it('refuses a day that does not exist', async () => {
    const result = await preview(noMedia.replace(FUTURE, '2099-02-31'), 'draft');
    expect(result.rows[0]?.errors).toEqual([
      'Could not resolve date/time in the selected time zone',
    ]);
  });

  it('refuses an unknown mode', () => {
    expect(() => csvImportPreviewSchema.parse({ csv: 'x', mode: 'now' })).toThrow();
  });

  it('accepts its own template', async () => {
    const file = csvTemplate().replace('instagram,facebook', 'instagram');
    const result = await preview(file, 'draft');
    expect(result).toMatchObject({ validCount: 2, errorCount: 0 });
    expect(result.rows[1]?.brief).toBe('Team photo at the office, natural light');
  });
});

describe('CSV brief column', () => {
  async function mappedColumns(headers: string) {
    const cells = headers.split(',').map((_, index) => (index === 0 ? FUTURE : 'x'));
    const result = await preview(`${headers}\n${cells.join(',')}\n`, 'draft');
    return result.mapped;
  }

  it.each([
    ['date,channels,brief,caption', { text: 'caption', brief: 'brief' }],
    ['date,channels,content brief,headline', { text: 'headline', brief: 'content brief' }],
    ['date,channels,text,Media Brief', { text: 'text', mediaUrl: null, brief: 'Media Brief' }],
    ['date,channels,text,media_brief,media_url', { mediaUrl: 'media_url', brief: 'media_brief' }],
    ['date,channels,text,Visual', { text: 'text', brief: 'Visual' }],
    ['date,channels,Visual description,copy', { text: 'copy', brief: 'Visual description' }],
    ['date,channels,text,visual url', { mediaUrl: 'visual url', brief: null }],
    // "description" is still the post text.
    ['date,channels,description,brief', { text: 'description', brief: 'brief' }],
    ['date,channels,description', { text: 'description', brief: null }],
  ])('maps %s', async (headers, expected) => {
    expect(await mappedColumns(headers)).toMatchObject(expected);
  });

  it('does not take a brief for the text when there is no text column', async () => {
    await expect(mappedColumns('date,channels,content brief')).rejects.toThrow('text column');
  });

  it('refuses a brief that is too long', async () => {
    const csv = `date,channels,text,brief\n${FUTURE},linkedin,Hello,${'x'.repeat(5001)}\n`;
    expect((await preview(csv, 'draft')).rows[0]?.errors).toEqual(['Brief is too long (max 5000)']);
  });
});

describe('CSV import', () => {
  it('saves drafts in internal review and queues nothing', async () => {
    const result = await create([createRow({ brief: ' A cup of tea ' })], 'draft');
    expect(result).toMatchObject({ mode: 'draft', created: 1, mediaFailed: 0 });
    expect(savedGroups()).toEqual([
      expect.objectContaining({
        organizationId: 'org-a',
        state: 'DRAFT',
        approvalStep: 'INTERNAL',
        description: 'A cup of tea',
      }),
    ]);
    expect(postRepository.findGroup).not.toHaveBeenCalled();
    expect(publishQueue.schedule).not.toHaveBeenCalled();
    expect(logAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'post.csv_import',
        metadata: expect.objectContaining({ mode: 'draft', created: 1 }),
      })
    );
  });

  it('schedules as before when no mode is sent', async () => {
    const result = await create([createRow({ channelIds: ['li'] })]);
    expect(result).toMatchObject({ mode: 'schedule', created: 1 });
    expect(savedGroups()[0]).toMatchObject({
      state: 'QUEUE',
      approvalStep: null,
      description: null,
    });
    expect(publishQueue.schedule).toHaveBeenCalledTimes(1);
    expect(logAudit).toHaveBeenCalledWith(
      expect.objectContaining({ metadata: expect.objectContaining({ mode: 'schedule' }) })
    );
  });

  describe('for a client who approves posts', () => {
    const LI_B = { ...LI, id: 'li-b', name: 'Other page', customerId: 'client-b' };
    const wide: ClientScope = { organizationId: 'org-a', customerIds: 'all' };
    const schedule = (rows: unknown[]) =>
      csvImportService.create(wide, csvImportCreateSchema.parse({ rows, mode: 'schedule' }));

    beforeEach(() => {
      mocked(prisma.socialCustomer.findMany).mockResolvedValue([
        { id: 'client-a', name: 'Brand A' },
      ]);
      mocked(integrationRepository.findManyByIds).mockImplementation(async (_org, ids: string[]) =>
        [LI, LI_B].filter((row) => ids.includes(row.id))
      );
    });

    it('sends their rows to them, alerts them once and schedules the others', async () => {
      const result = await schedule([
        createRow({ channelIds: ['li'] }),
        createRow({ rowIndex: 3, channelIds: ['li'] }),
        createRow({ rowIndex: 4, channelIds: ['li-b'] }),
      ]);
      expect(result).toMatchObject({ created: 3, sentToClient: 2 });
      expect(savedGroups()).toMatchObject([
        { state: 'DRAFT', approvalStep: 'CLIENT' },
        { state: 'DRAFT', approvalStep: 'CLIENT' },
        { state: 'QUEUE', approvalStep: null },
      ]);
      await vi.waitFor(() =>
        expect(portalApprovalAlertService.notifyClientApprovalNeeded).toHaveBeenCalledWith(
          'org-a',
          'client-a'
        )
      );
      expect(portalApprovalAlertService.notifyClientApprovalNeeded).toHaveBeenCalledTimes(1);
    });

    it('saves nothing when nobody could approve, or when a row mixes clients', async () => {
      await expect(schedule([createRow({ channelIds: ['li', 'li-b'] })])).rejects.toThrow(
        'Row 2: Brand A approves posts'
      );
      mocked(prisma.clientApprover.count).mockResolvedValueOnce(0);
      await expect(schedule([createRow({ channelIds: ['li'] })])).rejects.toThrow(
        'no active portal login'
      );
      expect(postRepository.createGroups).not.toHaveBeenCalled();
    });
  });

  it('still refuses to schedule what the channel cannot publish', async () => {
    await expect(create([createRow()])).rejects.toThrow('need at least one image or video');
    expect(postRepository.createGroups).not.toHaveBeenCalled();
  });

  it('refuses past dates and channels of another client for drafts too', async () => {
    await expect(
      create([createRow({ publishAt: '2020-01-05T05:30:00.000Z' })], 'draft')
    ).rejects.toThrow('Row 2: the date must be in the future');
    mocked(integrationRepository.findManyByIds).mockResolvedValueOnce([
      { ...IG, customerId: 'client-b' },
    ]);
    await expect(create([createRow()], 'draft')).rejects.toThrow('Not found');
    expect(postRepository.createGroups).not.toHaveBeenCalled();
  });

  it('settles the alt text of an added picture with the post', async () => {
    const file = { id: 'm1', url: '/a.jpg', type: 'image', format: 'post', alt: 'A mug' };
    mocked(mediaService.uploadFromUrl).mockResolvedValueOnce(file);
    await create([createRow({ mediaUrls: ['https://example.com/a.jpg'] })], 'draft');
    const media = [{ id: 'm1', alt: 'A mug', ownAlt: true }];
    expect(savedGroups()[0]).toMatchObject({ threads: [{ values: [{ media }] }] });
  });

  it('keeps a media link that cannot be added in the brief of the draft', async () => {
    const url = 'https://example.com/gone.jpg';
    mocked(mediaService.uploadFromUrl).mockRejectedValue(new Error('404'));
    const rows = [createRow({ mediaUrls: [url], brief: 'Blue mug' })];
    expect(await create(rows, 'draft')).toMatchObject({ created: 1, mediaFailed: 1 });
    expect(savedGroups()[0]).toMatchObject({
      description: `Blue mug\nMedia link: ${url}`,
      threads: [{ values: [{ media: [] }] }],
    });
    await expect(create(rows)).rejects.toThrow('404');
  });
});

describe('CSV media links', () => {
  it.each(['draft', 'schedule'])('refuses an internal address on import too (%s)', async (mode) => {
    const url = 'http://169.254.169.254/latest/meta-data.png';
    await expect(create([createRow({ mediaUrls: [url] })], mode)).rejects.toThrow(
      'Row 2: media URL host is not allowed'
    );
    expect(mediaService.uploadFromUrl).not.toHaveBeenCalled();
    expect(postRepository.createGroups).not.toHaveBeenCalled();
  });
});

describe('a CSV row with an open [HOLD]', () => {
  const csv = `date,time,channels,text\n${FUTURE},09:30,linkedin,[HOLD: price] Hello\n`;
  const row = createRow({ channelIds: ['li'], text: '[HOLD: price] Hello' });

  it('cannot be scheduled', async () => {
    expect((await preview(csv)).rows[0]).toMatchObject({
      valid: false,
      errors: ['Finish the [HOLD] part first'],
    });
    await expect(create([row])).rejects.toMatchObject({
      status: 400,
      message: 'Row 2: Finish the [HOLD] part first',
    });
    expect(postRepository.createGroups).not.toHaveBeenCalled();
  });

  it('can be imported as a draft', async () => {
    expect((await preview(csv, 'draft')).rows[0]).toMatchObject({ valid: true });
    await create([row], 'draft');
    expect(savedGroups()[0]).toMatchObject({ state: 'DRAFT', approvalStep: 'INTERNAL' });
  });
});
