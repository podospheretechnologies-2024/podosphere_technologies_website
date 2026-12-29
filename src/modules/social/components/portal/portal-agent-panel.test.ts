import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PortalAgentPanel } from './portal-agent-panel';

const render = (configured: boolean) =>
  renderToStaticMarkup(
    createElement(PortalAgentPanel, {
      configured,
      provider: {
        configured,
        provider: configured ? 'gemini' : null,
        model: null,
        keyLast4: configured ? '1234' : null,
      },
      initialThreads: [
        { id: 'old', title: 'Old chat', createdAt: '2026-12-01', updatedAt: '2026-12-01' },
      ],
      canAct: true,
    })
  );

describe('PortalAgentPanel', () => {
  it('starts a new chat: no old one is selected, so a question is not added to it', () => {
    const out = render(true);
    expect(out).toContain('Old chat');
    // "Send" is for a chat that is open.
    expect(out).toContain('>Ask agent</button>');
  });

  it('does not claim that the key is only the client’s', () => {
    expect(render(true)).toContain('key saved for your brand');
    const setup = render(false);
    expect(setup).toContain('Ask your team to switch it on');
    expect(setup).toContain('so do your team’s AI tools');
    expect(setup).not.toMatch(/never used/);
  });
});
