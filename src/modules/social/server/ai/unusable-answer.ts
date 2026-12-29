import { HttpError } from '@/shared/server/http-error';

/**
 * The AI service worked on the request, but there is nothing to use: it took too long, or its answer
 * was cut off or unreadable. The provider may bill for it, so asking again is not free.
 */
export class UnusableAnswerError extends HttpError {}
