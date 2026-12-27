import { describe, expect, it } from 'vitest';
import {
  emailColour,
  emailLogoUrl,
  narrativeSections,
  renderReportEmail,
  type ReportEmailInput,
} from './report-email';

const input: ReportEmailInput = {
  brand: {
    name: 'Client A',
    logoUrl: 'https://client.example/logo.png',
    colour: '#C2410C',
    agencyName: 'Agency',
  },
  title: 'December report',
  periodLabel: 'December 2026',
  pdfUrl: 'https://social.example.com/api/social/media/files/a.pdf',
  narrative: null,
};

describe('emailColour', () => {
  it('takes the first colour that shows on white', () => {
    expect(emailColour('#c2410c', '#000000')).toBe('#C2410C');
    expect(emailColour('dark blue', '#123')).toBe('#112233');
    expect(emailColour('#FFFFFF', '#2233FF')).toBe('#2233FF');
    expect(emailColour('#FFF', null)).toBe('#111827');
    expect(emailColour('', undefined)).toBe('#111827');
  });
});

describe('emailLogoUrl', () => {
  const app = 'https://social.example.com';
  it('keeps https logos and completes uploads on this server', () => {
    expect(emailLogoUrl(' https://a.example/l.png ', app)).toBe('https://a.example/l.png');
    expect(emailLogoUrl('/api/social/media/files/l.png', app)).toBe(
      'https://social.example.com/api/social/media/files/l.png'
    );
  });
  it.each([
    '',
    null,
    'http://a.example/l.png',
    'https://a.example/l.SVG?v=2',
    'javascript:alert(1)',
    'data:image/png;base64,AA',
    'https://',
    'www.a.example/l.png',
    'N/A',
    '//a.example/l.png',
  ])('drops %s', (value) => {
    expect(emailLogoUrl(value, app)).toBeNull();
  });
});

describe('narrativeSections', () => {
  it('splits the three parts, also when one has several paragraphs', () => {
    expect(
      narrativeSections(
        'Wins\nReach grew.\n\nLeads grew.\n\nLosses\nFew reels.\n\nNext steps\nMore reels.'
      )
    ).toEqual([
      { heading: 'What went well', text: 'Reach grew.\n\nLeads grew.' },
      { heading: 'What we are working on', text: 'Few reels.' },
      { heading: 'Next month', text: 'More reels.' },
    ]);
  });
  it('keeps other text as it is and skips empty parts', () => {
    expect(narrativeSections('Wins came from reels.')).toEqual([
      { heading: null, text: 'Wins came from reels.' },
    ]);
    expect(narrativeSections('Wins\n\n\nLosses\nFew reels.')).toEqual([
      { heading: 'What we are working on', text: 'Few reels.' },
    ]);
    expect(narrativeSections('Losses\nFew reels.\n\nNext steps')).toEqual([
      { heading: 'What we are working on', text: 'Few reels.' },
    ]);
    expect(narrativeSections('  ')).toEqual([]);
    expect(narrativeSections(null)).toEqual([]);
  });
});

describe('renderReportEmail', () => {
  it('shows the logo, or the name when there is none', () => {
    expect(renderReportEmail(input)).toContain(
      '<img src="https://client.example/logo.png" alt="Client A"'
    );
    const plain = renderReportEmail({ ...input, brand: { ...input.brand, logoUrl: null } });
    expect(plain).not.toContain('<img');
    expect(plain).toContain('>Client A</div>');
  });

  it('links the PDF and keeps the button text readable', () => {
    expect(renderReportEmail(input)).toContain(`href="${input.pdfUrl}"`);
    expect(renderReportEmail(input)).toContain('color:#FFFFFF;text-decoration:none');
    const pale = renderReportEmail({ ...input, brand: { ...input.brand, colour: '#FBBF24' } });
    expect(pale).toContain('color:#111827;text-decoration:none');
    const green = renderReportEmail({ ...input, brand: { ...input.brand, colour: '#22C55E' } });
    expect(green).toContain('color:#111827;text-decoration:none');
  });

  it('never lets text become HTML', () => {
    const bad = '"><script>alert(1)</script>';
    const html = renderReportEmail({
      brand: { name: bad, logoUrl: `https://a.example/${bad}`, colour: '#111827', agencyName: bad },
      title: bad,
      periodLabel: bad,
      pdfUrl: `https://a.example/${bad}`,
      narrative: `Wins\n${bad}`,
    });
    expect(html).not.toContain('<script');
    expect(html).not.toContain('""');
  });
});
