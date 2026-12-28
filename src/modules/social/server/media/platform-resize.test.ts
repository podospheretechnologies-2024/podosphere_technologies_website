import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { readImageDimensions } from './platform-resize';

describe('readImageDimensions', () => {
  const picture = () =>
    sharp({ create: { width: 40, height: 30, channels: 3, background: 'red' } }).jpeg();

  it('gives the size as people see it, also for a photo a phone stored turned', async () => {
    expect(await readImageDimensions(await picture().toBuffer())).toEqual({
      width: 40,
      height: 30,
    });
    const turned = await picture().withMetadata({ orientation: 6 }).toBuffer();
    expect(await readImageDimensions(turned)).toEqual({ width: 30, height: 40 });
    expect(await readImageDimensions(Buffer.from('nope'))).toBeNull();
  });
});
