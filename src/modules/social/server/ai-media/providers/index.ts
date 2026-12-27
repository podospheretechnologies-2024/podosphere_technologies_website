import 'server-only';
import { geminiMedia } from './gemini';
import type { AiMediaProvider } from './types';

const providers: Record<string, AiMediaProvider> = { [geminiMedia.id]: geminiMedia };

/** The service new runs use. */
export const currentProvider = geminiMedia;

export function providerById(id: string): AiMediaProvider | undefined {
  return providers[id];
}
