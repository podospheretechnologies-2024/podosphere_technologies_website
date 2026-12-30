import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  claim: vi.fn(),
  answer: vi.fn(),
  release: vi.fn(),
  end: vi.fn(),
  beat: vi.fn(),
  endOnClose: vi.fn(),
}));
vi.mock('./calls.client', () => ({ callsApi: api }));

import { LiveCall, type LiveCallState } from './call-client';

const ring = { id: 'call-1', name: 'Cora', clientName: null, startedAt: '2026-01-01T00:00:00Z' };

class Peer extends EventTarget {
  static last: Peer;
  static sdp = 'v=0\r\na=setup:active';
  iceGatheringState = 'complete';
  connectionState = 'new';
  localDescription: { sdp: string } | null = null;
  onconnectionstatechange: (() => void) | null = null;
  setRemoteDescription = vi.fn();
  addTrack = vi.fn();
  close = vi.fn();
  constructor() {
    super();
    Peer.last = this;
  }
  createAnswer = async () => ({ type: 'answer', sdp: Peer.sdp });
  async setLocalDescription(description: { sdp: string }) {
    this.localDescription = description;
  }
  become(state: string) {
    this.connectionState = state;
    this.onconnectionstatechange?.();
  }
}

const track = { enabled: true, stop: vi.fn() };
const microphone = { getAudioTracks: () => [track], getTracks: () => [track] };
const getUserMedia = vi.fn();
let states: LiveCallState[];
let page: EventTarget;
const start = () => {
  const call = new LiveCall(ring, (state) => states.push(state));
  return { call, done: call.answer() };
};
const now = () => states.at(-1)!;

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  states = [];
  track.enabled = true;
  Peer.sdp = 'v=0\r\na=setup:active';
  page = new EventTarget();
  vi.stubGlobal('window', page);
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
  vi.stubGlobal('RTCPeerConnection', Peer);
  vi.stubGlobal(
    'Audio',
    class {
      play = async () => undefined;
    }
  );
  vi.stubGlobal('Worker', undefined);
  getUserMedia.mockResolvedValue(microphone);
  api.claim.mockResolvedValue({ id: 'call-1', offer: 'v=0 offer' });
  api.answer.mockResolvedValue({ status: 'answered' });
  api.beat.mockResolvedValue({ status: 'answered' });
  api.release.mockResolvedValue(undefined);
  api.end.mockResolvedValue(undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('answering in the browser', () => {
  it('talks, says it is there, and hangs up', async () => {
    const { call, done } = start();
    await done;
    expect(Peer.last.setRemoteDescription).toHaveBeenCalledWith({
      type: 'offer',
      sdp: 'v=0 offer',
    });
    expect(api.answer).toHaveBeenCalledWith('call-1', Peer.sdp);
    Peer.last.become('connected');
    expect(now().phase).toBe('talking');

    await vi.advanceTimersByTimeAsync(20_000);
    expect(api.beat).toHaveBeenCalledTimes(4);
    call.setMuted(true);
    expect(track.enabled).toBe(false);

    call.hangUp();
    expect(now()).toMatchObject({ phase: 'over', note: null });
    expect(track.stop).toHaveBeenCalled();
    expect(Peer.last.close).toHaveBeenCalled();
    expect(api.end).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(api.beat).toHaveBeenCalledTimes(4);
  });

  it('stops when the caller hangs up', async () => {
    await start().done;
    Peer.last.become('connected');
    api.beat.mockResolvedValue({ status: 'ended' });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(now()).toMatchObject({ phase: 'over', note: 'The call has ended.' });
    expect(api.end).not.toHaveBeenCalled();
  });

  it('without a microphone it gives the call back and says why', async () => {
    getUserMedia.mockRejectedValue({ name: 'NotAllowedError' });
    await start().done;
    expect(now().note).toContain('Allow the microphone');
    expect(api.release).toHaveBeenCalledWith('call-1');
    expect(api.answer).not.toHaveBeenCalled();
  });

  it('that someone else took leaves it alone', async () => {
    api.claim.mockRejectedValue(new Error('Noah took this call.'));
    await start().done;
    expect(now().note).toBe('Noah took this call.');
    expect(api.release).not.toHaveBeenCalled();
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it('closed before the microphone came: it rings on, and Meta is not asked', async () => {
    let allow: (stream: unknown) => void = () => undefined;
    getUserMedia.mockReturnValue(new Promise((resolve) => (allow = resolve)));
    const { call, done } = start();
    await vi.advanceTimersByTimeAsync(0);
    call.hangUp();
    expect(api.release).toHaveBeenCalledWith('call-1');
    allow(microphone);
    await done;
    expect(track.stop).toHaveBeenCalled();
    expect(api.answer).not.toHaveBeenCalled();
  });

  it('ends a call whose sound never connects, or stays away', async () => {
    await start().done;
    await vi.advanceTimersByTimeAsync(15_000);
    expect(now()).toMatchObject({ phase: 'over', note: expect.stringContaining('firewall') });
    expect(api.end).toHaveBeenCalledTimes(1);

    await start().done;
    Peer.last.become('connected');
    Peer.last.become('disconnected');
    await vi.advanceTimersByTimeAsync(4_000);
    Peer.last.become('connected');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(now().phase).toBe('talking');
    Peer.last.become('failed');
    expect(now().phase).toBe('over');
  });

  it('a browser that waits for Meta to start is refused, because Meta waits too', async () => {
    Peer.sdp = 'v=0\r\na=setup:passive';
    await start().done;
    expect(now().note).toContain('This browser cannot take WhatsApp calls');
    expect(api.release).toHaveBeenCalled();
  });

  it('a page that closes ends the call, until the call is over', async () => {
    const { call, done } = start();
    await done;
    page.dispatchEvent(new Event('pagehide'));
    expect(api.endOnClose).toHaveBeenCalledWith('call-1');
    call.hangUp();
    page.dispatchEvent(new Event('pagehide'));
    expect(api.endOnClose).toHaveBeenCalledTimes(1);
  });
});
