export const SOUND_RATE = 48_000;
const FADE_IN_SECONDS = 0.05;
const FADE_OUT_SECONDS = 1.2;
/** Quieter than this is silence: a video made without sound still has an empty sound track. */
const SILENT_PEAK = 0.01;
/** Encoders start a few milliseconds off; nobody hears that. */
const SHORTEST_DELAY = 0.03;

export interface SoundMix {
  /** The video's own sound. */
  original: AudioBuffer | null;
  /** 0 to 1 */
  originalVolume: number;
  music: AudioBuffer | null;
  musicVolume: number;
  /** Second of the song that is heard first. */
  musicStart: number;
}

export function isSilent(sound: AudioBuffer | null): boolean {
  if (!sound) return true;
  for (let channel = 0; channel < sound.numberOfChannels; channel++) {
    const samples = sound.getChannelData(channel);
    // Every 7th sample is enough to notice a voice.
    for (let i = 0; i < samples.length; i += 7) {
      if (Math.abs(samples[i]) > SILENT_PEAK) return false;
    }
  }
  return true;
}

/** A music file; null when the browser cannot play it. */
export async function decodeSound(file: Blob): Promise<AudioBuffer | null> {
  const context = new OfflineAudioContext(2, 1, SOUND_RATE);
  return context.decodeAudioData(await file.arrayBuffer()).catch(() => null);
}

/**
 * The sound of a video on the clock of its picture: a sound track may start later than the picture,
 * and the browser leaves that gap out. Null for a video without a sound track.
 */
export async function decodeVideoSound(video: Blob): Promise<AudioBuffer | null> {
  const media = await import('mediabunny');
  const input = new media.Input({
    formats: media.ALL_FORMATS,
    source: new media.BlobSource(video),
  });
  let delay: number;
  try {
    const track = await input.getPrimaryAudioTrack();
    if (!track) return null;
    delay = await track.getFirstTimestamp();
  } finally {
    input.dispose();
  }
  const sound = await decodeSound(video);
  // Saving would lose it without a word.
  if (!sound) throw new Error('This browser cannot read the sound of the video.');
  if (delay < SHORTEST_DELAY) return sound;
  const context = new OfflineAudioContext(
    sound.numberOfChannels,
    Math.ceil((delay + sound.duration) * SOUND_RATE),
    SOUND_RATE
  );
  const node = context.createBufferSource();
  node.buffer = sound;
  node.connect(context.destination);
  node.start(delay);
  return context.startRendering();
}

/** Starts the song at its place; a song that is too short starts again. */
export function startMusic(
  context: BaseAudioContext,
  target: AudioNode,
  { music, musicStart }: Pick<SoundMix, 'musicStart'> & { music: AudioBuffer },
  videoTime: number,
  at = 0
): AudioBufferSourceNode {
  const node = context.createBufferSource();
  node.buffer = music;
  node.loop = true;
  node.connect(target);
  node.start(at, (musicStart + videoTime) % music.duration);
  return node;
}

/** The sound of the finished video, exactly as long as the picture. Null when nothing is heard. */
export async function mixSound(mix: SoundMix, seconds: number): Promise<AudioBuffer | null> {
  const { original, music } = mix;
  const originalVolume = original ? mix.originalVolume : 0;
  const musicVolume = music ? mix.musicVolume : 0;
  if (originalVolume === 0 && musicVolume === 0) return null;

  const context = new OfflineAudioContext(2, Math.ceil(seconds * SOUND_RATE), SOUND_RATE);
  if (original && originalVolume > 0) {
    const gain = context.createGain();
    gain.gain.value = originalVolume;
    gain.connect(context.destination);
    const node = context.createBufferSource();
    node.buffer = original;
    node.connect(gain);
    node.start();
  }
  if (music && musicVolume > 0) {
    const gain = context.createGain();
    gain.connect(context.destination);
    gain.gain.setValueAtTime(0, 0);
    gain.gain.linearRampToValueAtTime(musicVolume, FADE_IN_SECONDS);
    gain.gain.setValueAtTime(
      musicVolume,
      Math.max(FADE_IN_SECONDS, seconds - Math.min(FADE_OUT_SECONDS, seconds / 4))
    );
    gain.gain.linearRampToValueAtTime(0, seconds);
    startMusic(context, gain, { music, musicStart: mix.musicStart }, 0);
  }
  const mixed = await context.startRendering();

  // Two loud sounds together can go over the top, which crackles: then all of it gets quieter.
  const tracks = Array.from({ length: mixed.numberOfChannels }, (_, i) => mixed.getChannelData(i));
  const peak = tracks.reduce(
    (max, samples) => samples.reduce((top, sample) => Math.max(top, Math.abs(sample)), max),
    0
  );
  if (peak > 1) {
    for (const samples of tracks) {
      for (let i = 0; i < samples.length; i++) samples[i] /= peak;
    }
  }
  return mixed;
}
