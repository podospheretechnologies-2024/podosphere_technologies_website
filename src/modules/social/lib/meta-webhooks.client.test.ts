import { describe, expect, it } from 'vitest';
import { webhookRefreshText } from './meta-webhooks.client';

const page = (id: number, refused: string[] = []) => ({ ok: true, target: `page:${id}`, refused });

describe('webhookRefreshText', () => {
  it('counts the Pages and names what Meta refused, once', () => {
    expect(
      webhookRefreshText({
        ok: true,
        app: [],
        pages: [page(1, ['message_reads']), page(2, ['message_reads']), page(3)],
        adAccounts: [],
      })
    ).toBe('Updated 3 Pages.\nMeta refused: message_reads.');
  });

  it('gives the reason when a Page or ad account failed', () => {
    expect(
      webhookRefreshText({
        ok: true,
        app: [],
        pages: [
          page(1),
          { ok: false, target: 'page:2', detail: 'Token expired', refused: ['feed'] },
        ],
        adAccounts: [{ ok: true, target: 'ads:act_1' }],
      })
    ).toBe('Updated 1 Page and 1 ad account.\npage:2: Token expired');
  });
});
