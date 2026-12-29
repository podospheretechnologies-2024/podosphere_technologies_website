import { expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/prisma', () => ({ prisma: {} }));

import { reelUsd, versionUsd } from './cost';

it('says what a reel costs about, by its length', () => {
  const model = 'gemini-3-flash-preview';
  // 30 s, two pictures a second: 17,760 + 1,500 tokens in, 6,000 out.
  expect(reelUsd(model, 30)).toBeCloseTo((19_260 * 0.5 + 6_000 * 3) / 1_000_000, 6);
  expect(reelUsd(model, 180)).toBeLessThan(0.06);
  // The adapter asks another model under this name, and that one has to be paid.
  expect(reelUsd('gemini-2.5-flash', 30)).toBe(reelUsd(model, 30));
  expect(versionUsd(model)).toBeCloseTo((5_000 * 0.5 + 4_000 * 3) / 1_000_000, 6);
});
