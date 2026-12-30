import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/prisma', () => ({ prisma: {} }));
vi.mock('./whatsapp.service', () => ({}));
vi.mock('../storage/storage.factory', () => ({}));
vi.mock('../ai/claude.client', () => ({}));
const redis = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn(), getdel: vi.fn() }));
vi.mock('@/shared/lib/redis', () => ({ redis }));

import { GraphApiError } from '../integrations/providers/meta/graph-client';
import { captureFor, withCapture } from './whatsapp-call.capture';
import { isMetaMediaUrl } from './whatsapp-call.fetch';
import { holdSdp, takeSdp } from './whatsapp-call.held';
import { isHere, markHere } from './whatsapp-call.presence';
import { readTranscript } from './whatsapp-call.transcript';

const settings = {
  callsRecord: false,
  callsTranscribe: false,
  callsRecordPurpose: 'to help you',
  callsLanguage: 'hi',
};

describe('what is kept of a call', () => {
  it('is nothing until it is switched on', () => {
    expect(captureFor(settings)).toEqual({});
    const wanted = { status: 'ENABLED', purpose: 'to help you', announcement_language: 'hi' };
    expect(captureFor({ ...settings, callsRecord: true })).toEqual({ recording: wanted });
    expect(captureFor({ ...settings, callsTranscribe: true })).toEqual({ transcription: wanted });
  });

  it('says why in the language of the announcement', () => {
    const say = (callsLanguage: string) =>
      captureFor({ ...settings, callsRecord: true, callsRecordPurpose: '', callsLanguage });
    expect(say('hi').recording?.purpose).toMatch(/[\u0900-\u097f]/);
    expect(say('en').recording?.purpose).toBe('quality and follow-up');
  });

  it('is given up for the call only when Meta says no to the request', async () => {
    const capture = captureFor({ ...settings, callsRecord: true });
    const tries = async (error: unknown, kept = capture) => {
      const ask = vi.fn().mockRejectedValueOnce(error).mockResolvedValue('ok');
      const outcome = await withCapture(kept, ask).then(
        ({ asked }) => asked.recordingAsked,
        () => 'failed'
      );
      return { calls: ask.mock.calls.length, outcome };
    };
    expect(await tries(new GraphApiError('x', 400, 100))).toEqual({ calls: 2, outcome: false });
    // The person did not allow calls: without a recording that is the same.
    expect(await tries(new GraphApiError('x', 400, 138006))).toEqual({
      calls: 1,
      outcome: 'failed',
    });
    // Perhaps it did start.
    expect(await tries(new GraphApiError('x', 500, 1))).toEqual({ calls: 1, outcome: 'failed' });
    expect(await tries(new Error('timeout'))).toEqual({ calls: 1, outcome: 'failed' });
    expect(await tries(new GraphApiError('x', 400, 100), {})).toEqual({
      calls: 1,
      outcome: 'failed',
    });
  });
});

it('how a call connects waits two minutes, and a Redis that is down breaks nothing', async () => {
  redis.set.mockResolvedValue('OK');
  await holdSdp('wacid.1', 'v=0');
  expect(redis.set).toHaveBeenCalledWith('calls:sdp:wacid.1', 'v=0', 'EX', 120);
  redis.getdel.mockResolvedValueOnce('v=0');
  expect(await takeSdp('wacid.1')).toBe('v=0');

  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  redis.set.mockRejectedValueOnce(new Error('down'));
  redis.getdel.mockRejectedValueOnce(new Error('down'));
  await expect(holdSdp('wacid.1', 'v=0')).resolves.toBeUndefined();
  expect(await takeSdp('wacid.1')).toBeNull();
});

it('sends the token only to an address of Meta', () => {
  expect(isMetaMediaUrl('https://lookaside.fbsbx.com/whatsapp?mid=1')).toBe(true);
  expect(isMetaMediaUrl('https://mmg.whatsapp.net/x')).toBe(true);
  for (const address of [
    'http://lookaside.fbsbx.com/x',
    'https://fbsbx.com.evil.example/x',
    'https://evilfbsbx.com/x',
    'https://user@evil.example/fbsbx.com',
    'file:///etc/passwd',
    'nothing',
  ]) {
    expect(isMetaMediaUrl(address)).toBe(false);
  }
});

describe('the transcript', () => {
  const read = (file: unknown) =>
    readTranscript(typeof file === 'string' ? file : JSON.stringify(file)).text;

  it('is one line for each turn, whichever way Meta names who talks', () => {
    expect(
      readTranscript(
        JSON.stringify({
          language: 'hi',
          segments: [
            { speaker: 'BUSINESS', text: 'Hello ' },
            { speaker: 'Business', text: 'there' },
            { speaker: 'user', text: 'Hi' },
            { text: 'Hm' },
            { text: ' ' },
            { odd: true },
          ],
        })
      )
    ).toEqual({ text: 'Team: Hello there\nCustomer: Hi\nSomeone: Hm', language: 'hi' });
    expect(read({ transcript: { text: '[Business] Hello\n[Customer] Hi' } })).toBe(
      'Team: Hello\nCustomer: Hi'
    );
  });

  it('is never an error when it looks different', () => {
    expect(read('just text ')).toBe('just text');
    expect(read({ transcript: 'just text' })).toBe('just text');
    expect(read({ transcript: { segments: 'no list' } })).toBe('');
    expect(read([])).toBe('');
    expect(read('null')).toBe('');
  });
});

describe('who has a page open', () => {
  beforeEach(() => vi.resetAllMocks());

  it('is known for a short time', async () => {
    redis.set.mockResolvedValue('OK');
    markHere('mia');
    expect(redis.set).toHaveBeenCalledWith('calls:seen:mia', '1', 'EX', 20);
    redis.get.mockResolvedValueOnce('1').mockResolvedValueOnce(null);
    expect(await isHere('mia')).toBe(true);
    expect(await isHere('mia')).toBe(false);
  });

  it('is nobody when Redis is down or slow, and the call goes on', async () => {
    redis.set.mockRejectedValue(new Error('down'));
    markHere('mia');
    redis.get.mockRejectedValueOnce(new Error('down'));
    expect(await isHere('mia')).toBe(false);
    redis.get.mockReturnValueOnce(new Promise(() => undefined));
    expect(await isHere('mia')).toBe(false);
  });
});
