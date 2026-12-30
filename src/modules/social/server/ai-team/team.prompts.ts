import type { AiTeamPrompt } from '../../types/ai-team';
import { makeTask } from './make.prompt';
import { replyTask } from './message.prompt';
import { RESEARCH_TASK } from './research.prompt';
import { REVIEW_TASK } from './review.prompt';

/** The real instructions of each role, for a team that wants to learn how to write them. */
export function teamPrompts(): AiTeamPrompt[] {
  return [
    {
      role: 'RESEARCHER',
      title: 'Read competitors and suggest our own version',
      text: RESEARCH_TASK,
    },
    { role: 'MAKER', title: 'Make a carousel', text: makeTask('carousel') },
    { role: 'MAKER', title: 'Make one picture', text: makeTask('picture') },
    { role: 'MAKER', title: 'Write a reel script', text: makeTask('reel') },
    { role: 'REVIEWER', title: 'Check a post before the client sees it', text: REVIEW_TASK },
    { role: 'CLIENT_HELPER', title: 'Answer the client', text: replyTask('hinglish') },
  ];
}
