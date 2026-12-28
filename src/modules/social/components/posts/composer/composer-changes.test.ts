import { describe, expect, it, vi } from 'vitest';
import { composerChanged, mayCloseComposer, type ComposerContent } from './composer-changes';

const item = (content: string) => ({ key: Math.random().toString(), content, media: [], delay: 0 });
const post = (extra: Partial<ComposerContent> = {}): ComposerContent => ({
  selectedIds: ['ig', 'fb'],
  items: [item('')],
  tagIds: [],
  firstComment: '',
  options: {},
  recurrence: null,
  date: '2027-01-08T10:30',
  ...extra,
});

describe('composerChanged', () => {
  it('is false for a post nobody touched', () => {
    expect(composerChanged(post(), post({ selectedIds: ['fb', 'ig'] }), null)).toBe(false);
  });

  it.each<[string, Partial<ComposerContent>]>([
    ['text', { items: [item('Winter sale')] }],
    ['a second post', { items: [item(''), item('')] }],
    ['the first comment', { firstComment: '#winter' }],
    ['a channel option', { options: { ig: { title: 'Winter' } as never } }],
    ['an alt text', { altTexts: { a: 'A vase' } }],
    ['the channels', { selectedIds: ['ig'] }],
    ['the date', { date: '2027-01-09T10:30' }],
  ])('is true after a change of %s', (_, change) => {
    expect(composerChanged(post(), post(change), null)).toBe(true);
  });

  it('does not count text the app filled in, until someone edits it', () => {
    const filled = post({ items: [item('From the sheet')] });
    expect(composerChanged(post(), filled, 'From the sheet')).toBe(false);
    const edited = post({ items: [item('From the sheet, longer')] });
    expect(composerChanged(post(), edited, 'From the sheet')).toBe(true);
  });
});

describe('mayCloseComposer', () => {
  it('stays open without a question while saving, and asks again after a failed save', () => {
    const ask = vi.fn().mockReturnValue(true);
    expect(mayCloseComposer({ saving: true, changed: true }, ask)).toBe(false);
    expect(mayCloseComposer({ saving: true, changed: false }, ask)).toBe(false);
    expect(ask).not.toHaveBeenCalled();
    expect(mayCloseComposer({ saving: false, changed: true }, ask)).toBe(true);
    ask.mockReturnValue(false);
    expect(mayCloseComposer({ saving: false, changed: true }, ask)).toBe(false);
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it('closes without a question when nothing changed', () => {
    expect(mayCloseComposer({ saving: false, changed: false }, () => false)).toBe(true);
  });
});
