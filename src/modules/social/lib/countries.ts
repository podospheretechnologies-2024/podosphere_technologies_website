import { COUNTRY_CODES, DIAL_CODES } from '../config/dial-codes';

const names = new Intl.DisplayNames(['en'], { type: 'region' });

export function countryName(code: string): string {
  return names.of(code) ?? code;
}

const BY_PREFIX = new Map(
  Object.entries(DIAL_CODES).flatMap(([code, starts]) =>
    starts.split(' ').map((start) => [start, code] as const)
  )
);
const LONGEST = Math.max(...[...BY_PREFIX.keys()].map((start) => start.length));

/** Country of a number with its country code, digits only. */
export function countryOfNumber(digits: string): string | null {
  for (let length = LONGEST; length > 0; length -= 1) {
    const code = digits.length > length && BY_PREFIX.get(digits.slice(0, length));
    if (code) return code;
  }
  return null;
}

/** Lower case letters only: "U.A.E." and "uae" are the same answer. */
const plain = (text: string) =>
  text
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^\p{L}]/gu, '');

const BY_NAME = new Map<string, string>([
  ...COUNTRY_CODES.map((code) => [plain(countryName(code)), code] as const),
  ['uae', 'AE'],
  ['us', 'US'],
  ['usa', 'US'],
  ['unitedstatesofamerica', 'US'],
  ['america', 'US'],
  ['uk', 'GB'],
  ['england', 'GB'],
  ['greatbritain', 'GB'],
  ['ksa', 'SA'],
  ['turkey', 'TR'],
  ['bharat', 'IN'],
]);

const CODES = new Map<string, string>(COUNTRY_CODES.map((code) => [code.toLowerCase(), code]));

/** Country that someone wrote as an answer, or null. `codes`: also a two-letter code, like "ae". */
export function countryOfAnswer(answer: string, { codes = false } = {}): string | null {
  const said = plain(answer);
  return BY_NAME.get(said) ?? (codes ? (CODES.get(said) ?? null) : null);
}
