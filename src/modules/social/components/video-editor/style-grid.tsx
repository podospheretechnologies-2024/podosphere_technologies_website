'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { cn } from '@/shared/lib/cn';
import {
  SUBTITLE_STYLE_GROUPS,
  SUBTITLE_STYLES,
  type SubtitleStyle,
} from '../../config/subtitle-styles';
import { drawSubtitles } from '../../lib/video-editor/draw-subtitles';
import { cuesFromText } from '../../lib/video-editor/subtitles';
import { redrawWithFonts, SUBTITLE_FONTS } from './subtitle-fonts';

const SAMPLE = 'Your words look like this';
const SAMPLE_SECONDS = 2.4;
/** The tile shows the middle of a reel, half as large. */
const TILE = { width: 540, height: 280, scale: 0.5 };
const REEL = { width: 1080, height: 1920 };

export function StyleGrid({
  value,
  accent,
  text,
  onChange,
  disabled,
}: {
  value: string;
  accent: string;
  /** The first words of this video, so people see their own text. */
  text: string;
  onChange: (style: SubtitleStyle) => void;
  disabled: boolean;
}) {
  return (
    <div role="radiogroup" aria-label="Subtitle style" className="space-y-3">
      {SUBTITLE_STYLE_GROUPS.map((group) => (
        <div key={group}>
          <p className="text-muted-foreground mb-1.5 text-xs font-medium">{group}</p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {SUBTITLE_STYLES.filter((style) => style.group === group).map((style) => (
              <StyleTile
                key={style.id}
                style={style}
                accent={accent}
                text={text || SAMPLE}
                selected={style.id === value}
                onSelect={() => onChange(style)}
                disabled={disabled}
              />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function StyleTile({
  style,
  accent,
  text,
  selected,
  onSelect,
  disabled,
}: {
  style: SubtitleStyle;
  accent: string;
  text: string;
  selected: boolean;
  onSelect: () => void;
  disabled: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [moving, setMoving] = useState(false);
  const cues = useMemo(
    () => cuesFromText(text, { start: 0, end: SAMPLE_SECONDS }, style.words),
    [text, style.words]
  );

  useEffect(() => {
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx || cues.length === 0) return;
    const look = { style, accent, position: 0.5, size: 1, fonts: SUBTITLE_FONTS };
    const draw = (time: number) => {
      ctx.clearRect(0, 0, TILE.width, TILE.height);
      ctx.save();
      ctx.scale(TILE.scale, TILE.scale);
      ctx.translate(0, TILE.height / 2 / TILE.scale - REEL.height / 2);
      drawSubtitles(ctx, { ...REEL, time, cues }, look);
      ctx.restore();
    };
    const still = () => draw(cues[0].start + (cues[0].end - cues[0].start) * 0.7);
    if (moving) {
      let handle = 0;
      const from = performance.now();
      const tick = (now: number) => {
        draw(((now - from) / 1000) % SAMPLE_SECONDS);
        handle = requestAnimationFrame(tick);
      };
      handle = requestAnimationFrame(tick);
      return () => cancelAnimationFrame(handle);
    }
    still();
    return redrawWithFonts(look, text, still);
  }, [style, accent, cues, text, moving]);

  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      aria-label={style.name}
      disabled={disabled}
      onClick={onSelect}
      onMouseEnter={() => setMoving(true)}
      onMouseLeave={() => setMoving(false)}
      onFocus={() => setMoving(true)}
      onBlur={() => setMoving(false)}
      className={cn(
        'overflow-hidden rounded-lg border-2 text-left transition disabled:opacity-50',
        selected ? 'border-primary' : 'border-border hover:border-muted-foreground'
      )}
    >
      <canvas
        ref={canvasRef}
        width={TILE.width}
        height={TILE.height}
        aria-hidden
        className="block w-full bg-linear-to-br from-slate-500 to-slate-700"
      />
      <span className="block truncate px-2 py-1 text-xs font-medium">{style.name}</span>
    </button>
  );
}
