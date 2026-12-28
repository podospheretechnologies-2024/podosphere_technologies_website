import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ChannelItem } from '../../../types/integration';
import { ChannelOptionsArea } from './channel-options';

const channel = (id: string, providerIdentifier: string): ChannelItem => ({
  id,
  providerIdentifier,
  providerName: providerIdentifier,
  name: `Channel ${id}`,
  username: null,
  picture: null,
  disabled: false,
  refreshNeeded: false,
  inBetweenSteps: false,
  customer: null,
  clientApproval: false,
  createdAt: '2026-12-26T10:00:00.000Z',
});

const html = (channels: ChannelItem[]) =>
  renderToStaticMarkup(
    createElement(ChannelOptionsArea, {
      channels,
      value: { a: { youtube: { title: 'Film of A' } } },
      onChange: () => {},
      media: [],
      disabled: false,
    })
  );

describe('ChannelOptionsArea', () => {
  it('shows fields only for channels that have options, each with its own value', () => {
    expect(html([channel('ig', 'instagram'), channel('g', 'google-business')])).toBe('');
    const out = html([
      channel('ig', 'instagram'),
      channel('a', 'youtube'),
      channel('b', 'youtube'),
    ]);
    expect(out).not.toContain('Channel ig');
    expect(out.match(/Video title/g)).toHaveLength(2);
    expect(out.match(/value="Film of A"/g)).toHaveLength(1);
  });
});
