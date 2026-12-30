import { afterEach, describe, expect, it, vi } from 'vitest';
import { keepInLibrary } from './post-helper.client';

const fetchMock = vi.fn();
vi.stubGlobal('fetch', fetchMock);
afterEach(() => fetchMock.mockReset());

describe('keepInLibrary', () => {
  it('saves the text on the picture of this client', async () => {
    fetchMock.mockResolvedValue(Response.json({}));
    await keepInLibrary('client a', 'm1', 'A vase');
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/social/media/m1?client=client%20a',
      expect.objectContaining({ method: 'PATCH', body: '{"alt":"A vase"}' })
    );
  });

  it('says that the post has the text when the library does not take it', async () => {
    fetchMock.mockResolvedValue(Response.json({ error: 'Not allowed.' }, { status: 403 }));
    await expect(keepInLibrary('a', 'm1', 'A vase')).rejects.toThrow(
      'The text is in this post, but it was not saved in the media library. Not allowed.'
    );
  });
});
