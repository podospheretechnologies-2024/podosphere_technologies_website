import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { PortalWhatsAppSummary } from '../../server/portal/portal-whatsapp.service';
import { PortalWhatsAppPanel } from './portal-whatsapp-panel';

const summary: PortalWhatsAppSummary = {
  connected: true,
  number: null,
  stats30d: { sent: null, delivered: null, replied: 3 },
  leadsMessaged: 0,
  replies: 0,
  broadcastsSent: 0,
  dailyCap: 50,
  sendsUsedToday: 0,
  broadcastNeedsApproval: true,
  orderFlows: null,
  timeZone: 'Asia/Kolkata',
  updatedAt: null,
};

it('says what did not load, and what to do without a number', () => {
  const out = renderToStaticMarkup(createElement(PortalWhatsAppPanel, { data: summary }));
  expect(out.match(/>—</g)).toHaveLength(2);
  expect(out).toContain('Could not load these numbers.');
  expect(out).toContain('Ask your team to connect your WhatsApp number.');
  expect(out).not.toMatch(/App Review|Connect WhatsApp/);
});
