import 'server-only';
import type { z } from 'zod';
import type { AiProvider } from '../../../config/ai';

// Provider list + guard live in client-safe config/ai.ts; re-exported here for server callers.
export type { AiProvider };

/** A provider + key + model resolved for one request (DB config or .env fallback). */
export interface ResolvedAiConfig {
  provider: AiProvider;
  apiKey: string;
  model: string;
}

export type ClaudeVisionMime = 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp';

export interface AskImage {
  mimeType: ClaudeVisionMime;
  /** Raw image bytes (base64-encoded for the API). */
  data: Buffer;
}

/** A video that is stored with Google already. Only Gemini can watch one. */
export interface AskVideo {
  /** Address of the file in the Gemini Files API. */
  uri: string;
  mimeType: string;
  /** Pictures per second the model looks at. */
  fps: number;
}

export type HistoryTurn = { role: 'user' | 'assistant'; content: string };

/** Everything a provider adapter needs for one structured call. `system` parts join for
 *  OpenAI/Gemini; the Anthropic adapter caches the final part. */
export interface StructuredAsk {
  system: string[];
  task: string;
  input: string;
  images?: AskImage[];
  video?: AskVideo;
  /** A long answer is expected (a report, a month of posts), so it gets more time and room. */
  isLong?: boolean;
  history?: HistoryTurn[];
  effort: 'low' | 'medium' | 'high';
  schema: z.ZodType;
  /** Stable label used where a provider needs a schema name (OpenAI json_schema). */
  schemaName: string;
}

export interface ProviderUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

/** Usage is returned even on refusal/empty so the caller can still bill the tokens spent. */
export interface StructuredResult {
  model: string;
  usage: ProviderUsage;
  outcome:
    | { kind: 'ok'; parsed: unknown }
    | { kind: 'refusal' }
    /** Cut off at the limit of what one answer can hold. */
    | { kind: 'too-long' }
    | { kind: 'empty' };
}

export type StructuredFn = (cfg: ResolvedAiConfig, ask: StructuredAsk) => Promise<StructuredResult>;
