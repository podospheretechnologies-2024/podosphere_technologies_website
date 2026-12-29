import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const web = vi.hoisted(() => vi.fn());
vi.mock('node:dns/promises', () => ({ lookup: vi.fn() }));
vi.mock('@/shared/server/request-at', () => ({ requestAt: web }));
vi.mock('@/shared/lib/prisma', () => ({ prisma: {} }));
vi.mock('@/modules/auth/server/session', () => ({ getCurrentUser: vi.fn() }));
vi.mock('@/shared/server/org-branding', () => ({ resolveOrgBranding: vi.fn().mockResolvedValue(null) }));
vi.mock('../media/media.service', () => ({ mediaService: { upload: vi.fn() } }));
vi.mock('./brand-kit.service', () => ({ brandKitService: { get: vi.fn() } }));
vi.mock('../media/template-renderer', async (original) => ({
  ...(await original<typeof import('../media/template-renderer')>()),
  renderBrandedTemplatePng: vi.fn().mockResolvedValue(Buffer.from('png')),
}));

import { lookup } from 'node:dns/promises';
import { emptyBrandKit } from '../../config/brand-kit';
import { renderBrandedTemplatePng } from '../media/template-renderer';
import { brandKitService } from './brand-kit.service';
import { brandedTemplateService } from './branded-template.service';


async function logoFor(logoUrl: string): Promise<string | null | undefined> {
  vi.mocked(brandKitService.get).mockResolvedValue({ ...emptyBrandKit(), brand_name: 'Acme', logo_url: logoUrl });
  await brandedTemplateService.render(
    { organizationId: 'org-a', customerIds: ['client-a'] },
    { templateId: 'quote-card', values: { quote: 'Hello' } }
  );
  return vi.mocked(renderBrandedTemplatePng).mock.lastCall?.[0].brand.logoDataUri;
}

function image(body: BodyInit, type = 'image/png') {
  return new Response(body, { headers: { 'content-type': type } });
}

describe('the logo of a branded template', () => {
  beforeEach(() => {
    vi.stubEnv('NODE_ENV', 'production');
    web.mockReset();
    vi.mocked(lookup).mockImplementation((async (host: string) => [
      { address: host === 'acme.in' ? '93.184.216.34' : '169.254.169.254', family: 4 },
    ]) as never);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('is downloaded from a public address', async () => {
    web.mockResolvedValue(image('logo'));
    expect(await logoFor('https://acme.in/logo.png')).toBe(
      `data:image/png;base64,${Buffer.from('logo').toString('base64')}`
    );
  });

  it('never comes from a private address, not even through a redirect', async () => {
    expect(await logoFor('http://metadata.test/logo.png')).toBeNull();
    expect(web).not.toHaveBeenCalled();
    web.mockResolvedValue(new Response(null, { status: 302, headers: { location: 'http://metadata.test/' } }));
    expect(await logoFor('https://acme.in/logo.png')).toBeNull();
    expect(web).toHaveBeenCalledTimes(1);
  });

  it('stops reading a file that is too large', async () => {
    let sent = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent += 1;
        controller.enqueue(new Uint8Array(1024 * 1024));
      },
    });
    web.mockResolvedValue(image(endless));
    expect(await logoFor('https://acme.in/logo.png')).toBeNull();
    expect(sent).toBeLessThan(6);
  });

  it('leaves out what is not an image or not an address', async () => {
    web.mockResolvedValue(image('<html>', 'text/html'));
    expect(await logoFor('https://acme.in/logo.png')).toBeNull();
    expect(await logoFor('logo.png')).toBeNull();
  });
});
