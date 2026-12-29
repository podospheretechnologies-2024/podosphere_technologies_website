import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { PortalInboxPanel } from './portal-inbox-panel';

it('writes the time in the workspace’s zone, so the server and the phone agree', () => {
  const thread = {
    id: 'a',
    platform: 'instagram',
    kind: 'dm' as const,
    contactName: 'Asha',
    preview: 'Price?',
    unreadCount: 1,
    lastMessageAt: '2026-12-28T13:31:00.000Z',
    awaitingReply: true,
    closed: false,
  };
  const out = renderToStaticMarkup(
    createElement(PortalInboxPanel, {
      data: {
        threads: [thread, { ...thread, id: 'b', awaitingReply: false, closed: true }],
        counts: { all: 140, waiting: 1, closed: 1 },
        timeZone: 'Asia/Kolkata',
      },
    })
  );
  expect(out).toContain('Mon 28 Dec, 7:01 pm');
  expect(out).toContain('Waiting 1');
  expect(out.match(/Waiting for a reply/g)).toHaveLength(1);
  expect(out).toContain('>Closed</span>');
  expect(out).toContain('The newest 2 of 140 are shown.');
});
