import { useId } from 'react';
import { cn } from '@/shared/lib/cn';

export type DishaMood = 'idle' | 'thinking' | 'found' | 'lost';

/** Only for people who did not ask for less motion. */
const MOTION = `
@media (prefers-reduced-motion: no-preference) {
  @keyframes disha-blink { 0%, 94%, 100% { transform: scaleY(1); } 97% { transform: scaleY(0.1); } }
  @keyframes disha-float { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-1.5px); } }
  @keyframes disha-seek { 0% { transform: rotate(-50deg); } 50% { transform: rotate(70deg); } 100% { transform: rotate(-50deg); } }
  .disha-eyes { animation: disha-blink 5s infinite; transform-box: fill-box; transform-origin: center; }
  .disha-body { animation: disha-float 4s ease-in-out infinite; }
  .disha-needle { transition: transform 0.4s; }
  .disha-thinking .disha-needle { animation: disha-seek 1.4s ease-in-out infinite; }
}
.disha-needle { transform-origin: 32px 10px; transform: rotate(24deg); }
.disha-found .disha-needle { transform: rotate(0deg); }
.disha-lost .disha-needle { transform: rotate(128deg); }
`;

function Eyes({ mood }: { mood: DishaMood }) {
  if (mood === 'found')
    return (
      <g fill="none" stroke="#fff" strokeWidth="2.6" strokeLinecap="round">
        <path d="M23.5 35.5q3-4.5 6 0" />
        <path d="M34.5 35.5q3-4.5 6 0" />
      </g>
    );
  if (mood === 'lost')
    return (
      <g fill="#fff">
        <circle cx="26.5" cy="35" r="2.1" />
        <circle cx="37.5" cy="33" r="2.6" />
      </g>
    );
  const [x, y] = mood === 'thinking' ? [1.5, -3] : [0, 0];
  return (
    <g className="disha-eyes" fill="#fff">
      <rect x={24.6 + x} y={30.4 + y} width="3.8" height="7" rx="1.9" />
      <rect x={35.6 + x} y={30.4 + y} width="3.8" height="7" rx="1.9" />
    </g>
  );
}

/** The guide: a small round planet with one tilted ring and a compass needle on top. */
export function Disha({ mood = 'idle', className }: { mood?: DishaMood; className?: string }) {
  const id = useId();
  return (
    <>
      <style href="disha-motion" precedence="default">
        {MOTION}
      </style>
      <svg
        viewBox="0 0 64 64"
        aria-hidden="true"
        focusable="false"
        className={cn('shrink-0', `disha-${mood}`, className)}
      >
        <defs>
          <radialGradient id={id} cx="0.35" cy="0.3" r="0.85">
            <stop offset="0" stopColor="color-mix(in oklab, var(--primary), white 38%)" />
            <stop offset="0.65" stopColor="var(--primary)" />
            <stop offset="1" stopColor="color-mix(in oklab, var(--primary), black 25%)" />
          </radialGradient>
        </defs>
        <g className="disha-body">
          <path
            d="M5 37A27 7.5 0 0 1 59 37"
            transform="rotate(-16 32 37)"
            fill="none"
            stroke="color-mix(in oklab, var(--ai), black 20%)"
            strokeWidth="3"
          />
          <path d="M32 21V12" stroke="var(--primary-text)" strokeWidth="2" strokeLinecap="round" />
          <circle cx="32" cy="37" r="17.5" fill={`url(#${id})`} />
          <path
            d="M5 37A27 7.5 0 0 0 59 37"
            transform="rotate(-16 32 37)"
            fill="none"
            stroke="var(--ai)"
            strokeWidth="3.4"
            strokeLinecap="round"
          />
          <Eyes mood={mood} />
          <g className="disha-needle">
            <path d="M32 1.5L35 10H29Z" fill="var(--ai)" />
            <path d="M32 18.5L35 10H29Z" fill="var(--muted-foreground)" />
            <circle cx="32" cy="10" r="1.3" fill="var(--surface)" />
          </g>
        </g>
      </svg>
    </>
  );
}
