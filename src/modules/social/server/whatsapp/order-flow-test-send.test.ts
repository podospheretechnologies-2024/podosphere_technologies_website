import { beforeEach, describe, expect, it, vi } from 'vitest';

const { send, getFlow } = vi.hoisted(() => ({ send: vi.fn(), getFlow: vi.fn() }));

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/prisma', () => ({ prisma: {} }));
vi.mock('./whatsapp.service', () => ({ whatsappService: { send } }));
vi.mock('./order-flow.repository', () => ({
  orderFlowRepository: {
    findStoreForCustomer: vi.fn().mockResolvedValue({ id: 'store-1', shopName: 'Shop' }),
    getFlow,
  },
}));

import { organizationScope } from '@/shared/server/client-scope';
import { orderFlowService } from './order-flow.service';

const scope = organizationScope('org-1', 'client-a');
const sendTest = () =>
  orderFlowService.sendTest(scope, 'order_confirmed_prepaid', { to: '919800000000' });

describe('order flow test message', () => {
  beforeEach(() => send.mockReset().mockResolvedValue({ messageId: 'm-1' }));

  it('sends no values for a template without variables', async () => {
    getFlow.mockResolvedValue({ templateName: 'thanks', templateLanguage: 'en', variableMap: null });
    await sendTest();
    expect(send.mock.calls[0][1].variables).toEqual([]);
  });

  it('sends one sample value per mapped variable', async () => {
    getFlow.mockResolvedValue({
      templateName: 'thanks',
      templateLanguage: 'en',
      variableMap: { 1: 'store_name' },
    });
    await sendTest();
    expect(send.mock.calls[0][1].variables).toEqual(['Shop']);
  });
});
