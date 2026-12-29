import 'server-only';
import {
  LINKEDIN_MAX_TEXT_LENGTH,
  linkedinDocumentTitle,
  linkedinProblem,
} from '../../../../config/publish-rules/linkedin';
import { openFile } from '../../core/media-file';
import {
  BadBodyError,
  RefreshTokenError,
  TransientProviderError,
  UnconfirmedPublishError,
} from '../../core/provider.errors';
import {
  SocialProviderBase,
  type ProviderErrorClassification,
} from '../../core/social-provider.base';
import type {
  AuthenticateParams,
  GeneratedAuthUrl,
  PublishItem,
  PublishMedia,
  PublishResult,
  PublishTarget,
  PublishThread,
} from '../../core/social-provider.interface';
import { ImagePageError, imagesToPdf } from './images-to-pdf';
import { linkedinImage } from './linkedin-image';

const AUTHORIZE_URL = 'https://www.linkedin.com/oauth/v2/authorization';
const TOKEN_URL = 'https://www.linkedin.com/oauth/v2/accessToken';
const REST_URL = 'https://api.linkedin.com/rest';
const POST_URL = 'https://www.linkedin.com/feed/update';

/**
 * LinkedIn brings out a version of its REST API every month and retires each after about a year;
 * from then on every request fails with 426. Move this on before November 2027.
 */
export const LINKEDIN_API_VERSION = '202611';

const FIRST_WAIT_MS = 3000;
const LONGEST_WAIT_MS = 30 * 1000;
const IMAGE_TIMEOUT_MS = 3 * 60 * 1000;
const PROCESSING_TIMEOUT_MS = 10 * 60 * 1000;

// Characters with a meaning in LinkedIn's "little text" format; they must be
// escaped or the text is cut off / rejected. Only the text of a post has this format.
const LITTLE_TEXT_RESERVED = /[\\<>#~_|[\]*(){}@]/g;

// How LinkedIn turns a post away whose file it is still working on.
const MEDIA_NOT_READY =
  /WAITING[_ ]UPLOAD|ASSET_PROCESSING(?!_FAILED)|still processing|being processed|not ready/i;

type UploadKind = 'images' | 'videos' | 'documents';

export interface LinkedInToken {
  access_token: string;
  expires_in: number;
  refresh_token?: string;
  /** Comma separated, although it is asked for with spaces. */
  scope?: string;
}

interface UploadStart {
  uploadUrl?: string;
  image?: string;
  video?: string;
  document?: string;
  uploadToken?: string;
  uploadInstructions?: { uploadUrl: string; firstByte: number; lastByte: number }[];
}

interface MediaStatus {
  status?: 'WAITING_UPLOAD' | 'PROCESSING' | 'AVAILABLE' | 'PROCESSING_FAILED';
}

interface LinkedInComment {
  id?: string;
  commentUrn?: string;
  $URN?: string;
}

type MediaRef = { id: string; altText?: string; title?: string };
type PostContent = { media: MediaRef } | { multiImage: { images: MediaRef[] } };

function escapeLittleText(text: string): string {
  return text.replace(LITTLE_TEXT_RESERVED, (char) => `\\${char}`);
}

/** The same bytes without a copy: a video can be hundreds of MB. */
function bytesOf(file: Buffer): Uint8Array<ArrayBuffer> {
  return new Uint8Array(file.buffer as ArrayBuffer, file.byteOffset, file.byteLength);
}

/** Everything a personal profile and a company page have in common; they differ in who posts. */
export abstract class LinkedInProviderBase extends SocialProviderBase {
  /** Client id first, then the client secret. */
  abstract override readonly requiredEnv: readonly [string, string];
  override readonly refreshWait = true;

  /** The URN that posts, comments and owns the uploads. */
  protected abstract author(target: PublishTarget): string;
  /** A personal login may upload images but not look at them afterwards. */
  protected abstract readonly canReadImages: boolean;

  maxLength() {
    return LINKEDIN_MAX_TEXT_LENGTH;
  }

  async generateAuthUrl(redirectUri: string): Promise<GeneratedAuthUrl> {
    const state = this.createState();
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: this.getEnv(this.requiredEnv[0]),
      redirect_uri: redirectUri,
      state,
      scope: this.scopes.join(' '),
    });

    return { url: `${AUTHORIZE_URL}?${params}`, state, codeVerifier: '' };
  }

  async post(target: PublishTarget, item: PublishItem): Promise<PublishResult> {
    const problem = linkedinProblem(item);
    if (problem) throw new BadBodyError(this.identifier, problem);

    const content = await this.uploadContent(target, item);
    const isImage = item.media[0]?.type === 'image' && !item.options?.linkedin?.asDocument;
    const response = await this.whenReady(
      () => this.sendPost(target, item, content),
      isImage ? IMAGE_TIMEOUT_MS : PROCESSING_TIMEOUT_MS
    );

    const releaseId = response.headers.get('x-restli-id');
    // The post is live, so it must not look like one that can be sent again.
    if (!releaseId) throw new UnconfirmedPublishError(this.identifier, this.name);

    return { releaseId, releaseUrl: `${POST_URL}/${releaseId}` };
  }

  // Follow-up items become comments on the first post. The comments API is text
  // only, so media attached to a comment is not sent.
  async comment(
    target: PublishTarget,
    thread: PublishThread,
    item: PublishItem
  ): Promise<PublishResult> {
    const response = await this.fetch(
      `${REST_URL}/socialActions/${encodeURIComponent(thread.rootReleaseId)}/comments`,
      {
        action: 'publish comment',
        commit: true,
        method: 'POST',
        headers: this.restHeaders(target.accessToken),
        body: JSON.stringify({
          actor: this.author(target),
          object: thread.rootReleaseId,
          message: { text: item.content },
        }),
      }
    );

    const comment = (await response.json().catch(() => ({}))) as LinkedInComment;
    const releaseId = comment.commentUrn ?? comment.$URN ?? comment.id;
    if (!releaseId) throw new UnconfirmedPublishError(this.identifier, this.name);

    return {
      releaseId,
      releaseUrl: `${POST_URL}/${thread.rootReleaseId}?commentUrn=${encodeURIComponent(releaseId)}`,
    };
  }

  /** Reads `path` of the REST API, e.g. `networkSizes/...`. */
  async read<T>(accessToken: string, path: string, action: string): Promise<T> {
    const response = await this.fetch(`${REST_URL}/${path}`, {
      action,
      headers: this.restHeaders(accessToken),
    });
    return (await response.json()) as T;
  }

  protected override classifyError(
    body: string,
    status: number
  ): ProviderErrorClassification | undefined {
    if (status === 426) {
      return {
        kind: 'bad-body',
        message:
          'LinkedIn has retired the version of its API that Podo Social uses. Podo Social needs an update before anything can go to LinkedIn.',
      };
    }
    if (body.includes('invalid_client')) {
      return {
        kind: 'bad-body',
        message: `LinkedIn does not accept the keys of the app. Check ${this.requiredEnv.join(' and ')}.`,
      };
    }
    if (status === 401) {
      return {
        kind: 'refresh-token',
        message: 'The LinkedIn login has ended. Reconnect the channel.',
      };
    }
    if (body.includes('MEDIA_ASSET_PROCESSING_FAILED')) {
      return { kind: 'bad-body', message: 'LinkedIn could not process the uploaded media' };
    }
    return undefined;
  }

  protected async exchangeCode({ code, redirectUri }: AuthenticateParams): Promise<LinkedInToken> {
    const token = await this.requestToken(
      { grant_type: 'authorization_code', code, redirect_uri: redirectUri },
      'exchange code'
    );
    this.checkScopes(token.scope);
    return token;
  }

  /** Only works for the few apps that LinkedIn gives refresh tokens. */
  protected async renewToken(refreshToken: string): Promise<LinkedInToken> {
    const token = await this.requestToken(
      { grant_type: 'refresh_token', refresh_token: refreshToken },
      'refresh token'
    );
    return { ...token, refresh_token: token.refresh_token ?? refreshToken };
  }

  private async requestToken(
    params: Record<string, string>,
    action: string
  ): Promise<LinkedInToken> {
    const response = await this.fetch(TOKEN_URL, {
      action,
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        ...params,
        client_id: this.getEnv(this.requiredEnv[0]),
        client_secret: this.getEnv(this.requiredEnv[1]),
      }),
    });

    return (await response.json()) as LinkedInToken;
  }

  private restHeaders(accessToken: string): Record<string, string> {
    return {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      'LinkedIn-Version': LINKEDIN_API_VERSION,
      'X-Restli-Protocol-Version': '2.0.0',
    };
  }

  /**
   * One try to create the post; undefined when LinkedIn turned it away because a file is not ready.
   * Only a clear refusal counts as that. Without an answer, or after a server error, the post may
   * be live, so `fetch` throws an error that is never tried again.
   */
  private async sendPost(
    target: PublishTarget,
    item: PublishItem,
    content: PostContent | undefined
  ): Promise<Response | undefined> {
    try {
      return await this.fetch(`${REST_URL}/posts`, {
        action: 'publish post',
        commit: true,
        method: 'POST',
        headers: this.restHeaders(target.accessToken),
        body: JSON.stringify({
          author: this.author(target),
          commentary: escapeLittleText(item.content),
          visibility: 'PUBLIC',
          distribution: {
            feedDistribution: 'MAIN_FEED',
            targetEntities: [],
            thirdPartyDistributionChannels: [],
          },
          ...(content ? { content } : {}),
          lifecycleState: 'PUBLISHED',
          isReshareDisabledByAuthor: false,
        }),
      });
    } catch (error) {
      if (content && error instanceof BadBodyError && MEDIA_NOT_READY.test(error.body ?? '')) {
        return undefined;
      }
      throw error;
    }
  }

  /** Tries until there is an answer, with longer and longer waits: LinkedIn counts every request. */
  private async whenReady<T>(attempt: () => Promise<T | undefined>, timeoutMs: number): Promise<T> {
    const deadline = Date.now() + timeoutMs;
    for (let delay = FIRST_WAIT_MS; ; delay = Math.min(delay * 1.5, LONGEST_WAIT_MS)) {
      const result = await attempt();
      if (result !== undefined) return result;
      if (Date.now() + delay > deadline) {
        throw new BadBodyError(this.identifier, 'LinkedIn took too long to process the media');
      }
      await this.wait(delay);
    }
  }

  private async uploadContent(
    target: PublishTarget,
    item: PublishItem
  ): Promise<PostContent | undefined> {
    const { media, options } = item;
    if (options?.linkedin?.asDocument) {
      const title = linkedinDocumentTitle({ ...item, content: item.writtenContent ?? item.content });
      return { media: { id: await this.uploadDocument(target, media, title), title } };
    }

    const refs: MediaRef[] = [];
    for (const file of media) {
      const id = await (file.type === 'video'
        ? this.uploadVideo(target, file)
        : this.uploadImage(target, file));
      refs.push(file.alt ? { id, altText: file.alt } : { id });
    }
    if (refs.length > 1) return { multiImage: { images: refs } };
    return refs.length === 1 ? { media: refs[0] } : undefined;
  }

  private async uploadImage(target: PublishTarget, media: PublishMedia): Promise<string> {
    const file = await linkedinImage(media).catch((error: unknown) => {
      if (error instanceof ImagePageError) throw new BadBodyError(this.identifier, error.message);
      throw error;
    });
    const { image, uploadUrl } = await this.startUpload(target, 'images');
    if (!image || !uploadUrl) throw this.uploadRefused('image');
    await this.put(target, uploadUrl, bytesOf(file.data), file.mimeType, 'upload image');
    if (this.canReadImages) await this.waitUntilAvailable(target, 'images', image);
    return image;
  }

  private async uploadDocument(
    target: PublishTarget,
    images: PublishMedia[],
    title: string
  ): Promise<string> {
    const pdf = await imagesToPdf(images, title).catch((error: unknown) => {
      if (error instanceof ImagePageError) throw new BadBodyError(this.identifier, error.message);
      throw error;
    });
    const { document, uploadUrl } = await this.startUpload(target, 'documents');
    if (!document || !uploadUrl) throw this.uploadRefused('document');
    await this.put(target, uploadUrl, bytesOf(pdf), 'application/pdf', 'upload document');
    await this.waitUntilAvailable(target, 'documents', document);
    return document;
  }

  // Videos are split into the byte ranges LinkedIn asks for and confirmed with the returned etags.
  // Each part is only read from disk while it is sent.
  private async uploadVideo(target: PublishTarget, media: PublishMedia): Promise<string> {
    const file = await openFile(media);
    const { video, uploadInstructions, uploadToken } = await this.startUpload(target, 'videos', {
      fileSizeBytes: file.size,
      uploadCaptions: false,
      uploadThumbnail: false,
    });
    if (!video) throw this.uploadRefused('video');

    const partIds: string[] = [];
    for (const part of uploadInstructions ?? []) {
      const response = await this.put(
        target,
        part.uploadUrl,
        file.slice(part.firstByte, part.lastByte + 1),
        'application/octet-stream',
        'upload video'
      );
      partIds.push(response.headers.get('etag')?.replace(/^"|"$/g, '') ?? '');
    }

    await this.fetch(`${REST_URL}/videos?action=finalizeUpload`, {
      action: 'finish video upload',
      method: 'POST',
      headers: this.restHeaders(target.accessToken),
      body: JSON.stringify({
        finalizeUploadRequest: { video, uploadToken: uploadToken ?? '', uploadedPartIds: partIds },
      }),
    });
    await this.waitUntilAvailable(target, 'videos', video);
    return video;
  }

  private uploadRefused(what: string): BadBodyError {
    return new BadBodyError(this.identifier, `LinkedIn refused the ${what} upload`);
  }

  private async startUpload(
    target: PublishTarget,
    kind: UploadKind,
    details: Record<string, unknown> = {}
  ): Promise<UploadStart> {
    const response = await this.fetch(`${REST_URL}/${kind}?action=initializeUpload`, {
      action: `start ${kind.slice(0, -1)} upload`,
      method: 'POST',
      headers: this.restHeaders(target.accessToken),
      body: JSON.stringify({
        initializeUploadRequest: { owner: this.author(target), ...details },
      }),
    });
    return ((await response.json()) as { value: UploadStart }).value;
  }

  private async put(
    target: PublishTarget,
    url: string,
    body: Uint8Array<ArrayBuffer> | Blob,
    contentType: string,
    action: string
  ): Promise<Response> {
    try {
      return await this.fetch(url, {
        action,
        method: 'PUT',
        headers: { Authorization: `Bearer ${target.accessToken}`, 'Content-Type': contentType },
        body,
      });
    } catch (error) {
      // The address has a key of its own: a 401 here says that it ran out, not the login.
      if (error instanceof RefreshTokenError) {
        throw new TransientProviderError(this.identifier, `LinkedIn ${action} failed`, error.body);
      }
      throw error;
    }
  }

  /**
   * LinkedIn processes uploads after they are in, and turns a post away whose file is not ready.
   * LinkedIn does not say whether every login may look at its own video or document. When it
   * refuses to tell, creating the post finds out (see `sendPost`).
   */
  private async waitUntilAvailable(target: PublishTarget, kind: UploadKind, urn: string) {
    await this.whenReady(async () => {
      let status: MediaStatus['status'];
      try {
        ({ status } = await this.read<MediaStatus>(
          target.accessToken,
          `${kind}/${encodeURIComponent(urn)}`,
          'check media status'
        ));
      } catch (error) {
        if (error instanceof BadBodyError) return true;
        throw error;
      }
      if (status === 'PROCESSING_FAILED') {
        throw new BadBodyError(this.identifier, 'LinkedIn could not process the uploaded media');
      }
      return status === 'AVAILABLE' || undefined;
    }, PROCESSING_TIMEOUT_MS);
  }
}
