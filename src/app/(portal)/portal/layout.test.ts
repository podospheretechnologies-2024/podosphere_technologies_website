import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({ current: null as null | { agencyPreview?: boolean } }));
vi.mock('@/shared/server/portal-session', () => ({
  getPortalSessionOrNull: async () => session.current,
}));

import { SignedOutNoticeView } from '@/modules/social/components/portal/signed-out-notice';
import { apiFetch, SIGNED_OUT_EVENT } from '@/shared/lib/fetcher';
import PortalRouteLayout from './layout';

afterEach(() => vi.unstubAllGlobals());

const page = async () => renderToStaticMarkup(await PortalRouteLayout({ children: 'The page' }));

describe('portal layout', () => {
  it('says that it is a preview to the team, and nothing to the client', async () => {
    session.current = { agencyPreview: true };
    expect(await page()).toMatch(/Team preview.*The page/);
    session.current = {};
    expect(await page()).toBe('The page');
    session.current = null;
    expect(await page()).toBe('The page');
  });
});

describe('login ended while a page is open', () => {
  async function answer(body: object) {
    const dispatchEvent = vi.fn();
    vi.stubGlobal('window', { dispatchEvent });
    vi.stubGlobal('fetch', async () => Response.json(body, { status: 401 }));
    await expect(apiFetch('/api/portal/chat')).rejects.toMatchObject({ status: 401 });
    return dispatchEvent.mock.calls.map(([event]) => event as CustomEvent<string>);
  }

  it('is told to the page, but another 401 is not', async () => {
    const [event] = await answer({ error: 'Please sign in again.', signedOut: true });
    expect(event).toMatchObject({ type: SIGNED_OUT_EVENT, detail: 'Please sign in again.' });
    expect(await answer({ error: 'Current password is incorrect' })).toEqual([]);
  });

  it('gives a way back to the same page', () => {
    const href = '/login?next=%2Fportal%2Fchat';
    const out = renderToStaticMarkup(
      SignedOutNoticeView({ message: 'Please sign in again.', href })
    );
    expect(out).toContain(`href="${href}"`);
    expect(out).toContain('Please sign in again.');
  });
});
