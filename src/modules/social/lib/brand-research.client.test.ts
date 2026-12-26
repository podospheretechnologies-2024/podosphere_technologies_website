import { afterEach, describe, expect, it, vi } from 'vitest';
import { emptyBrandKit } from '../config/brand-kit';
import type { BrandSuggestion } from '../types/brand-research';
import { buildReview, hasSegment, researchBrand, tickedValues, toggleSegment } from './brand-research.client';

const suggest = (item: Pick<BrandSuggestion, 'field' | 'value'> & Partial<BrandSuggestion>): BrandSuggestion => ({
  confidence: 'high',
  source: 'website: /',
  warning: null,
  ...item,
});

describe('reviewing suggestions', () => {
  const kit = { ...emptyBrandKit(), brand_name: 'Acme' };
  const rows = buildReview(
    [
      suggest({ field: 'brand_name', value: 'ACME Foods' }),
      suggest({ field: 'audience', value: ' Cafe owners ' }),
      suggest({ field: 'languages', value: '' }),
      suggest({ field: 'what_we_sell', value: '500+ teas', warning: 'Check first' }),
    ],
    kit
  );
  const ticked = (field: string) => rows.find((row) => row.field === field)?.ticked;

  it('ticks only what fills an empty field and needs no check', () => {
    expect(ticked('audience')).toBe(true);
    expect(ticked('brand_name')).toBe(false);
    expect(ticked('languages')).toBe(false);
    expect(ticked('what_we_sell')).toBe(false);
  });

  it('copies ticked values and never clears a field', () => {
    expect(tickedValues(rows)).toEqual({ audience: 'Cafe owners' });
    const all = rows.map((row) => ({ ...row, ticked: true }));
    expect(tickedValues(all)).not.toHaveProperty('languages');
  });

  it('adds and removes an audience group without touching other lines', () => {
    const cafes = { name: 'Cafes', who: 'Small cafes', pain: 'Uneven taste', message: 'Same taste' };
    const homes = { name: 'Homes', who: 'Families', pain: '', message: '' };
    const both = toggleSegment(toggleSegment('Written by hand', cafes), homes);
    expect(both).toBe(
      'Written by hand\nCafes: Small cafes. Problem: Uneven taste. Message: Same taste.\nHomes: Families.'
    );
    expect(hasSegment(both, homes)).toBe(true);
    expect(toggleSegment(both, cafes)).toBe('Written by hand\nHomes: Families.');
  });
});

describe('asking for research', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('shows an error that came late, with status 200', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('  {"error":"Budget reached"}')));
    await expect(researchBrand({ website: 'acme.in' })).rejects.toThrow('Budget reached');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('  {"clientName":"Acme"}')));
    await expect(researchBrand({ website: 'acme.in' })).resolves.toEqual({ clientName: 'Acme' });
  });
});
