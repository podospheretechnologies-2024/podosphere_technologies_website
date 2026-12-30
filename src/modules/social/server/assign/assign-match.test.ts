import { describe, expect, it } from 'vitest';
import { countryOfAnswer, countryOfNumber } from '../../lib/countries';
import {
  countryOfContact,
  countryOfLead,
  matchRule,
  nextInTurn,
  type AssignSubject,
} from './assign-match';

const rule = (name: string, conditions: object = {}) => ({
  name,
  active: true,
  channels: [] as string[],
  countries: [] as string[],
  productWords: [] as string[],
  ...conditions,
});
const subject = (partial: Partial<AssignSubject> = {}): AssignSubject => ({
  channels: ['whatsapp'],
  country: 'IN',
  texts: [],
  ...partial,
});

describe('country', () => {
  it.each([
    ['919812345678', 'IN'],
    ['971501234567', 'AE'],
    ['12025550123', 'US'],
    // Longer starts win over the "1" and "7" that they share.
    ['14165550123', 'CA'],
    ['18765550123', 'JM'],
    ['79161234567', 'RU'],
    ['77011234567', 'KZ'],
    ['0000', null],
  ])('of %s is %s', (digits, country) => expect(countryOfNumber(digits)).toBe(country));

  it('of a contact without a number comes from the id', () =>
    expect(countryOfContact('NP.13491208655302741918')).toBe('NP'));

  it.each([
    ['India', 'IN'],
    ['U.A.E.', 'AE'],
    ['united states', 'US'],
    ['us', 'US'],
    ['No', null],
    ['somewhere', null],
  ])('answered as %s is %s', (answer, country) => expect(countryOfAnswer(answer)).toBe(country));

  it('of a lead: the answer first, then the phone', () => {
    expect(countryOfLead({ which_country: 'Nepal' }, '+919812345678')).toBe('NP');
    expect(countryOfLead({ which_country: 'not sure' }, '9812345678')).toBe('IN');
    expect(countryOfLead({}, null)).toBeNull();
  });

  it('of a lead: a two-letter code only in a field that asks for nothing else', () => {
    expect(countryOfLead({ 'Country?': 'ae' }, null)).toBe('AE');
    expect(countryOfLead({ country_code: 'NO' }, null)).toBe('NO');
    expect(countryOfLead({ 'Are you outside the country?': 'No' }, '+919812345678')).toBe('IN');
  });
});

describe('matchRule', () => {
  it('takes the first rule that fits', () => {
    const rules = [rule('uae', { countries: ['AE'] }), rule('india', { countries: ['IN'] }), rule('any')];
    expect(matchRule(rules, subject())?.name).toBe('india');
  });

  it('a rule without conditions fits everything', () =>
    expect(matchRule([rule('any')], subject({ country: null }))?.name).toBe('any'));

  it('skips a rule that is off', () =>
    expect(matchRule([rule('off', { active: false }), rule('on')], subject())?.name).toBe('on'));

  it('needs every condition that is filled in', () => {
    const rules = [rule('sofas abroad', { countries: ['AE'], productWords: ['Sofa'] })];
    expect(matchRule(rules, subject({ texts: ['a SOFA please'] }))).toBeNull();
    expect(matchRule(rules, subject({ country: 'AE', texts: ['a SOFA please'] }))).not.toBeNull();
    expect(matchRule(rules, subject({ country: 'AE' }))).toBeNull();
  });

  it.each([
    ['call during lunch, not boring', false],
    ['a RING please', true],
    ['two rings', true],
    ['gold_ring_dec', true],
    ['string', false],
  ])('product word "ring" in "%s": %s', (text, fits) =>
    expect(
      matchRule([rule('r', { productWords: ['ring'] })], subject({ texts: [text] })) !== null
    ).toBe(fits)
  );

  it('product words work in Hindi, with spaces and with signs', () => {
    const fits = (word: string, text: string) =>
      matchRule([rule('r', { productWords: [word] })], subject({ texts: [text] })) !== null;
    expect(fits('साड़ी', 'मुझे साड़ी चाहिए')).toBe(true);
    expect(fits('साड़', 'मुझे साड़ी चाहिए')).toBe(false);
    expect(fits('wall  clock', 'a Wall clock?')).toBe(true);
    expect(fits('c++ (course)', 'the C++ (course), please')).toBe(true);
  });

  it('a country rule does not take someone whose country is unknown', () =>
    expect(matchRule([rule('uae', { countries: ['AE'] })], subject({ country: null }))).toBeNull());

  it('a chat from a WhatsApp ad fits a WhatsApp rule and an ad rule', () => {
    const fromAd = subject({ channels: ['whatsapp_ad', 'whatsapp'] });
    expect(matchRule([rule('w', { channels: ['whatsapp'] })], fromAd)).not.toBeNull();
    expect(matchRule([rule('a', { channels: ['whatsapp_ad'] })], fromAd)).not.toBeNull();
    expect(matchRule([rule('a', { channels: ['whatsapp_ad'] })], subject())).toBeNull();
  });
});

describe('nextInTurn', () => {
  const team = ['a', 'b', 'c'];
  const all = new Set(team);

  it('goes round', () => {
    let cursor = 0;
    const got = Array.from({ length: 5 }, () => {
      const next = nextInTurn(team, cursor, all)!;
      cursor = next.cursor;
      return next.memberId;
    });
    expect(got).toEqual(['a', 'b', 'c', 'a', 'b']);
  });

  it('skips a member without the right', () =>
    expect(nextInTurn(team, 1, new Set(['a', 'c']))).toEqual({ memberId: 'c', cursor: 3 }));

  it('works after the list got shorter', () =>
    expect(nextInTurn(['a'], 3, all)?.memberId).toBe('a'));

  it('finds nobody', () => {
    expect(nextInTurn(team, 0, new Set())).toBeNull();
    expect(nextInTurn([], 0, all)).toBeNull();
  });
});
