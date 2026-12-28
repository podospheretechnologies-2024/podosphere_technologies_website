import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { bindSetChannelsFromProviders, buildIntegrationIdMap } from './client-template.remap';

const channel = (id: string, providerIdentifier: string) => ({ id, providerIdentifier });

describe('a template with a LinkedIn profile and a LinkedIn page', () => {
  const target = [channel('new-page', 'linkedin-page'), channel('new-profile', 'linkedin')];

  it('gives each its own kind, whatever the order', () => {
    const source = [channel('profile', 'linkedin'), channel('page', 'linkedin-page')];
    expect(Object.fromEntries(buildIntegrationIdMap(source, target))).toEqual({
      profile: 'new-profile',
      page: 'new-page',
    });
    const content = { channelProviders: ['linkedin', 'linkedin-page'] };
    expect(bindSetChannelsFromProviders(content, target).integrationIds).toEqual([
      'new-profile',
      'new-page',
    ]);
  });

  it('never puts a page in the place of a profile', () => {
    const map = buildIntegrationIdMap([channel('profile', 'linkedin')], [target[0]]);
    expect(map.size).toBe(0);
  });
});
