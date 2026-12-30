import { CALL_BEAT_MS } from '../../config/whatsapp-calls';
import type { RingingCall } from '../../types/whatsapp-calls';
import { callsApi } from './calls.client';
import { startTicker } from './ticker';

/*
 * One call in this browser. The sound goes straight between the browser and Meta (WebRTC); our
 * server only passes on how the two reach each other.
 */

/** Finding the ways to this computer; the ones found by then are enough. */
const GATHER_MAX_MS = 2_000;
const CONNECT_MAX_MS = 15_000;
/** Wi-Fi can drop for a moment. */
const LOST_MAX_MS = 8_000;
const NO_AUDIO = 'The sound could not connect. A firewall or the network may block it.';

export type CallPhase = 'connecting' | 'talking' | 'over';

export interface LiveCallState {
  id: string;
  name: string;
  clientName: string | null;
  phase: CallPhase;
  /** When the two could hear each other first. */
  talkingSince: number | null;
  muted: boolean;
  /** Why it is over, when they did not end it themselves. */
  note: string | null;
}

export function microphoneError(error: unknown): string {
  switch ((error as { name?: string } | null)?.name) {
    case 'NotAllowedError':
      return 'Allow the microphone for this site in your browser, then answer again.';
    case 'NotFoundError':
      return 'No microphone was found on this computer.';
    case 'NotReadableError':
      return 'Another app is using the microphone. Close it and answer again.';
    default:
      return 'The microphone could not be opened.';
  }
}

function gathered(peer: RTCPeerConnection): Promise<void> {
  if (peer.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(done, GATHER_MAX_MS);
    function done() {
      clearTimeout(timer);
      peer.removeEventListener('icegatheringstatechange', check);
      resolve();
    }
    function check() {
      if (peer.iceGatheringState === 'complete') done();
    }
    peer.addEventListener('icegatheringstatechange', check);
  });
}

export class LiveCall {
  state: LiveCallState;
  private peer: RTCPeerConnection | null = null;
  private microphone: MediaStream | null = null;
  private speaker: HTMLAudioElement | null = null;
  private stopBeat: (() => void) | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private closed = false;
  /** Meta has connected it, so leaving means hanging up and not letting it ring on. */
  private accepted = false;

  constructor(
    ring: RingingCall,
    private readonly onChange: (state: LiveCallState) => void
  ) {
    this.state = {
      id: ring.id,
      name: ring.name,
      clientName: ring.clientName,
      phase: 'connecting',
      talkingSince: null,
      muted: false,
      note: null,
    };
  }

  private change(partial: Partial<LiveCallState>) {
    this.state = { ...this.state, ...partial };
    this.onChange(this.state);
  }

  /** Takes the call. Call it from the press on Answer, or the browser may keep the sound off. */
  async answer(): Promise<void> {
    const { id } = this.state;
    window.addEventListener('pagehide', this.onPageHide);
    window.addEventListener('beforeunload', this.onBeforeUnload);
    this.speaker = new Audio();
    this.speaker.autoplay = true;
    this.change({});
    let claimed = false;
    try {
      const { offer } = await callsApi.claim(id);
      claimed = true;
      if (this.closed) return await this.giveBack();
      this.microphone = await navigator.mediaDevices
        .getUserMedia({ audio: true })
        .catch((error: unknown) => {
          throw new Error(microphoneError(error));
        });
      if (this.closed) {
        // They left while the browser was still asking, so nothing else switches it off.
        for (const track of this.microphone.getTracks()) track.stop();
        return await this.giveBack();
      }
      const sdp = await this.connect(offer);
      if (this.closed) return await this.giveBack();
      // Meta may have connected it even when its answer gets lost on the way to us.
      this.accepted = true;
      await callsApi.answer(id, sdp);
      if (this.closed) return await callsApi.end(id);
      this.stopBeat = startTicker(CALL_BEAT_MS, () => void this.beat());
      if (this.state.phase !== 'talking') this.failAfter(CONNECT_MAX_MS);
    } catch (error) {
      if (claimed) await this.giveBack();
      this.close(error instanceof Error ? error.message : 'The call could not be answered.');
    }
  }

  /** The browser's answer to Meta's offer. Only one side needs a public address, and Meta has it. */
  private async connect(offer: string): Promise<string> {
    const peer = new RTCPeerConnection({ iceServers: [] });
    this.peer = peer;
    peer.ontrack = ({ streams, track }) => {
      if (!this.speaker) return;
      this.speaker.srcObject = streams[0] ?? new MediaStream([track]);
      void this.speaker.play().catch(() => undefined);
    };
    peer.onconnectionstatechange = () => this.onConnection(peer.connectionState);
    await peer.setRemoteDescription({ type: 'offer', sdp: offer });
    for (const track of this.microphone!.getAudioTracks()) peer.addTrack(track, this.microphone!);
    await peer.setLocalDescription(await peer.createAnswer());
    await gathered(peer);
    const sdp = peer.localDescription?.sdp ?? '';
    // Meta only takes an answer that starts the connection.
    if (!sdp.includes('a=setup:active'))
      throw new Error('This browser cannot take WhatsApp calls.');
    return sdp;
  }

  private onConnection(state: RTCPeerConnectionState) {
    if (this.closed) return;
    if (state === 'connected') {
      clearTimeout(this.timer);
      this.change({ phase: 'talking', talkingSince: this.state.talkingSince ?? Date.now() });
    } else if (state === 'failed') {
      this.hangUp(NO_AUDIO);
    } else if (state === 'disconnected') {
      this.failAfter(LOST_MAX_MS);
    }
  }

  private failAfter(ms: number) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.hangUp(NO_AUDIO), ms);
  }

  private async beat() {
    try {
      const { status } = await callsApi.beat(this.state.id);
      if (status !== 'answered') this.close('The call has ended.');
    } catch {
      // The next one may get through; the sound does not go through our server.
    }
  }

  setMuted(muted: boolean) {
    for (const track of this.microphone?.getAudioTracks() ?? []) track.enabled = !muted;
    this.change({ muted });
  }

  hangUp(note: string | null = null) {
    if (this.closed) return;
    this.close(note);
    void this.giveBack();
  }

  private async giveBack() {
    // The server ends it when Meta has it already, else it rings on for the others.
    const leave = this.accepted ? callsApi.end : callsApi.release;
    await leave(this.state.id).catch(() => undefined);
  }

  private close(note: string | null) {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.timer);
    this.stopBeat?.();
    window.removeEventListener('pagehide', this.onPageHide);
    window.removeEventListener('beforeunload', this.onBeforeUnload);
    for (const track of this.microphone?.getTracks() ?? []) track.stop();
    if (this.peer) {
      this.peer.onconnectionstatechange = null;
      this.peer.close();
    }
    if (this.speaker) this.speaker.srcObject = null;
    this.change({ phase: 'over', note });
  }

  private onPageHide = () => {
    callsApi.endOnClose(this.state.id);
  };

  private onBeforeUnload = (event: BeforeUnloadEvent) => {
    event.preventDefault();
  };
}
