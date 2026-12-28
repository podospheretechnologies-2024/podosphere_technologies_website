import { describe, expect, it } from 'vitest';
import { opensReviewBox, parseReviewLink } from './review-link';

const PLACE = 'ChIJTESTxxTESTxxTESTxxTEST';

describe('parseReviewLink', () => {
  it('makes the review address from a Place ID', () => {
    expect(parseReviewLink(`  ${PLACE} `)).toEqual({
      url: `https://search.google.com/local/writereview?placeid=${PLACE}`,
    });
  });

  it('takes the links that Google gives a business', () => {
    for (const url of [
      'https://g.page/r/CTestTest/review',
      `https://search.google.com/local/writereview?placeid=${PLACE}`,
      'https://maps.app.goo.gl/TestTest',
      'https://www.google.com/maps/place/Test+Brand/',
      'https://www.google.com/search?q=test+brand#lrd=0x1:0x2,3',
    ]) {
      expect(parseReviewLink(url)).toEqual({ url });
    }
  });

  it('refuses every other address, also ones that only look like Google', () => {
    for (const url of [
      'http://g.page/r/x',
      'https://g.page/',
      'https://g.page.example.com/r/x',
      'https://evil.example/https://g.page/r/x',
      'https://user@g.page/r/x',
      'https://g.page:8443/r/x',
      'https://www.google.com/url?q=https://evil.example',
      'https://www.google.com/search?q=evil&btnI=1#lrd=1',
      'https://www.google.com/',
      'https://search.google.com/local/writereview',
      'https://sites.google.com/view/x',
      'https://bit.ly/x',
      'javascript:alert(1)',
      'constructor',
      'https://constructor/x',
      'short-id',
      `https://g.page/r/${'x'.repeat(600)}`,
      '',
    ]) {
      expect(parseReviewLink(url)).toHaveProperty('problem');
    }
  });
});

describe('opensReviewBox', () => {
  it('tells the box to write in from the page of the business', () => {
    for (const link of [
      'https://g.page/r/CTestTest/review',
      `https://search.google.com/local/writereview?placeid=${PLACE}`,
      'https://www.google.com/search?q=test+brand#lrd=0x1:0x2,3',
    ]) {
      expect(opensReviewBox(link)).toBe(true);
    }
    for (const link of [
      'https://www.google.com/maps/place/Test+Brand/',
      'https://maps.app.goo.gl/TestTest',
      'https://g.page/testbrand',
    ]) {
      expect(opensReviewBox(link)).toBe(false);
    }
  });
});
