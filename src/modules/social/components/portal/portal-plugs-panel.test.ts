import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { PortalPlugAutoReply } from '../../server/portal/portal-plugs.service';
import { PortalPlugsPanel } from './portal-plugs-panel';

function rule(extra: Partial<PortalPlugAutoReply>): PortalPlugAutoReply {
  return {
    id: 'r1',
    name: 'Prices',
    matchType: 'keyword',
    pattern: 'price',
    caseSensitive: false,
    replyType: 'text',
    replyText: 'Our price list: from 500 rupees.',
    templateName: null,
    templateLanguage: null,
    businessHoursEnabled: false,
    businessHoursStart: null,
    businessHoursEnd: null,
    businessHoursTimezone: null,
    priority: 1,
    active: true,
    ...extra,
  };
}
const panel = (extra: Partial<PortalPlugAutoReply> = {}) =>
  renderToStaticMarkup(
    createElement(PortalPlugsPanel, { data: { autoReplies: [rule(extra)], autoPosts: [] } })
  );

describe('PortalPlugsPanel', () => {
  it('says what someone writes and what is answered', () => {
    const out = panel();
    expect(out).toContain('A message with “price” in it');
    expect(out).toContain('Our price list: from 500 rupees.');
  });

  it('shows no code, and names a ready message', () => {
    const out = panel({
      matchType: 'regex',
      pattern: '^order\\s+[0-9]+',
      replyType: 'template',
      replyText: null,
      templateName: 'order_update',
    });
    expect(out).not.toMatch(/regex|template|\[0-9\]/i);
    expect(out).toContain('called “order update”');
  });
});
