import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PortalRequestPostForm, PortalRequestSent } from './portal-request-post-form';
import { PortalRequestsPanel } from './portal-requests-panel';

const request = (id: string, status: string, createdAt = '2026-12-28T06:00:00.000Z') => ({
  id,
  type: 'post',
  title: `Reel ${id}`,
  detail: null,
  status,
  reply: null,
  createdAt,
});
const panel = (initialRequests: ReturnType<typeof request>[]) =>
  renderToStaticMarkup(createElement(PortalRequestsPanel, { initialRequests }));

describe('requests of a client', () => {
  it('writes the day as it is in India, the same on the server and on every phone', () => {
    // Already the 28th in India.
    expect(panel([request('1', 'open', '2026-12-27T20:00:00.000Z')])).toContain('28 Dec 2026');
  });

  it('offers a filter only when there is something to choose', () => {
    expect(panel([request('1', 'open'), request('2', 'open')])).not.toContain('aria-pressed');
    const out = panel([request('1', 'done'), request('2', 'open'), request('3', 'done')]);
    const chips = [...out.matchAll(/aria-pressed="(\w+)"[^>]*>([^<]*)</g)].map(
      ([, pressed, text]) => `${text} ${pressed}`
    );
    expect(chips).toEqual(['All (3) true', 'Open (1) false', 'Done (2) false']);
  });
});

describe('asking for a post', () => {
  it('offers no day before today', () => {
    const out = renderToStaticMarkup(createElement(PortalRequestPostForm, { today: '2026-12-28' }));
    expect(out).toContain('min="2026-12-28"');
    expect(out).not.toMatch(/Brief|CTA/);
  });

  it('says where the answer comes, and names Requests only when that tab is open', () => {
    const sent = (requestsHref?: string) =>
      renderToStaticMarkup(createElement(PortalRequestSent, { requestsHref }));
    expect(sent('/portal/requests')).toContain('href="/portal/requests"');
    expect(sent()).not.toContain('Requests');
  });
});
