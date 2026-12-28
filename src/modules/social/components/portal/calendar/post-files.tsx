import { channelNames, formatDayTime } from '../../../lib/portal-calendar';
import { postFiles } from '../../../lib/portal-content.client';
import type { PortalPostItem } from '../../../types/portal-content';
import { PostChangesPanel } from '../../posts/post-changes-panel';

/** The whole post in a list: every slide to swipe through and open, videos to play, all the text. */
export function PostFiles({ item, timeZone }: { item: PortalPostItem; timeZone: string }) {
  const files = postFiles(item);
  const texts = new Map<string, PortalPostItem['channels']>();
  for (const channel of item.channels) {
    const text = [channel, ...channel.comments].map((part) => part.text).filter(Boolean);
    const key = text.join('\n\n');
    texts.set(key, [...(texts.get(key) ?? []), channel]);
  }
  return (
    <div className="space-y-3">
      {files.length > 0 && (
        <ol
          aria-label="Files of this post"
          tabIndex={0}
          className="flex snap-x snap-mandatory gap-2 overflow-x-auto overscroll-x-contain pb-2"
        >
          {files.map((file, index) => {
            const name = `${file.type === 'video' ? 'Video' : 'Picture'} ${index + 1} of ${files.length}`;
            return (
              <li key={file.url} className="w-44 shrink-0 snap-start space-y-1">
                {file.type === 'video' ? (
                  <video
                    src={file.url}
                    controls
                    playsInline
                    preload="metadata"
                    aria-label={name}
                    className="bg-surface-muted h-56 w-full rounded-lg object-contain"
                  />
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={file.url}
                    alt={file.alt ?? name}
                    loading="lazy"
                    className="bg-surface-muted h-56 w-full rounded-lg object-contain"
                  />
                )}
                <a
                  href={file.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-muted-foreground hover:text-foreground inline-flex min-h-6 items-center text-xs underline underline-offset-2"
                >
                  Open {name.toLowerCase()}
                </a>
              </li>
            );
          })}
        </ol>
      )}
      {[...texts].map(([text, channels]) => (
        <div key={text}>
          {texts.size > 1 && (
            <p className="text-muted-foreground text-xs font-medium">{channelNames(channels)}</p>
          )}
          <p className="max-h-60 overflow-y-auto break-words whitespace-pre-wrap">
            {text || 'Post without text'}
          </p>
        </div>
      ))}
      {item.changes && (
        <PostChangesPanel
          changes={item.changes}
          viewer="client"
          formatDate={(date) => formatDayTime(timeZone, date)}
        />
      )}
    </div>
  );
}
