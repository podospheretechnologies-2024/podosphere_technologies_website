import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { PortalLeadsPage } from '../../server/portal/portal-leads.service';
import { PortalLeadsPanel } from './portal-leads-panel';

const html = (data: PortalLeadsPage) =>
  renderToStaticMarkup(createElement(PortalLeadsPanel, { data, canAct: true }));

it('shows the real totals, a way to call and to the rest of the leads', () => {
  const out = html({
    totals: { all: 130, byStage: { won: 21, new: 44 } },
    leads: [
      {
        id: 'a',
        source: 'WhatsApp ad',
        name: 'Ada',
        email: null,
        phone: '98765 43210',
        dial: '919876543210',
        stage: 'new',
        // Late in the evening in UTC: already the next day in India.
        createdAt: '2026-12-27T20:00:00.000Z',
      },
    ],
    next: 'cursor',
  });
  expect(out).toContain('href="tel:+919876543210"');
  expect(out).toContain('href="https://wa.me/919876543210"');
  expect(out).toContain('28 Dec 2026');
  expect(out).toContain('Load more');
  expect(out).toContain('1 of 130 shown');
  const tiles = [...out.matchAll(/aria-pressed[^>]*><span[^>]*>(\w+)<\/span><span[^>]*>(\d+)/g)];
  expect(tiles.map(([, label, count]) => `${label} ${count}`)).toEqual([
    'All 130',
    'New 44',
    'Contacted 0',
    'Qualified 0',
    'Won 21',
    'Lost 0',
  ]);
});

it('has nothing to load or to clear without leads', () => {
  const out = html({ totals: { all: 0, byStage: {} }, leads: [], next: null });
  expect(out).toContain('No leads yet');
  expect(out).not.toMatch(/Load more|Clear/);
});
