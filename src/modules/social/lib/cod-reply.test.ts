import { describe, expect, it } from 'vitest';
import { isPlainCancel, readCodAnswer } from './cod-reply';

describe('the answer to the COD question', () => {
  it.each(['NO', 'no.', ' No! ', 'N', 'nahi', 'Nahin', 'नहीं', 'No, cancel', 'Cancel order', '❌ No'])('%s is a no', (body) =>
    expect(readCodAnswer(body)).toBe('no')
  );
  it.each(['YES', 'yes.', 'Haan', 'हाँ', 'Confirm order', 'YES 👍'])('%s is a yes', (body) =>
    expect(readCodAnswer(body)).toBe('yes')
  );
  it.each(['no problem', 'No, thank you', 'no need to call', 'yes but change the address', 'when will it come', '', '👍', 'STOP'])(
    '"%s" is left to a person',
    (body) => expect(readCodAnswer(body)).toBeNull()
  );
  it('keeps "cancel" alone apart', () => {
    expect(isPlainCancel('Cancel.')).toBe(true);
    expect(readCodAnswer('Cancel')).toBeNull();
  });
});
