import { LINKEDIN_DOCUMENT_TITLE_MAX_LENGTH } from '../channel-options';
import { countVideos, type PublishRule, type PublishRuleItem } from './types';

export const LINKEDIN_MAX_TEXT_LENGTH = 3000;
export const LINKEDIN_MAX_IMAGES = 20;
/** With one image there is nothing to swipe. */
export const LINKEDIN_DOCUMENT_MIN_IMAGES = 2;
/** What LinkedIn itself allows in a document; with one image per page a post stays far below it. */
export const LINKEDIN_DOCUMENT_MAX_PAGES = 300;

const IMAGE_TYPES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/gif']);

/**
 * LinkedIn shows a title above a document and does not take one without. When nobody typed one, it
 * is the first line of the post; '' when there is no text either.
 */
export function linkedinDocumentTitle({
  content,
  options,
}: Pick<PublishRuleItem, 'content' | 'options'>): string {
  const typed = options?.linkedin?.documentTitle?.trim();
  if (typed) return typed;
  const firstLine = content.trim().split('\n')[0].trim();
  return [...firstLine].slice(0, LINKEDIN_DOCUMENT_TITLE_MAX_LENGTH).join('').trim();
}

/** For the personal profile and the company page. */
export const linkedinProblem: PublishRule = (item) => {
  const { content, media, options } = item;
  const videos = countVideos(media);
  if (content.length > LINKEDIN_MAX_TEXT_LENGTH) {
    return `LinkedIn posts can have up to ${LINKEDIN_MAX_TEXT_LENGTH.toLocaleString('en-US')} characters`;
  }
  if (videos > 0 && media.length > 1) {
    return 'LinkedIn posts can have one video or only images';
  }
  if (media.length > LINKEDIN_MAX_IMAGES) {
    return `LinkedIn posts can have up to ${LINKEDIN_MAX_IMAGES} images`;
  }
  if (options?.linkedin?.asDocument) {
    if (videos > 0 || media.length < LINKEDIN_DOCUMENT_MIN_IMAGES) {
      return `A LinkedIn document needs ${LINKEDIN_DOCUMENT_MIN_IMAGES} to ${LINKEDIN_MAX_IMAGES} images. Add images or switch the document off`;
    }
    return linkedinDocumentTitle(item) ? null : 'Give the LinkedIn document a title';
  }
  // Pictures in a document are converted, so there every type is fine.
  const isRefused = (type: string) => type.startsWith('image/') && !IMAGE_TYPES.has(type);
  if (media.some(({ mimeType }) => isRefused(mimeType?.toLowerCase() ?? ''))) {
    return 'LinkedIn accepts JPEG, PNG or GIF images only';
  }
  return null;
};
