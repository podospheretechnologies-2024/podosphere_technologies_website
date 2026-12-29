import { hiddenLikesText, type CompareRow } from '../../../lib/research-data';
import { shortNumber, trendDateLabel } from '../../../lib/trends.client';
import type { AccountNumbers, CompareAccount, ComparePost } from '../../../types/research';
import { Pill } from '../../growth/growth-ui';

/** What the person wants to take off the list. */
export interface Removing {
  kind: 'account' | 'site';
  id: string;
  name: string;
}

export function AccountName({ account: { handle, isOurs } }: { account: CompareAccount }) {
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <a
        href={`https://www.instagram.com/${encodeURIComponent(handle.slice(1))}/`}
        target="_blank"
        rel="noopener noreferrer"
        className="focus-visible:outline-primary min-w-0 rounded font-semibold break-all hover:underline focus-visible:outline-2"
      >
        {handle}
        <span className="sr-only"> (opens in a new tab)</span>
      </a>
      {isOurs && <Pill tone="info">Our account</Pill>}
    </span>
  );
}

export function CompareValue({
  row,
  numbers,
  isHighest,
}: {
  row: CompareRow;
  numbers: AccountNumbers;
  isHighest: boolean;
}) {
  const text = row.text(numbers);
  if (text === null) return <span className="text-muted-foreground">{row.missing(numbers)}</span>;
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
      <span className={isHighest ? 'font-semibold' : undefined}>{text}</span>
      {isHighest && <Pill tone="good">Highest</Pill>}
    </span>
  );
}

/** Of which day the numbers are, and what is wrong or left out. */
export function AccountState({ account }: { account: CompareAccount }) {
  const { readAt, problem, numbers } = account;
  const hidden = numbers && hiddenLikesText(numbers);
  return (
    <div className="space-y-1 text-xs font-normal">
      {readAt && <p className="text-muted-foreground">Numbers of {trendDateLabel(readAt)}</p>}
      {hidden && <p className="text-muted-foreground">{hidden}</p>}
      {problem && <p className="text-warning break-words">{problem}</p>}
    </div>
  );
}

const KIND_LABEL: Record<ComparePost['kind'], string> = {
  reel: 'Reel',
  carousel: 'Carousel',
  picture: 'Picture',
};

export function TopPosts({ account: { top, handle } }: { account: CompareAccount }) {
  if (top.length === 0) return null;
  return (
    <div className="min-w-0 space-y-1">
      <h4 className="text-sm font-medium">
        Best posts<span className="sr-only"> of {handle}</span>
      </h4>
      <ol className="divide-border divide-y">
        {top.map((post, index) => (
          <li key={`${post.link}:${index}`} className="min-w-0 py-2 text-sm first:pt-1 last:pb-0">
            <p className="line-clamp-2 break-words">{post.text ?? 'Post without a text'}</p>
            <div className="text-muted-foreground flex flex-wrap items-center gap-x-2 text-xs">
              <span>
                {KIND_LABEL[post.kind]} ·{' '}
                {post.likes === null ? 'likes hidden' : `${shortNumber(post.likes)} likes`} ·{' '}
                {shortNumber(post.comments)} comments · {trendDateLabel(post.date)}
              </span>
              {post.link && (
                <a
                  href={post.link}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-primary focus-visible:outline-primary -my-1 inline-flex min-h-10 items-center rounded font-medium hover:underline focus-visible:outline-2"
                >
                  See the post
                  <span className="sr-only">
                    {' '}
                    {index + 1} of {handle} (opens in a new tab)
                  </span>
                </a>
              )}
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}
