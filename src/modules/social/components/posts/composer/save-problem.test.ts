import { describe, expect, it } from 'vitest';
import { unfinishedNameProblem } from '../../../lib/tag-pins';
import { saveProblem } from './save-problem';

const good = { type: 'schedule', channels: 1, date: '2027-01-08T10:30', refused: null } as const;

describe('saveProblem', () => {
  it('lets a good post through, and a draft that a channel would refuse', () => {
    expect(saveProblem({ ...good, unfinished: [] })).toBeNull();
    expect(saveProblem({ ...good, type: 'now', date: '', unfinished: [] })).toBeNull();
    const refused = 'Shop: too long';
    expect(saveProblem({ ...good, refused, unfinished: [] })).toBe(refused);
    expect(saveProblem({ ...good, type: 'draft', refused, unfinished: [] })).toBeNull();
  });

  it('needs a channel and a time', () => {
    expect(saveProblem({ ...good, channels: 0, unfinished: [] })).toMatch(/channel/);
    expect(saveProblem({ ...good, type: 'draft', date: '', unfinished: [] })).toMatch(/date/);
  });

  it.each(['draft', 'schedule', 'now'] as const)(
    'stops %s for a name that is typed wrong or not added',
    (type) => {
      const wrong = unfinishedNameProblem('Collaborators', 'asha decor', [])!;
      expect(saveProblem({ ...good, type, unfinished: [wrong] })).toMatch(
        /^Collaborators: "asha decor" was not added.*only letters.*empty the field$/
      );
      const waiting = unfinishedNameProblem('Tag people', ' @asha ', ['ravi'])!;
      expect(saveProblem({ ...good, type, unfinished: [waiting] })).toMatch(
        /^Tag people: "@asha" is typed but not added yet/
      );
    }
  );

  it('has nothing against an empty field', () => {
    expect(unfinishedNameProblem('Collaborators', '  ', ['asha'])).toBeNull();
    expect(unfinishedNameProblem('Collaborators', '@asha', ['asha'])).toMatch(/here already/);
  });
});
