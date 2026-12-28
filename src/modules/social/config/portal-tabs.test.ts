import { describe, expect, it } from 'vitest';
import { getPortalTab, phoneBarTabs } from './portal-tabs';

describe('the bottom bar of the client portal', () => {
  it('has what a client needs most, in a fixed order', () => {
    expect(
      phoneBarTabs(['overview', 'content', 'agent', 'analytics', 'requests', 'chat', 'leads'])
    ).toEqual(['overview', 'content', 'chat', 'leads']);
    expect(phoneBarTabs(['inbox', 'requests', 'content'])).toEqual([
      'content',
      'requests',
      'inbox',
    ]);
  });

  it('fills gaps with the other tabs in the order of the menu', () => {
    expect(phoneBarTabs(['reports', 'analytics', 'overview'])).toEqual([
      'overview',
      'reports',
      'analytics',
    ]);
  });
});

it('plain names are for the client only', () => {
  const names = (['agent', 'plugs', 'channels'] as const).map((id) => {
    const { label, clientLabel } = getPortalTab(id)!;
    return `${label}: ${clientLabel}`;
  });
  expect(names).toEqual([
    'Agent: Ask AI',
    'Plugs: Auto replies',
    'Integrations: Connected accounts',
  ]);
});
