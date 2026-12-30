import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { LiveCallState } from '../../lib/calls/call-client';
import { CheckList } from '../whatsapp/calls-card';
import { LiveCallCard, RingCard } from './call-cards';

const nothing = () => undefined;

it('a ringing call says who it is, for which client, and what declining does', () => {
  const ring = { id: '1', name: 'Cora', clientName: 'Bakery', startedAt: '2026-01-01T00:00:00Z' };
  const card = (busy: boolean) =>
    renderToStaticMarkup(
      createElement(RingCard, {
        ring,
        busy,
        onAnswer: nothing,
        onDecline: nothing,
        onReject: nothing,
      })
    );
  expect(card(false)).toContain('aria-label="WhatsApp call from Cora"');
  expect(card(false)).toContain('Bakery');
  expect(card(false)).toContain('your screen only');
  expect(card(false)).not.toContain('disabled=""');
  expect(card(true)).toContain('End your call first');
  expect(card(true)).toContain('disabled=""');
});

describe('the call you are in', () => {
  const live: LiveCallState = {
    id: '1',
    name: 'Cora',
    clientName: null,
    phase: 'talking',
    talkingSince: 1_000,
    muted: false,
    note: null,
  };
  const card = (partial: Partial<LiveCallState>) =>
    renderToStaticMarkup(
      createElement(LiveCallCard, {
        call: { ...live, ...partial },
        now: 66_500,
        onMute: nothing,
        onHangUp: nothing,
        onClose: nothing,
      })
    );

  it('shows how long, and that they cannot hear you', () => {
    expect(card({})).toContain('1:05');
    expect(card({ muted: true })).toContain('they can’t hear you');
    expect(card({ phase: 'connecting', talkingSince: null })).toContain('Connecting');
  });

  it('says why it is over', () => {
    const over = card({ phase: 'over', note: 'The caller hung up.' });
    expect(over).toContain('The caller hung up.');
    expect(over).not.toContain('Hang up"');
  });
});

it('the check of a number says for each line how it stands, not only with a colour', () => {
  const lines = [
    { state: 'ok' as const, text: 'Good.' },
    { state: 'problem' as const, text: 'Too low.' },
  ];
  const list = renderToStaticMarkup(createElement(CheckList, { lines }));
  expect(list).toContain('Fine: </span>Good.');
  expect(list).toContain('To do: </span>Too low.');
});

// Answering needs the microphone, and one header can switch it off for the whole site.
it.each(['next.config.ts', 'src/proxy.ts'])('%s does not switch the microphone off', (file) => {
  const root = path.resolve(import.meta.dirname, '../../../../..');
  expect(readFileSync(path.join(root, file), 'utf8')).not.toMatch(/microphone=\(\)/);
});
