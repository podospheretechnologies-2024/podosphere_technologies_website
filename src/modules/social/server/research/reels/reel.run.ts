import 'server-only';
import type { SocialAiTeamJob } from '@/generated/prisma/client';
import { getServerEnv } from '@/shared/lib/env';
import type { ClientScope } from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import type { ReelBreakdown } from '../../../types/research';
import { aiSettingsService } from '../../ai/ai-settings.service';
import { askAI } from '../../ai/claude.client';
import { getStorage } from '../../storage/storage.factory';
import { withGeminiFile } from './gemini-file';
import { cleanBreakdown, reelFps, ReelFormat, reelInput, REEL_TASK } from './reel.prompt';
import { NO_VIDEO_LEFT, studyOfJob, videoKey } from './reel.store';

const MIME_TYPE = 'video/mp4';

export const NO_WATCH_KEY =
  'Only Gemini can watch and listen to a video. Add a Gemini key for this client on the AI assistant page.';

/** Only Gemini can watch. Null when no Gemini key is there. */
export async function resolveWatcher(scope: ClientScope) {
  const [key, text] = await Promise.all([
    aiSettingsService.resolveGeminiKey(scope),
    // No key for text at all is no reason to stop: the Gemini key counts here.
    aiSettingsService.resolveTextConfig(scope).catch(() => null),
  ]);
  if (!key) return null;
  return {
    isClients: key.source === 'client',
    config: {
      provider: 'gemini' as const,
      apiKey: key.apiKey,
      model: text?.provider === 'gemini' ? text.model : getServerEnv().GEMINI_MODEL,
    },
  };
}

/** Watches and listens to one reel. Runs in the worker; the job is REEL "reel:<study id>". */
export async function runReel(job: SocialAiTeamJob): Promise<ReelBreakdown> {
  const scope: ClientScope = {
    organizationId: job.organizationId,
    customerIds: [job.customerId],
  };
  const study = await studyOfJob(job);
  const key = videoKey(study);
  if (!key || !study.seconds) throw new HttpError(409, NO_VIDEO_LEFT);
  const seconds = study.seconds;
  const watcher = await resolveWatcher(scope);
  if (!watcher) throw new HttpError(422, NO_WATCH_KEY);

  const video = await getStorage()
    .openPrivate(key)
    .catch((error) => {
      console.error('[reels] the private copy could not be opened', error);
      throw new HttpError(409, NO_VIDEO_LEFT);
    });
  const answer = await withGeminiFile(watcher.config.apiKey, video, MIME_TYPE, (uri) =>
    askAI({
      scope,
      feature: 'team-reel',
      schema: ReelFormat,
      task: REEL_TASK,
      input: reelInput(seconds, study.caption),
      video: { uri, mimeType: MIME_TYPE, fps: reelFps(seconds) },
      config: watcher.config,
      // It describes somebody else's reel, so the facts of our client do not belong in it.
      brandKit: 'omit',
    })
  );
  const breakdown = cleanBreakdown(answer, seconds);
  if (!breakdown) {
    throw new HttpError(422, 'The AI could not make out a scene in this video. Try another file.');
  }
  return breakdown;
}
