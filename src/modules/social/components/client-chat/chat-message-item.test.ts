import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ChatMessage } from '../../types/client-chat';
import { ChatMessageItem } from './chat-message-item';

const html = (message: Partial<ChatMessage>) =>
  renderToStaticMarkup(
    createElement(ChatMessageItem, {
      own: false,
      message: {
        id: '1',
        from: 'CLIENT',
        senderName: '<b>Asha</b>',
        text: '',
        files: [],
        about: null,
        createdAt: '2026-12-26T10:00:00.000Z',
        ...message,
      },
    })
  );

describe('ChatMessageItem', () => {
  it('escapes text and names', () => {
    const out = html({ text: '<img src=x onerror=alert(1)>', about: { kind: 'post', label: '<i>x</i>' } });
    expect(out).not.toMatch(/<img|<b>|<i>/);
    expect(out).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });

  it('links only http(s), in a new tab without opener', () => {
    const out = html({ text: 'https://a.test javascript:alert(1)' });
    expect(out.match(/<a /g)).toHaveLength(1);
    expect(out).toContain('href="https://a.test"');
    expect(out).toContain('rel="noopener noreferrer nofollow"');
  });

  it('does not show a file with an unsafe address', () => {
    const file = { name: 'a.pdf', mimeType: 'application/pdf', size: 1 };
    expect(html({ files: [{ ...file, url: 'javascript:alert(1)' }] })).not.toContain('<a ');
    expect(html({ files: [{ ...file, url: '/api/social/media/files/a.pdf' }] })).toContain('<a ');
  });
});
