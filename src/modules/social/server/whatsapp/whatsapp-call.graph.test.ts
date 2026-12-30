import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { GraphApiError } from '../integrations/providers/meta/graph-client';
import {
  callAction,
  callErrorText,
  callMedia,
  callPermission,
  isClearNo,
  readCallSettings,
  readNumberFacts,
  setCalling,
  startCall,
} from './whatsapp-call.graph';

const number = { graph: { version: 'v26.0' }, token: 'secret-token', phoneNumberId: '111' };
const fetchMock = vi.fn();
const answer = (body: unknown, status = 200) =>
  fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(body), { status }));
const sent = (index = 0) => {
  const [url, init] = fetchMock.mock.calls[index] as [URL, RequestInit];
  return { path: url.pathname, body: init.body && JSON.parse(String(init.body)), init, url };
};

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => vi.unstubAllGlobals());

describe('what Meta is asked', () => {
  it('accepts a call with the answer of the browser, and gives up in time', async () => {
    answer({ success: true });
    const session = { sdp_type: 'answer' as const, sdp: 'v=0' };
    await callAction(number, { action: 'accept', call_id: 'wacid.1', session });
    expect(sent().path).toBe('/v26.0/111/calls');
    expect(sent().body).toEqual({
      messaging_product: 'whatsapp',
      action: 'accept',
      call_id: 'wacid.1',
      session,
    });
    expect(sent().init.signal).toBeInstanceOf(AbortSignal);
  });

  it('starts a call with our own id, and what to keep of it', async () => {
    const recording = { status: 'ENABLED' as const, purpose: 'x', announcement_language: 'hi' };
    const request = { to: '10000000001', sdp: 'v=0', reference: 'row-1', capture: { recording } };
    answer({ calls: [{ id: 'wacid.9' }] });
    expect(await startCall(number, request)).toBe('wacid.9');
    expect(sent().path).toBe('/v26.0/111/calls');
    expect(sent().body).toEqual({
      messaging_product: 'whatsapp',
      action: 'connect',
      to: '10000000001',
      session: { sdp_type: 'offer', sdp: 'v=0' },
      biz_opaque_callback_data: 'row-1',
      recording,
    });
    answer({});
    await expect(startCall(number, request)).rejects.toThrow('no id');
  });

  it('reads whether someone may be called or asked', async () => {
    const actions = (call: boolean, question: boolean) => [
      { action_name: 'send_call_permission_request', can_perform_action: question },
      { action_name: 'start_call', can_perform_action: call },
    ];
    answer({ permission: { status: 'temporary' }, actions: actions(true, false) });
    answer({ permission: { status: 'temporary' }, actions: actions(false, false) });
    answer({ permission: { status: 'no_permission' } });
    const read = () => callPermission(number, '10000000001');
    expect(await read()).toEqual({ canCall: true, canAsk: false });
    expect(sent().url.pathname).toBe('/v26.0/111/call_permissions');
    expect(sent().url.searchParams.get('user_wa_id')).toBe('10000000001');
    // Allowed, but over a limit of Meta.
    expect(await read()).toEqual({ canCall: false, canAsk: false });
    expect(await read()).toEqual({ canCall: false, canAsk: true });
  });

  it('asks for a fresh address of a file', async () => {
    answer({ url: 'https://lookaside.fbsbx.com/x', mime_type: 'audio/ogg', sha256: 'aa' });
    expect(await callMedia(number, 'media-1')).toEqual({
      url: 'https://lookaside.fbsbx.com/x',
      mimeType: 'audio/ogg',
      sha256: 'aa',
    });
    expect(sent().path).toBe('/v26.0/media-1');
    answer({});
    await expect(callMedia(number, 'media-1')).rejects.toThrow('no address');
  });

  it('switches the call button of a number on and off', async () => {
    answer({ success: true });
    answer({ success: true });
    await setCalling(number, true);
    await setCalling(number, false);
    expect(sent(0).path).toBe('/v26.0/111/settings');
    expect(sent(0).body).toEqual({ calling: { status: 'ENABLED' } });
    expect(sent(1).body).toEqual({ calling: { status: 'DISABLED' } });
  });

  it('reads the settings, also when there are none yet', async () => {
    answer({ calling: { status: 'ENABLED' } });
    answer({});
    expect(await readCallSettings(number)).toEqual({ status: 'ENABLED' });
    expect(await readCallSettings(number)).toEqual({});
  });

  it('knows the daily limit by its new and its old name', async () => {
    answer({
      platform_type: 'CLOUD_API',
      is_on_biz_app: false,
      whatsapp_business_manager_messaging_limit: 'TIER_2K',
    });
    expect(await readNumberFacts(number)).toEqual({
      platformType: 'CLOUD_API',
      onBusinessApp: false,
      dailyLimit: 'TIER_2K',
    });
    answer({ error: { message: 'nonexisting field', code: 100 } }, 400);
    answer({ messaging_limit_tier: 'TIER_250' });
    expect(await readNumberFacts(number)).toEqual({
      platformType: null,
      onBusinessApp: null,
      dailyLimit: 'TIER_250',
    });
    expect(sent(2).url.searchParams.get('fields')).toBe(
      'platform_type,is_on_biz_app,messaging_limit_tier'
    );
  });
});

it('logs a failure without the connection, the token or a number', async () => {
  answer({ error: { message: 'Invalid SDP v=0 for +10000000001', code: 100 } }, 400);
  await expect(
    callAction(number, {
      action: 'accept',
      call_id: 'wacid.1',
      session: { sdp_type: 'answer', sdp: 'v=0 private' },
    })
  ).rejects.toThrow();
  const logged = vi.mocked(console.error).mock.calls.flat().join(' ');
  expect(logged).toBe('[wa-call] accept failed: status=400 code=100 subcode=none trace=none');
});

it('tells a clear no from no answer, and says it in plain words', () => {
  const no = new GraphApiError('x', 400, 138007);
  expect(isClearNo(no)).toBe(true);
  expect(isClearNo(new GraphApiError('x', 500, 1))).toBe(false);
  expect(isClearNo(new Error('timeout'))).toBe(false);
  expect(callErrorText(no)).toBe('The audio connection came too late.');
  expect(callErrorText(new GraphApiError('Odd thing', 400, 9))).toBe('Meta: Odd thing');
  expect(callErrorText(new Error('ECONNRESET'))).toContain('Meta did not answer');
});
