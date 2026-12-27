import { describe, expect, it } from 'vitest';
import { fillSavedReply } from './saved-reply-vars';

const values = { contactName: 'Asha Verma', clientName: 'Blue Lotus Studio', userName: 'Riya Sen' };
const greet = (contactName: string | null) =>
  fillSavedReply('Hi {name}', { ...values, contactName });

describe('fillSavedReply', () => {
  it('fills in every variable, as often as it is used', () => {
    expect(fillSavedReply('Hi {name}, {me} from {client}. Thanks {name}!', values)).toBe(
      'Hi Asha, Riya from Blue Lotus Studio. Thanks Asha!'
    );
  });

  it('says "there" when the name is not known', () => {
    for (const name of [null, '', '  ', '17841400000000001', 'Website visitor 3F2A', '🌸']) {
      expect(greet(name)).toBe('Hi there');
    }
    expect(greet('3f2a9c1e-0b7d-4a55-9e1f-2c6d8b7a1234')).toBe('Hi there');
  });

  it('takes the first real word of a name, in any script', () => {
    expect(greet('🌸 Asha 🌸')).toBe('Hi Asha');
    expect(greet('Verma, Asha')).toBe('Hi Verma');
    expect(greet('प्रीति शर्मा')).toBe('Hi प्रीति');
    expect(greet('asha.verma_92')).toBe('Hi asha.verma_92');
  });

  it('removes an unknown client or user without leaving a gap', () => {
    const unknown = { contactName: 'Asha', clientName: null, userName: '' };
    expect(fillSavedReply('Hi {name}, this is {client} support.', unknown)).toBe(
      'Hi Asha, this is support.'
    );
    expect(fillSavedReply('Thanks.\n{client} {me} team {me}', unknown)).toBe('Thanks.\nteam');
    expect(fillSavedReply('Ask {me}, any time', unknown)).toBe('Ask, any time');
  });

  it('leaves other braces and odd names alone', () => {
    expect(fillSavedReply('{Name} { name } {order} {}', values)).toBe('{Name} { name } {order} {}');
    expect(fillSavedReply('{client}', { ...values, clientName: '$& {me}' })).toBe('$& {me}');
  });
});
