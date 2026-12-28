/** AI suggestions for one post, shown in the composer; see server/ai/post-helper.service.ts. */
export const POST_HELPER_API_ROUTE = '/api/social/ai/post-helper';

export const POST_HELPER_LIMITS = {
  opening: 150,
  keywords: 6,
  keyword: 60,
  keywordLine: 220,
  /** Instagram takes 5 hashtags per post; more than that would be refused or ignored. */
  hashtags: 5,
  firstComment: 300,
  altText: 300,
  why: 160,
} as const;

/** Posts in one work file, and the size of an answers file. */
export const POST_HELPER_MAX_JOBS = 40;
export const POST_HELPER_MAX_FILE_BYTES = 1024 * 1024;
