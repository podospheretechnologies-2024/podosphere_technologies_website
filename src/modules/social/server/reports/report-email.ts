import { legal } from '@/modules/marketing/config/legal';
import { luminance, parseHexColour } from '../../lib/colour';

/**
 * The email a client gets when the agency sends a monthly report. Mail apps ignore most modern CSS,
 * so this is tables with inline styles. Pure: it reads nothing and sends nothing.
 */

const DEFAULT_COLOUR = '#111827';
/** Above this a colour is too pale to show as a button or a line on white. */
const PALEST = 0.7;
const FONT = "font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

export type ReportEmailBrand = {
  name: string;
  /** Full https address, or null to show the name instead. */
  logoUrl: string | null;
  colour: string;
  agencyName: string;
};

export type ReportEmailInput = {
  brand: ReportEmailBrand;
  title: string;
  periodLabel: string;
  pdfUrl: string;
  narrative: string | null;
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** First usable colour: the client's, then the agency's, then dark grey. */
export function emailColour(...candidates: Array<string | null | undefined>): string {
  for (const candidate of candidates) {
    const colour = parseHexColour(candidate, '');
    if (colour && luminance(colour) <= PALEST) return colour;
  }
  return DEFAULT_COLOUR;
}

/** Black or white, whichever is easier to read on the button. */
function buttonText(colour: string): string {
  return luminance(colour) > 0.18 ? '#111827' : '#FFFFFF';
}

/** A logo mail apps can load: https, and not SVG, which Gmail and Outlook do not show. */
export function emailLogoUrl(value: string | null | undefined, appUrl: string): string | null {
  const raw = value?.trim() ?? '';
  // Free text in the brand kit: `www.a.com/l.png` or `N/A` must not turn into a path on this server.
  if (!/^(https:\/\/|\/(?!\/))/i.test(raw)) return null;
  try {
    const url = new URL(raw, appUrl);
    return url.protocol === 'https:' && !/\.svgz?$/i.test(url.pathname) ? url.toString() : null;
  } catch {
    return null;
  }
}

/** `formatNarrative` in report.service writes these headings; clients read friendlier ones. */
const SECTIONS: Record<string, string> = {
  Wins: 'What went well',
  Losses: 'What we are working on',
  'Next steps': 'Next month',
};

/** Splits the AI text into its three parts; any other text stays one part without a heading. */
export function narrativeSections(
  narrative: string | null
): Array<{ heading: string | null; text: string }> {
  const text = narrative?.trim();
  if (!text) return [];
  const parts = text.split(/^(Wins|Losses|Next steps)[ \t]*(?:\r?\n|$)/m);
  const sections = parts[0].trim()
    ? [{ heading: null as string | null, text: parts[0].trim() }]
    : [];
  for (let i = 1; i < parts.length; i += 2) {
    const body = parts[i + 1].trim();
    if (body) sections.push({ heading: SECTIONS[parts[i]], text: body });
  }
  return sections;
}

function multiline(text: string): string {
  return escapeHtml(text).replace(/\r?\n/g, '<br>');
}

export function renderReportEmail(input: ReportEmailInput): string {
  const { brand } = input;
  const name = escapeHtml(brand.name);
  const period = escapeHtml(input.periodLabel);
  const pdfUrl = escapeHtml(input.pdfUrl);
  const { colour } = brand;

  const header = brand.logoUrl
    ? `<img src="${escapeHtml(brand.logoUrl)}" alt="${name}" height="44" style="display:block;width:auto;height:auto;max-width:220px;max-height:44px;border:0;${FONT};font-size:20px;font-weight:700;color:#111827">`
    : `<div style="${FONT};font-size:20px;line-height:28px;font-weight:700;color:#111827">${name}</div>`;

  const sections = narrativeSections(input.narrative)
    .map(
      ({ heading, text }) => `
          <tr><td style="padding:0 32px 20px">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
              <td style="border-left:3px solid ${colour};padding:2px 0 2px 16px">
                ${heading ? `<div style="${FONT};font-size:15px;line-height:22px;font-weight:700;color:#111827;padding-bottom:4px">${heading}</div>` : ''}
                <div style="${FONT};font-size:15px;line-height:23px;color:#374151">${multiline(text)}</div>
              </td>
            </tr></table>
          </td></tr>`
    )
    .join('');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="color-scheme" content="light">
  <meta name="supported-color-schemes" content="light">
  <title>${escapeHtml(input.title)}</title>
</head>
<body style="margin:0;padding:0;background:#f3f4f6">
  <div style="display:none;max-height:0;overflow:hidden">Your ${period} report for ${name} is ready.</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#f3f4f6">
    <tr><td align="center" style="padding:24px 12px">
      <!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" style="max-width:600px;border-radius:12px;overflow:hidden">
          <tr><td height="6" bgcolor="${colour}" style="height:6px;line-height:6px;font-size:0">&nbsp;</td></tr>
          <tr><td style="padding:28px 32px 20px">${header}</td></tr>
          <tr><td style="padding:0 32px 24px">
            <div style="${FONT};font-size:13px;line-height:20px;color:#6b7280">${period}</div>
            <h1 style="margin:4px 0 12px;${FONT};font-size:24px;line-height:32px;font-weight:700;color:#111827">${escapeHtml(input.title)}</h1>
            <p style="margin:0;${FONT};font-size:15px;line-height:23px;color:#374151">Hello, the monthly report for <strong>${name}</strong> is ready.</p>
          </td></tr>${sections}
          <tr><td style="padding:8px 32px 36px">
            <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
              <td bgcolor="${colour}" style="border-radius:8px;mso-padding-alt:13px 24px">
                <a href="${pdfUrl}" target="_blank" style="display:inline-block;padding:13px 24px;border:1px solid ${colour};border-radius:8px;${FONT};font-size:15px;line-height:20px;font-weight:600;color:${buttonText(colour)};text-decoration:none">Open the full report (PDF)</a>
              </td>
            </tr></table>
          </td></tr>
      </table>
      <!--[if mso]></td></tr></table><![endif]-->
      <div style="padding:16px 12px 0;${FONT};font-size:12px;line-height:18px;color:#6b7280">Sent by ${escapeHtml(brand.agencyName)} with ${escapeHtml(legal.product)}</div>
    </td></tr>
  </table>
</body>
</html>`;
}
