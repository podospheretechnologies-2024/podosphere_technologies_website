import 'server-only';
import { BadBodyError, UnconfirmedPublishError } from '../../core/provider.errors';
import type {
  AuthTokenDetails,
  PublishItem,
  PublishMedia,
  PublishResult,
  PublishTarget,
  PublishThread,
} from '../../core/social-provider.interface';
import {
  ensureInstagramPublishImage,
  isMetaPostImageMime,
} from '../../../media/ensure-instagram-jpeg';
import { INSTAGRAM_FULL_VOLUME, type InstagramOptions } from '../../../../config/channel-options';
import { instagramOptionsProblem } from '../../../../config/publish-rules/instagram';
import type { GraphPage } from './graph-client';
import {
  carouselOptionParams,
  explainRefusal,
  isParameterError,
  LeftOut,
  ownPageId,
  singleOptionParams,
  slideExtras,
  type ContainerParams,
  type InstagramExtras,
} from './instagram-options';
import { MetaProviderBase } from './meta.provider.base';

const PROFILE_URL = 'https://www.instagram.com';
const MAX_CAROUSEL_ITEMS = 10;
const CONTAINER_POLL_INTERVAL_MS = 3000;
const CONTAINER_PROCESSING_TIMEOUT_MS = 10 * 60 * 1000;
const LOCAL_HOSTS = /^(localhost|127\.|0\.0\.0\.0|\[::1\])/;

interface GraphCreated {
  id: string;
}

interface ContainerStatus {
  status_code?: 'EXPIRED' | 'ERROR' | 'FINISHED' | 'IN_PROGRESS' | 'PUBLISHED';
  status?: string;
}

// Instagram Business / Creator account linked to a Facebook Page. Instagram downloads
// every file from its URL, so media has to be reachable from the internet.
export class InstagramProvider extends MetaProviderBase {
  readonly identifier = 'instagram';
  readonly name = 'Instagram';
  readonly scopes = [
    'instagram_basic',
    'instagram_content_publish',
    'instagram_manage_comments',
    // Inbox IG DM replies (Send API via linked Page).
    'instagram_manage_messages',
    // App Review: IG reach / impressions insights.
    'instagram_manage_insights',
    'pages_show_list',
    'pages_read_engagement',
    'business_management',
    // Required for POST /{page-id}/subscribed_apps when a Page is connected via IG login.
    'pages_manage_metadata',
  ] as const;
  // Meta refuses Instagram insights without it when the Page role comes from a Business Manager.
  override readonly optionalScopes = ['ads_read'] as const;
  protected readonly noAccountsMessage =
    'No Instagram account was found. Link an Instagram Business or Creator account to a Facebook Page, then reconnect and select that Page.';

  maxLength() {
    return 2200;
  }

  protected toAccounts(pages: GraphPage[], metaUserId: string): AuthTokenDetails[] {
    return pages.flatMap((page) => {
      const account = page.instagram_business_account;
      if (!account || !page.access_token) {
        return [];
      }
      return [
        {
          internalId: account.id,
          name: account.username ?? page.name,
          username: account.username,
          picture: account.profile_picture_url,
          accessToken: page.access_token,
          metadata: { metaUserId, facebookPageId: page.id },
        },
      ];
    });
  }

  async post(target: PublishTarget, item: PublishItem): Promise<PublishResult> {
    const { media: rawMedia } = item;
    if (rawMedia.length === 0) {
      throw new BadBodyError(this.identifier, 'Instagram posts need at least one image or video');
    }
    if (rawMedia.length > MAX_CAROUSEL_ITEMS) {
      throw new BadBodyError(
        this.identifier,
        `Instagram posts can have up to ${MAX_CAROUSEL_ITEMS} images or videos`
      );
    }
    rawMedia.forEach((entry) => this.assertPublishable(entry));

    // Meta's image_url publish path expects JPEG; PNG is converted first.
    const media = await Promise.all(rawMedia.map((entry) => ensureInstagramPublishImage(entry)));

    const isStory = media.some((entry) => entry.format === 'story');
    if (isStory && media.length > 1) {
      throw new BadBodyError(this.identifier, 'An Instagram story can have one image or video');
    }

    const optionsProblem = instagramOptionsProblem(item);
    if (optionsProblem) {
      throw new BadBodyError(this.identifier, optionsProblem);
    }

    const options = item.options?.instagram;
    const pageId = ownPageId(target.settings);
    const leftOut = new LeftOut();
    if (options?.locationId && options.locationId !== pageId) {
      // The channel was connected to another Page since.
      leftOut.add({ location_id: options.locationId }, null, null);
    }

    let creationId: string;
    if (media.length === 1) {
      const { fixed, extras } = singleOptionParams(options, media[0], pageId);
      const params = {
        ...this.singleParams(media[0], isStory),
        // Stories have no caption.
        caption: isStory ? undefined : item.content,
        audio_configuration: this.soundParam(options),
        ...fixed,
      };
      creationId = await this.createContainer(target, params, extras, leftOut);
    } else {
      const children: string[] = [];
      for (const [index, entry] of media.entries()) {
        const params = {
          ...(entry.type === 'video'
            ? { media_type: 'VIDEO', video_url: entry.url }
            : { image_url: entry.url }),
          is_carousel_item: true,
        };
        const extras = slideExtras(options, entry);
        children.push(await this.createContainer(target, params, extras, leftOut, index + 1));
      }
      const { fixed, extras } = carouselOptionParams(options, pageId);
      const params = {
        media_type: 'CAROUSEL',
        children: children.join(','),
        caption: item.content,
        ...fixed,
      };
      creationId = await this.createContainer(target, params, extras, leftOut);
    }

    const id = await this.publishContainer(target, creationId);
    const warning = leftOut.warning(isStory);
    return {
      releaseId: id,
      releaseUrl: await this.permalink(target, id),
      ...(warning ? { warning } : {}),
    };
  }

  // Follow-up items become comments on the first post. Comments are text only.
  async comment(
    target: PublishTarget,
    thread: PublishThread,
    item: PublishItem
  ): Promise<PublishResult> {
    const { id } = await this.graph<GraphCreated>(`${thread.rootReleaseId}/comments`, {
      action: 'publish comment',
      token: target.accessToken,
      method: 'POST',
      params: { message: item.content },
      commit: true,
    });
    return { releaseId: id, releaseUrl: await this.permalink(target, thread.rootReleaseId) };
  }

  private assertPublishable(media: PublishMedia) {
    if (media.type === 'image' && !isMetaPostImageMime(media.mimeType)) {
      throw new BadBodyError(
        this.identifier,
        'Instagram posts accept JPEG or PNG images (PNG is converted to JPEG automatically)'
      );
    }
    if (LOCAL_HOSTS.test(new URL(media.url).hostname)) {
      throw new BadBodyError(
        this.identifier,
        'Instagram downloads media from a public URL and cannot reach this computer. Set APP_URL to a public address (e.g. a Cloudflare tunnel; ngrok free tier will not work due to browser warnings).'
      );
    }
  }

  // Every feed video is published as a reel; the story format posts to the story.
  private singleParams(media: PublishMedia, isStory: boolean): ContainerParams {
    const source = media.type === 'video' ? { video_url: media.url } : { image_url: media.url };
    if (isStory) {
      return { ...source, media_type: 'STORIES' };
    }
    if (media.type === 'video') {
      return { ...source, media_type: 'REELS', share_to_feed: true };
    }
    return source;
  }

  private soundParam({
    audioId,
    audioVolume = INSTAGRAM_FULL_VOLUME,
    videoVolume = INSTAGRAM_FULL_VOLUME,
  }: InstagramOptions = {}): string | undefined {
    return audioId
      ? JSON.stringify({ audio_id: audioId, audio_volume: audioVolume, video_volume: videoVolume })
      : undefined;
  }

  // Instagram processes containers asynchronously and rejects publishing one that
  // is not finished yet.
  private async createContainer(
    target: PublishTarget,
    params: ContainerParams,
    extras: InstagramExtras,
    leftOut: LeftOut,
    slide: number | null = null
  ): Promise<string> {
    const id = await this.startContainer(target, params, extras, leftOut, slide);

    const deadline = Date.now() + CONTAINER_PROCESSING_TIMEOUT_MS;
    while (Date.now() < deadline) {
      const { status_code, status } = await this.graph<ContainerStatus>(id, {
        action: 'check media status',
        token: target.accessToken,
        params: { fields: 'status_code,status' },
      });
      if (status_code === 'FINISHED') {
        return id;
      }
      if (status_code === 'ERROR' || status_code === 'EXPIRED') {
        throw new BadBodyError(
          this.identifier,
          `Instagram could not process the media${status ? ` (${status})` : ''}`
        );
      }
      await this.wait(CONTAINER_POLL_INTERVAL_MS);
    }

    throw new BadBodyError(this.identifier, 'Instagram took too long to process the media');
  }

  // Nobody sees a container yet, so when Instagram refuses a tag, the location or an alt text it is
  // made once more without them. A post on time is worth more than a tag.
  private async startContainer(
    target: PublishTarget,
    params: ContainerParams,
    extras: InstagramExtras,
    leftOut: LeftOut,
    slide: number | null
  ): Promise<string> {
    const start = async (all: ContainerParams) => {
      const { id } = await this.graph<GraphCreated>(`${target.internalId}/media`, {
        action: 'upload media',
        token: target.accessToken,
        method: 'POST',
        params: all,
      });
      return id;
    };
    try {
      return await start({ ...params, ...extras });
    } catch (error) {
      if (!isParameterError(error)) throw error;
      if (Object.keys(extras).length === 0) throw explainRefusal(error, params);
      const id = await start(params).catch((again: unknown) => {
        throw explainRefusal(again, params);
      });
      leftOut.add(extras, slide, error);
      return id;
    }
  }

  // A container can be published only once. After an unclear answer its status shows
  // whether the post went out, and asking again for the same one cannot post twice.
  private async publishContainer(target: PublishTarget, creationId: string): Promise<string> {
    const publish = () =>
      this.graph<GraphCreated>(`${target.internalId}/media_publish`, {
        action: 'publish post',
        token: target.accessToken,
        method: 'POST',
        params: { creation_id: creationId },
        commit: true,
      });

    try {
      return (await publish()).id;
    } catch (error) {
      if (!(error instanceof UnconfirmedPublishError)) {
        throw error;
      }
      await this.wait(CONTAINER_POLL_INTERVAL_MS);
      const container = await this.graph<ContainerStatus>(creationId, {
        action: 'check media status',
        token: target.accessToken,
        params: { fields: 'status_code' },
      }).catch(() => null);
      if (container?.status_code === 'PUBLISHED') {
        // Live, but the answer with its media id was lost.
        return creationId;
      }
      if (container?.status_code !== 'FINISHED') {
        throw error;
      }
      return publish().then(
        (created) => created.id,
        () => Promise.reject(error)
      );
    }
  }

  // Best effort: the post is already live, so a missing link must not fail it.
  private async permalink(target: PublishTarget, mediaId: string): Promise<string> {
    try {
      const { permalink } = await this.graph<{ permalink?: string }>(mediaId, {
        action: 'load post link',
        token: target.accessToken,
        params: { fields: 'permalink' },
      });
      return permalink ?? PROFILE_URL;
    } catch {
      return PROFILE_URL;
    }
  }
}
