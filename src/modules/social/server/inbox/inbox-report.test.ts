import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/server/access', () => ({ getAccess: vi.fn() }));

const db = vi.hoisted(() => ({
  organization: { findUnique: vi.fn() },
  socialInboxMessage: { findMany: vi.fn() },
}));
vi.mock('@/shared/lib/prisma', () => ({ prisma: db }));

import {
  buildInboxReport,
  reportDays,
  type ReportMessage,
  type ReportThread,
} from './inbox-report';
import { inboxReport } from './inbox-report.service';

const INDIA = 'Asia/Kolkata';
const now = new Date('2026-12-26T09:00:00Z');
const days = reportDays(7, INDIA, now);

const thread = (partial: Partial<ReportThread> = {}): ReportThread => ({
  platform: 'instagram',
  kind: 'dm',
  status: 'open',
  hiddenAt: null,
  closedAt: null,
  customerId: 'client-1',
  customer: { name: 'Blue Lotus' },
  ...partial,
});

/** A message on 26 Dec at `time` (UTC). */
const message = (
  time: string,
  from: 'person' | 'team' | 'auto' | 'client',
  partial: Partial<ReportMessage> = {}
): ReportMessage => ({
  threadId: 'chat-1',
  direction: from === 'person' ? 'inbound' : 'outbound',
  kind: 'dm',
  sentBy: from === 'person' ? null : from,
  body: 'What is the price?',
  createdAt: new Date(`2026-12-26T${time}:00Z`),
  thread: thread(),
  ...partial,
});

const report = (...messages: ReportMessage[]) =>
  buildInboxReport(messages, { days, targetHours: 4 });

beforeEach(() => vi.resetAllMocks());

describe('buildInboxReport', () => {
  it('counts a question and the time to its answer', () => {
    const { total } = report(message('05:00', 'person'), message('05:25', 'team'));
    expect(total).toEqual({
      key: 'all',
      name: 'All',
      questions: 1,
      answeredByTeam: 1,
      answeredAuto: 0,
      waiting: 0,
      medianMinutes: 25,
      withinTargetPercent: 100,
    });
  });

  it('counts from the first of several messages', () => {
    const { total } = report(
      message('05:00', 'person'),
      message('05:20', 'person'),
      message('05:30', 'team'),
      message('05:31', 'team')
    );
    expect(total).toMatchObject({ questions: 1, answeredByTeam: 1, medianMinutes: 30 });
  });

  it('keeps an automatic answer apart, also when a person writes after it', () => {
    const { total } = report(
      message('05:00', 'person'),
      message('05:01', 'auto'),
      message('06:00', 'team')
    );
    expect(total).toMatchObject({
      questions: 1,
      answeredAuto: 1,
      answeredByTeam: 0,
      medianMinutes: null,
      withinTargetPercent: null,
    });
  });

  it('counts an answer from the client portal or from before senders were stored as the team’s', () => {
    const { total } = report(
      message('05:00', 'person'),
      message('05:10', 'client'),
      message('06:00', 'person'),
      message('06:10', 'team', { sentBy: null })
    );
    expect(total.answeredByTeam).toBe(2);
  });

  it('starts nothing for a comment that needs no answer, also on old rows without a kind', () => {
    const comment = { body: '🔥🔥', kind: 'comment' };
    const old = { body: 'nice', kind: null, thread: thread({ kind: 'comment' }) };
    expect(report(message('05:00', 'person', comment)).total.questions).toBe(0);
    expect(report(message('05:00', 'person', old)).total.questions).toBe(0);
    expect(report(message('05:00', 'person', { ...comment, kind: 'dm' })).total.questions).toBe(1);
  });

  it('says who still waits, but not in closed, hidden or deleted chats', () => {
    const waiting = (partial: Partial<ReportThread>) =>
      report(message('05:00', 'person', { thread: thread(partial) })).total;
    expect(waiting({}).waiting).toBe(1);
    expect(waiting({ status: 'closed' })).toMatchObject({ questions: 1, waiting: 0 });
    expect(waiting({ hiddenAt: now }).waiting).toBe(0);
    expect(waiting({ closedAt: now }).waiting).toBe(0);
  });

  it('takes the middle of an even number of answers and the share inside the target', () => {
    const { total } = report(
      message('01:00', 'person'),
      message('01:10', 'team'),
      message('02:00', 'person', { threadId: 'chat-2' }),
      message('02:10', 'person'),
      message('02:30', 'team', { threadId: 'chat-2' }),
      message('03:10', 'team'),
      message('03:20', 'person'),
      message('08:20', 'team')
    );
    expect(total).toMatchObject({ answeredByTeam: 4, medianMinutes: 45, withinTargetPercent: 75 });
  });

  it('splits by client and platform, busiest first', () => {
    const { byClient, byPlatform } = report(
      message('05:00', 'person', {
        threadId: 'a',
        thread: thread({ customerId: null, customer: null }),
      }),
      message('05:01', 'person', { threadId: 'b', thread: thread({ platform: 'website' }) }),
      message('05:02', 'person', { threadId: 'c' })
    );
    expect(byClient.map(({ key, name, questions }) => [key, name, questions])).toEqual([
      ['client-1', 'Blue Lotus', 2],
      ['unassigned', 'No client', 1],
    ]);
    expect(byPlatform.map(({ name, questions }) => [name, questions])).toEqual([
      ['Instagram', 2],
      ['Website', 1],
    ]);
  });

  it('splits days at midnight in India and shows quiet days as zero', () => {
    const at = (iso: string) => ({ createdAt: new Date(iso) });
    const { byDay } = report(
      message('00:00', 'person', at('2026-12-25T18:29:00Z')),
      message('00:00', 'team', at('2026-12-25T18:31:00Z')),
      message('00:00', 'person', at('2026-12-25T18:32:00Z'))
    );
    expect(byDay).toHaveLength(7);
    expect(byDay[0]).toEqual({ date: '2026-12-20', questions: 0, answeredByTeam: 0 });
    expect(byDay.slice(-2)).toEqual([
      { date: '2026-12-25', questions: 1, answeredByTeam: 1 },
      { date: '2026-12-26', questions: 1, answeredByTeam: 0 },
    ]);
  });
});

describe('inboxReport', () => {
  const scope = { organizationId: 'org-1', customerIds: ['client-1'] };

  it('reads only the messages of the scope, from the first day’s midnight', async () => {
    db.organization.findUnique.mockResolvedValue({ timeZone: INDIA });
    db.socialInboxMessage.findMany.mockResolvedValue([
      message('05:25', 'team'),
      message('05:00', 'person'),
    ]);
    const result = await inboxReport(scope, 7, now);
    expect(db.socialInboxMessage.findMany.mock.calls[0][0].where).toEqual({
      createdAt: { gte: new Date('2026-12-19T18:30:00Z'), lte: now },
      thread: { AND: [{ organizationId: 'org-1', customerId: { in: ['client-1'] } }] },
    });
    expect(result).toMatchObject({ days: 7, targetHours: 4, partial: false });
    expect(result.total.medianMinutes).toBe(25);
  });

  it('says when there were more messages than it reads', async () => {
    db.organization.findUnique.mockResolvedValue(null);
    db.socialInboxMessage.findMany.mockResolvedValue(
      Array.from({ length: 20_001 }, () => message('05:00', 'person'))
    );
    expect((await inboxReport(scope, 30, now)).partial).toBe(true);
  });
});
