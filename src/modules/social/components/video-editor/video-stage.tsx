'use client';

import { Pause, Play } from 'lucide-react';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { Button } from '@/shared/components/ui/button';
import { drawSubtitles, type SubtitleLook } from '../../lib/video-editor/draw-subtitles';
import { startMusic } from '../../lib/video-editor/mix-sound';
import { cueText, type SubtitleCue } from '../../lib/video-editor/subtitles';
import { redrawWithFonts } from './subtitle-fonts';

interface VideoStageProps {
  url: string;
  size: { width: number; height: number };
  seconds: number;
  videoRef: RefObject<HTMLVideoElement | null>;
  cues: SubtitleCue[];
  look: SubtitleLook;
  /** 0 to 1 */
  originalVolume: number;
  music: AudioBuffer | null;
  musicVolume: number;
  musicStart: number;
  onTime: (time: number) => void;
}

function clock(time: number): string {
  const whole = Math.floor(time);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

/** The video with its new sound and subtitles, drawn by the same code as the finished file. */
export function VideoStage({
  url,
  size,
  seconds,
  videoRef,
  cues,
  look,
  originalVolume,
  music,
  musicVolume,
  musicStart,
  onTime,
}: VideoStageProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const { width, height } = size;

  useEffect(() => {
    const video = videoRef.current;
    const ctx = canvasRef.current?.getContext('2d');
    if (!video || !ctx) return;
    let handle = 0;
    const draw = () => {
      ctx.clearRect(0, 0, width, height);
      drawSubtitles(ctx, { width, height, time: video.currentTime, cues }, look);
    };
    const tick = () => {
      draw();
      handle = requestAnimationFrame(tick);
    };
    if (playing) tick();
    else draw();
    const stop = redrawWithFonts(look, cues.map(cueText).join(' '), draw);
    video.addEventListener('seeked', draw);
    return () => {
      stop();
      cancelAnimationFrame(handle);
      video.removeEventListener('seeked', draw);
    };
  }, [videoRef, cues, look, playing, width, height]);

  useEffect(() => {
    if (videoRef.current) videoRef.current.volume = originalVolume;
  }, [videoRef, originalVolume]);

  // The song runs next to the video and starts again at the right place after every jump.
  useEffect(() => {
    const video = videoRef.current;
    if (!playing || !video || !music || musicVolume === 0) return;
    const context = new AudioContext();
    const gain = context.createGain();
    gain.gain.value = musicVolume;
    gain.connect(context.destination);
    let node: AudioBufferSourceNode | null = null;
    const restart = () => {
      node?.stop();
      node = startMusic(context, gain, { music, musicStart }, video.currentTime);
    };
    restart();
    video.addEventListener('seeked', restart);
    return () => {
      video.removeEventListener('seeked', restart);
      void context.close();
    };
  }, [videoRef, playing, music, musicVolume, musicStart]);

  return (
    <div className="space-y-2">
      <div
        className="relative mx-auto max-h-[60vh] max-w-full overflow-hidden rounded-xl bg-black"
        style={{ aspectRatio: `${width} / ${height}` }}
      >
        <video
          ref={videoRef}
          src={url}
          playsInline
          preload="auto"
          className="h-full w-full"
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => setPlaying(false)}
          onTimeUpdate={({ currentTarget }) => {
            setTime(currentTarget.currentTime);
            onTime(currentTarget.currentTime);
          }}
        />
        <canvas
          ref={canvasRef}
          width={width}
          height={height}
          className="pointer-events-none absolute inset-0 h-full w-full"
          aria-hidden
        />
      </div>
      <div className="flex items-center gap-2">
        <Button
          variant="secondary"
          size="sm"
          onClick={() => {
            const video = videoRef.current;
            if (!video) return;
            if (video.paused) void video.play().catch(() => undefined);
            else video.pause();
          }}
        >
          {playing ? <Pause className="size-4" /> : <Play className="size-4" />}
          {playing ? 'Pause' : 'Play'}
        </Button>
        <input
          type="range"
          min={0}
          max={seconds}
          step={0.05}
          value={Math.min(time, seconds)}
          onChange={(event) => {
            const next = Number(event.target.value);
            setTime(next);
            if (videoRef.current) videoRef.current.currentTime = next;
          }}
          aria-label="Position in the video"
          aria-valuetext={`${clock(time)} of ${clock(seconds)}`}
          className="accent-primary min-w-0 flex-1"
        />
        <span className="text-muted-foreground text-xs tabular-nums">
          {clock(time)} / {clock(seconds)}
        </span>
      </div>
    </div>
  );
}
