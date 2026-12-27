import { describe, expect, it } from 'vitest';
import { deleteChannelWarning } from './integrations.client';

describe('deleteChannelWarning', () => {
  it('says what is deleted and that Reconnect keeps it', () => {
    const text = deleteChannelWarning('My Page');
    expect(text).toContain('Delete My Page?');
    expect(text).toContain('posts, drafts and saved numbers are deleted for good');
    expect(text).toMatch(/Reconnect: that keeps everything/);
  });
});
