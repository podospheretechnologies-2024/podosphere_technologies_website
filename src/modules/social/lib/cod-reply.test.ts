import { describe, expect, it } from 'vitest';
import { readCodAnswer } from './cod-reply';

describe('the answer to the COD question', () => {
  it.each(['NO', 'no.', ' No! ', 'N', 'nahi', 'Nahin', 'नहीं', 'Cancel order', '❌ No'])('%s is a no', (body) =>
    expect(readCodAnswer(body)).toBe('no')
  );
  it.each(['YES', 'yes.', 'Haan', 'हाँ', 'Confirm order', 'YES 👍'])('%s is a yes', (body) =>
    expect(readCodAnswer(body)).toBe('yes')
  );
  it.each([
    'Cancel',
    'no cancel order',
    'No, cancel',
    'cancel karo',
    'nahi chahiye',
    "I don't want it",
    'no thanks',
    'no problem',
    'cancel mat karna',
    'nhi chahiye',
    'cancle kar do',
    'order canceled',
    'not interested',
    'रद्द करो',
    'ना',
  ])('"%s" is for a person to read', (body) => expect(readCodAnswer(body)).toBe('unclear'));
  it.each(['when will it come', '', '👍', 'STOP', 'yes but change the address', 'November'])('"%s" is no answer', (body) =>
    expect(readCodAnswer(body)).toBeNull()
  );
  it('trusts a button that says so', () => {
    expect(readCodAnswer('No, cancel', true)).toBe('no');
    expect(readCodAnswer('Cancel', true)).toBe('no');
  });
});
