import { CALL_BEAT_MS, CALL_RINGING_BEAT_MS } from '../../config/whatsapp-calls';
import type { CallBeat } from '../../types/whatsapp-calls';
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
/** Why a call we make was not taken. */
const NOT_TAKEN: Partial<Record<CallBeat['status'], string>> = {
  missed: 'They did not answer.',
  declined: 'They declined the call.',
  failed: 'The call did not go through.',
};

/** `ringing`: at the other side, for a call we make. */
export type CallPhase = 'connecting' | 'ringing' | 'talking' | 'over';

export interface CallWith {
  name: string;
  clientName: string | null;
}

export interface LiveCallState {
  /** Null until our server knows of a call we make. */
  id: string | null;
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
      return 'Allow the microphone for this site in your browser, then try again.';
    case 'NotFoundError':
      return 'No microphone was found on this computer.';
    case 'NotReadableError':
      return 'Another app is using the microphone. Close it and try again.';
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
  private beating = false;
  /** Meta has the call, so leaving means hanging up and not letting it ring on. */
  private accepted = false;

  private soundOn = false;

  constructor(
    { name, clientName }: CallWith,
    private readonly onChange: (state: LiveCallState) => void
  ) {
    this.state = {
      id: null,
      name,
      clientName,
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
  async answer(id: string): Promise<void> {
    this.open(id);
    let claimed = false;
    try {
      const { offer } = await callsApi.claim(id);
      claimed = true;
      if (this.closed) return await this.giveBack();
      if (!(await this.openMicrophone())) return await this.giveBack();
      const sdp = await this.connect(offer);
      if (this.closed) return await this.giveBack();
      // Meta may have connected it even when its answer gets lost on the way to us.
      this.accepted = true;
      await callsApi.answer(id, sdp);
      if (this.closed) return await callsApi.end(id);
      this.beatEvery(CALL_BEAT_MS);
      if (this.state.phase !== 'talking') this.failAfter(CONNECT_MAX_MS);
    } catch (error) {
      if (claimed) await this.giveBack();
      this.close(error instanceof Error ? error.message : 'The call could not be answered.');
    }
  }

  /** Calls the person of a chat. */
  async start(conversationId: string): Promise<void> {
    this.open(null);
    try {
      if (!(await this.openMicrophone())) return;
      const peer = this.newPeer();
      await peer.setLocalDescription(await peer.createOffer());
      await gathered(peer);
      if (this.closed) return;
      const { id } = await callsApi.start(conversationId, peer.localDescription?.sdp ?? '');
      this.accepted = true;
      if (this.closed) return void (await callsApi.end(id).catch(() => undefined));
      this.change({ id, phase: 'ringing' });
      this.beatEvery(CALL_RINGING_BEAT_MS);
    } catch (error) {
      this.close(error instanceof Error ? error.message : 'The call could not be made.');
    }
  }

  private open(id: string | null) {
    window.addEventListener('pagehide', this.onPageHide);
    window.addEventListener('beforeunload', this.onBeforeUnload);
    this.speaker = new Audio();
    this.speaker.autoplay = true;
    this.change({ id });
  }

  /** False when they left meanwhile. */
  private async openMicrophone(): Promise<boolean> {
    this.microphone = await navigator.mediaDevices
      .getUserMedia({ audio: true })
      .catch((error: unknown) => {
        throw new Error(microphoneError(error));
      });
    if (!this.closed) return true;
    // They left while the browser was still asking, so nothing else switches it off.
    for (const track of this.microphone.getTracks()) track.stop();
    return false;
  }

  /** The browser's answer to Meta's offer. Only one side needs a public address, and Meta has it. */
  private async connect(offer: string): Promise<string> {
    const peer = this.newPeer();
    await peer.setRemoteDescription({ type: 'offer', sdp: offer });
    await peer.setLocalDescription(await peer.createAnswer());
    await gathered(peer);
    const sdp = peer.localDescription?.sdp ?? '';
    // Meta only takes an answer that starts the connection.
    if (!sdp.includes('a=setup:active'))
      throw new Error('This browser cannot take WhatsApp calls.');
    return sdp;
  }

  private newPeer(): RTCPeerConnection {
    const peer = new RTCPeerConnection({ iceServers: [] });
    this.peer = peer;
    peer.ontrack = ({ streams, track }) => {
      if (!this.speaker) return;
      this.speaker.srcObject = streams[0] ?? new MediaStream([track]);
      void this.speaker.play().catch(() => undefined);
    };
    peer.onconnectionstatechange = () => this.onConnection(peer.connectionState);
    for (const track of this.microphone!.getAudioTracks()) peer.addTrack(track, this.microphone!);
    return peer;
  }

  private onConnection(state: RTCPeerConnectionState) {
    if (this.closed) return;
    this.soundOn = state === 'connected';
    if (state === 'connected') {
      clearTimeout(this.timer);
      // Meta can connect the sound of a call we make before they take it.
      if (this.state.phase !== 'ringing') this.talk();
    } else if (state === 'failed') {
      this.hangUp(NO_AUDIO);
    } else if (state === 'disconnected') {
      this.failAfter(LOST_MAX_MS);
    }
  }

  private talk() {
    this.change({ phase: 'talking', talkingSince: this.state.talkingSince ?? Date.now() });
  }

  private failAfter(ms: number) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.hangUp(NO_AUDIO), ms);
  }

  private beatEvery(ms: number) {
    this.stopBeat?.();
    this.stopBeat = startTicker(ms, () => void this.beat());
  }

  private async beat() {
    if (this.beating || !this.state.id) return;
    this.beating = true;
    try {
      const beat = await callsApi.beat(this.state.id);
      if (this.closed) return;
      if (!(await this.reach(beat.answer))) return this.hangUp(NO_AUDIO);
      if (this.closed) return;
      if (this.state.phase === 'ringing') this.whileRinging(beat);
      else if (beat.status !== 'answered') this.close('The call has ended.');
    } catch {
      // The next one may get through; the sound does not go through our server.
    } finally {
      this.beating = false;
    }
  }

  /** How Meta connects a call we make. It can also come after they took it. */
  private async reach(answer: string | null): Promise<boolean> {
    if (!answer || !this.peer || this.peer.remoteDescription) return true;
    try {
      await this.peer.setRemoteDescription({ type: 'answer', sdp: answer });
    } catch {
      return false;
    }
    if (!this.closed && this.state.phase !== 'ringing') this.beatEvery(CALL_BEAT_MS);
    return true;
  }

  private whileRinging({ status }: CallBeat) {
    if (status === 'answered') {
      // Until we know how to reach them, every second counts.
      if (this.peer?.remoteDescription) this.beatEvery(CALL_BEAT_MS);
      if (this.soundOn) return this.talk();
      this.change({ phase: 'connecting' });
      this.failAfter(CONNECT_MAX_MS);
    } else if (status !== 'ringing') {
      this.close(NOT_TAKEN[status] ?? 'The call has ended.');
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
    const { id } = this.state;
    if (!id) return;
    const leave = this.accepted ? callsApi.end : callsApi.release;
    await leave(id).catch(() => undefined);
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
    if (this.state.id) callsApi.endOnClose(this.state.id);
  };

  private onBeforeUnload = (event: BeforeUnloadEvent) => {
    event.preventDefault();
  };
}
