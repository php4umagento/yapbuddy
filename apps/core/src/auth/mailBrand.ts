/**
 * Shared YapBuddy transactional email chrome — matches the toy-box web look
 * (paper / tomato / ink) with email-safe hex + inline styles.
 */

const PAPER = "#f6f1e6";
const PAPER_HI = "#fcfaf5";
const INK = "#3d322c";
const INK_SOFT = "#6b5e54";
const TOMATO_DEEP = "#a83c28";
const LINE = "rgba(61, 50, 44, 0.16)";
const BODY_FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const LINK_STYLE = `color:${TOMATO_DEEP};text-decoration:underline;`;

type EmailLink = { href: string; label: string };

export function brandEmailHtml(opts: {
  locale?: import("@yapbuddy/protocol").UiLocale;
  title: string;
  preheader?: string;
  bodyHtml: string;
  cta?: EmailLink & { fallbackLabel?: string };
  footerLink?: EmailLink;
  footerNote?: string;
}): string {
  const pre = opts.preheader
    ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${escapeHtml(opts.preheader)}</div>`
    : "";
  const cta = opts.cta
    ? `<p style="margin:24px 0 0;">
        <a href="${escapeAttr(opts.cta.href)}"
           style="display:inline-block;background:${TOMATO_DEEP};color:${PAPER_HI};font-size:16px;font-weight:700;text-decoration:none;padding:12px 16px;border:2px solid ${INK};box-shadow:4px 4px 0 ${INK};">
          ${escapeHtml(opts.cta.label)}
        </a>
      </p>
      ${opts.cta.fallbackLabel ? `<p style="margin:14px 0 0;font-size:14px;">
        <a href="${escapeAttr(opts.cta.href)}" style="${LINK_STYLE}">${escapeHtml(opts.cta.fallbackLabel)}</a>
      </p>` : ""}`
    : "";
  const footerNote = opts.footerNote
    ? `<p style="margin:0;font-size:13px;line-height:1.45;color:${INK_SOFT};">${escapeHtml(opts.footerNote)}</p>`
    : "";
  const footerLink = opts.footerLink
    ? `<p style="margin:${footerNote ? "8px 0 0" : "0"};font-size:14px;">
        <a href="${escapeAttr(opts.footerLink.href)}" style="${LINK_STYLE}">${escapeHtml(opts.footerLink.label)}</a>
      </p>`
    : "";
  const footer = footerNote || footerLink
    ? `<tr>
            <td style="padding:16px 24px 20px;border-top:2px solid ${LINE};font-family:${BODY_FONT};">
              ${footerNote}${footerLink}
            </td>
          </tr>`
    : "";

  return `<!DOCTYPE html>
<html lang="${opts.locale ?? "en"}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${escapeHtml(opts.title)}</title>
</head>
<body style="margin:0;padding:0;background:${PAPER};color:${INK};">
  ${pre}
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:${PAPER};">
    <tr>
      <td align="center" style="padding:32px 16px;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:${PAPER_HI};border:2px solid ${INK};box-shadow:6px 6px 0 ${INK};">
          <tr>
            <td style="padding:22px 24px 10px;border-bottom:2px solid ${LINE};">
              <p style="margin:0;font-family:Georgia,'Times New Roman',serif;font-size:22px;letter-spacing:-0.02em;color:${TOMATO_DEEP};">
                YapBuddy
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:24px;font-family:${BODY_FONT};font-size:16px;line-height:1.55;color:${INK};">
              <h1 style="margin:0 0 16px;font-size:24px;line-height:1.2;color:${INK};">${escapeHtml(opts.title)}</h1>
              ${opts.bodyHtml}
              ${cta}
            </td>
          </tr>
          ${footer}
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function escapeAttr(s: string): string {
  return escapeHtml(s).replace(/'/g, "&#39;");
}
