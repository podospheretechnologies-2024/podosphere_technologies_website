import 'server-only';
import type { ClipOptions } from '../../types/ai-media';

/** The team's description plus the rules every clip follows. */
export function clipPrompt(description: string, options: ClipOptions, realPerson: boolean): string {
  const { dialogue, dialogueLanguage, referenceMediaId } = options;
  return [
    description,
    dialogue
      ? `One person speaks clearly to the camera in ${dialogueLanguage ?? 'Hinglish'}, with an Indian accent and matching lip movement, and says exactly: "${dialogue}"`
      : 'Nobody speaks. Only natural sound of the place.',
    referenceMediaId
      ? realPerson
        ? 'The person in the reference picture agreed to this. Keep their face, body and clothes as they are, in an everyday, respectful scene.'
        : 'Keep the object or place in the reference picture exactly as it is.'
      : '',
    realPerson
      ? 'Everyone else is an invented adult who looks like no real or famous person.'
      : 'Every person is an invented adult who looks like no real or famous person.',
    'No written text, captions, logos or watermarks in the picture.',
  ]
    .filter(Boolean)
    .join('\n');
}
