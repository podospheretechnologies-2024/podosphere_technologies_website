import { describe, expect, it } from 'vitest';
import { deletePostQuestion } from './posts.client';

const instagram = { name: 'Shop', providerName: 'Instagram' };
const facebook = { name: 'Shop', providerName: 'Facebook' };

describe('deletePostQuestion', () => {
  it('names every channel the post is removed from', () => {
    expect(deletePostQuestion([instagram, facebook])).toBe(
      'Delete this post? It is removed from all 2 channels: Shop (Instagram), Shop (Facebook).'
    );
  });

  it('names the only channel', () => {
    expect(deletePostQuestion([instagram])).toBe('Delete this post for Shop (Instagram)?');
  });
});
