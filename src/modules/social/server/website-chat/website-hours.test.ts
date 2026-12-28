import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/prisma', () => ({ prisma: {} }));

import { toAutoSettings } from '../inbox/inbox-auto.repository';
import { openingHours } from './website-hours';

const settings = toAutoSettings(null);
const text = (over: object) => openingHours({ ...settings, ...over }, new Date()).hoursText;

describe('openingHours', () => {
  it('says the days and times in words', () => {
    expect(text({})).toBe('Mon to Sat, 10:00 to 19:00 (India time)');
    expect(text({ hoursDays: [0, 1, 2, 3, 4, 5, 6] })).toMatch(/^Every day, /);
    expect(text({ hoursDays: [] })).toMatch(/^Every day, /);
    expect(text({ hoursDays: [6, 0, 1, 2, 3] })).toMatch(/^Mon to Wed, Sat, Sun, /);
    expect(text({ hoursStart: '00:00', hoursEnd: '00:00' })).toBe(
      'Mon to Sat, all day (India time)'
    );
    expect(text({ hoursTimezone: 'Asia/Dubai' })).toMatch(/\(Asia\/Dubai\)$/);
  });

  it('knows whether the team is there', () => {
    const at = (time: string) => openingHours(settings, new Date(time)).open;
    expect(at('2026-12-26T06:00:00Z')).toBe(true); // Saturday 11:30 in India
    expect(at('2026-12-26T15:00:00Z')).toBe(false);
    expect(at('2026-12-27T06:00:00Z')).toBe(false); // Sunday
  });
});
