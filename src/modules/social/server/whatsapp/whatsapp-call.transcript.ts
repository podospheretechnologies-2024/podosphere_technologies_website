import { z } from 'zod';

const CUT = 200_000;

const segmentSchema = z.object({
  speaker: z.string().nullish(),
  /** 0 is the business, 1 the customer. */
  channel: z.number().nullish(),
  text: z.string(),
});

const transcriptSchema = z.object({
  text: z.string().nullish(),
  language: z.string().nullish(),
  segments: z.array(z.unknown()).nullish(),
});

function speakerOf({ speaker, channel }: z.infer<typeof segmentSchema>): string {
  const said = speaker?.toLowerCase() ?? '';
  if (said.includes('business') || channel === 0) return 'Team';
  if (said.includes('customer') || said.includes('user') || channel === 1) return 'Customer';
  return speaker?.trim() || 'Someone';
}

/**
 * Meta's transcript as lines of "who: what", one for each turn. Only a real call can prove its exact
 * shape, so what is not as described ends up as Meta's own text and never as an error.
 */
export function readTranscript(file: string): { text: string; language: string | null } {
  let json: unknown;
  try {
    json = JSON.parse(file);
  } catch {
    return { text: file.trim().slice(0, CUT), language: null };
  }
  const inner = (json as { transcript?: unknown } | null)?.transcript ?? json;
  const transcript = transcriptSchema.safeParse(inner).data;
  if (!transcript) {
    return { text: typeof inner === 'string' ? inner.trim().slice(0, CUT) : '', language: null };
  }
  const turns: { who: string; what: string }[] = [];
  for (const part of transcript.segments ?? []) {
    const segment = segmentSchema.safeParse(part).data;
    const what = segment?.text.trim();
    if (!segment || !what) continue;
    const who = speakerOf(segment);
    const last = turns.at(-1);
    if (last?.who === who) last.what += ` ${what}`;
    else turns.push({ who, what });
  }
  const text = turns.length
    ? turns.map(({ who, what }) => `${who}: ${what}`).join('\n')
    : (transcript.text ?? '')
        .replaceAll('[Business]', 'Team:')
        .replaceAll('[Customer]', 'Customer:')
        .trim();
  return { text: text.slice(0, CUT), language: transcript.language?.slice(0, 16) ?? null };
}
