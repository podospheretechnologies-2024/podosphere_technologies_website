import type { ReactNode } from 'react';
import { cn } from '@/shared/lib/cn';
import { initials, platformName } from '../../lib/inbox.client';

// Solid fills with white text read well on both the dark and light workspace.
const AVATAR_TONES = [
  'bg-emerald-700',
  'bg-sky-700',
  'bg-violet-600',
  'bg-amber-700',
  'bg-rose-600',
  'bg-teal-700',
  'bg-indigo-600',
];

function avatarTone(seed: string) {
  let hash = 0;
  for (const char of seed) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return AVATAR_TONES[hash % AVATAR_TONES.length];
}

export function ChatAvatar({
  id,
  name,
  platform,
  mark = platform && (
    <PlatformMark platform={platform} className="absolute -right-0.5 -bottom-0.5" />
  ),
  size = 'md',
}: {
  id: string;
  name: string | null;
  platform?: string;
  /** Small sign in the corner. Shows the platform unless something else is given. */
  mark?: ReactNode;
  size?: 'sm' | 'md';
}) {
  return (
    <span className="relative shrink-0">
      <span
        aria-hidden
        className={cn(
          'flex items-center justify-center rounded-full font-semibold text-white',
          avatarTone(id),
          size === 'md' ? 'size-11 text-sm' : 'size-9 text-xs'
        )}
      >
        {initials(name)}
      </span>
      {mark}
    </span>
  );
}

// lucide has no brand icons, so each platform is a letter in its own colour.
export function PlatformMark({ platform, className }: { platform: string; className?: string }) {
  return (
    <span
      role="img"
      aria-label={platformName(platform)}
      title={platformName(platform)}
      className={cn(
        'ring-surface flex size-4 shrink-0 items-center justify-center rounded-full text-[9px] font-bold text-white ring-2',
        platform === 'instagram' && 'bg-pink-600',
        platform === 'facebook' && 'bg-blue-600',
        platform === 'website' && 'rounded-[4px] bg-teal-700',
        !['instagram', 'facebook', 'website'].includes(platform) && 'bg-zinc-600',
        className
      )}
    >
      {platform === 'instagram' ? 'ig' : platform.slice(0, 1)}
    </span>
  );
}
