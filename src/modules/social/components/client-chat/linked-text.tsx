import { linkParts } from '../../lib/safe-url';

/** Plain text with clickable http(s) links. React escapes everything; no HTML is rendered. */
export function LinkedText({ text }: { text: string }) {
  return linkParts(text).map((part, index) =>
    part.href ? (
      <a
        key={index}
        href={part.href}
        target="_blank"
        rel="noopener noreferrer nofollow"
        className="underline underline-offset-2 [overflow-wrap:anywhere]"
      >
        {part.text}
      </a>
    ) : (
      <span key={index}>{part.text}</span>
    )
  );
}
