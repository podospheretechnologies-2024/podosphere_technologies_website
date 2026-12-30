import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const role = vi.hoisted(() => ({ canManageCampaigns: false }));
vi.mock('../shell/workspace-role-context', () => ({ useWorkspaceRole: () => role }));

import type { WhatsAppCallItem } from '../../types/whatsapp-calls';
import { CallOptions } from '../whatsapp/calls-card';
import { CallBubble } from './call-bubble';

const call: WhatsAppCallItem = {
  id: 'call-1',
  direction: 'inbound',
  status: 'ended',
  startedAt: '2026-01-01T10:00:00Z',
  durationSec: 42,
  person: 'Mia',
  recording: null,
  transcript: null,
  summary: null,
};
const bubble = (change: Partial<WhatsAppCallItem> = {}) =>
  renderToStaticMarkup(
    createElement(CallBubble, { call: { ...call, ...change }, onDeleted: () => undefined })
  );

describe('a call in the chat', () => {
  beforeEach(() => {
    role.canManageCampaigns = false;
  });

  it('is one line when nothing was kept', () => {
    const html = bubble();
    expect(html).toContain('Mia');
    for (const part of ['<audio', '<details', 'Summary', 'Remove', 'comes in']) {
      expect(html).not.toContain(part);
    }
  });

  it('has a player, the text and the summary, marked as made by AI', () => {
    const html = bubble({
      recording: 'stored',
      transcript: 'stored',
      summary: { summary: 'Wants <b>red</b>.', nextSteps: ['Send the price'] },
    });
    expect(html).toContain('src="/api/social/calls/call-1/recording"');
    expect(html).toContain('What was said');
    expect(html).toContain('Summary by AI');
    expect(html).toContain('Wants &lt;b&gt;red&lt;/b&gt;.');
    expect(html).toContain('Send the price');
    expect(html).not.toContain('Remove what was kept');
    role.canManageCampaigns = true;
    expect(bubble({ recording: 'stored' })).toContain('Remove what was kept');
  });

  it('says what is still to come, or gone', () => {
    expect(bubble({ recording: 'pending' })).toContain('The recording comes in a few minutes.');
    expect(bubble({ recording: 'failed' })).toContain('could not be fetched');
    expect(bubble({ transcript: 'deleted' })).toContain('The transcript was removed.');
    // Nobody talked, so there is nothing to wait for.
    expect(bubble({ status: 'missed', recording: 'pending' })).not.toContain('comes in');
  });
});

describe('the settings of a number', () => {
  const options = (change: object) =>
    renderToStaticMarkup(
      createElement(CallOptions, {
        settings: {
          outbound: false,
          record: false,
          transcribe: false,
          summarize: false,
          purpose: 'to help you',
          language: 'en',
          keepDays: 90,
          ...change,
        },
        disabled: false,
        onChange: () => undefined,
      })
    );

  it('ask for the reason only when something is kept, and the summary needs the text', () => {
    const off = options({});
    expect(off).not.toContain('checked=""');
    expect(off).toContain('Switch on “Write down what was said” first.');
    expect(off).not.toContain('Why you keep calls');
    const on = options({ record: true, transcribe: true, keepDays: 45 });
    expect(on).toContain('Why you keep calls');
    expect(on).toContain('45 days');
  });
});
