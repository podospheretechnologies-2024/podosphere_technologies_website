import { describe, expect, it } from 'vitest';
import type { ApprovalReminderSettings } from '../../types/client';
import { lastReminderText, nextReminderText } from './approval-reminder-control';

const settings = (extra: Partial<ApprovalReminderSettings> = {}): ApprovalReminderSettings => ({
  enabled: true,
  waiting: 2,
  nextAt: '2026-12-27T04:30:00.000Z',
  problem: null,
  email: true,
  chat: true,
  last: { at: '2026-12-26T04:35:00.000Z', emails: 2, chat: true, status: 'sent' },
  timeZone: 'Asia/Kolkata',
  preview: {
    example: false,
    to: [],
    subject: '',
    body: '',
    signInNote: null,
    button: '',
    chatSender: '',
    chat: '',
  },
  ...extra,
});

describe('approval reminder on the portal control page', () => {
  it('says when the last one went out, and how', () => {
    expect(lastReminderText(settings())).toBe(
      'Last reminder: Sat 26 Dec, 10:05 am, by email and chat'
    );
    const last = { ...settings().last!, chat: false };
    expect(lastReminderText(settings({ last }))).toMatch(/by email$/);
    expect(lastReminderText(settings({ last: { ...last, status: 'failed' } }))).toContain(
      'could not be sent'
    );
    expect(lastReminderText(settings({ last: null }))).toBe('No reminder has gone out yet.');
  });

  it('says when the next one goes out', () => {
    expect(nextReminderText(settings())).toBe(
      'Next reminder: at the first hourly check (10 am to 7 pm) after Sun 27 Dec, 10:00 am, if posts still wait then.'
    );
    expect(nextReminderText(settings({ enabled: false }))).toContain('Turned on now');
    expect(nextReminderText(settings({ waiting: 0, nextAt: null }))).toContain('nothing goes out');
    expect(nextReminderText(settings({ nextAt: null }))).toContain('reminded 3 times');
  });
});
