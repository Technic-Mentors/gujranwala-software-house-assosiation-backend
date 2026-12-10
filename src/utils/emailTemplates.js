import { BRAND, OTP_EXPIRY_SECONDS } from './constants.js';

const COLORS = {
  ink: '#042436',
  rust: '#A0401D',
  sand: '#FDF9F1',
  sandBorder: '#E2DCD2',
  muted: '#5A6065',
  softInk: '#AFC9D3'
};

export function escapeHtml(value = '') {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function siteUrl() {
  const raw = process.env.EMAIL_SITE_URL || BRAND.siteUrl || process.env.CLIENT_URL || '';
  return String(raw).split(',')[0].trim().replace(/\/+$/, '') || 'https://gsha-directory.vercel.app';
}

function logoUrl() {
  const rawLogo = process.env.EMAIL_LOGO_URL || BRAND.logoUrl || '';
  if (rawLogo) return String(rawLogo);
  const site = siteUrl();
  // Always use an absolute URL for the email logo so it renders in email clients.
  return `${site.replace(/\/+$/, '')}/gsha-logo.png`;
}

/** Build a clickable social icon link for email. */
function socialIcon(url, label, svg) {
  if (!url) return '';
  return `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer" style="display:inline-flex;align-items:center;gap:8px;margin-right:14px;color:${COLORS.ink};text-decoration:none;font-size:13px;font-weight:600;">${svg}<span>${escapeHtml(label)}</span></a>`;
}

/** LinkedIn icon SVG (inline, email-safe). */
const svgLinkedIn = `<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" style="display:block;"><path fill="${COLORS.ink}" d="M19 0h-14C9.471 0 8 1.479 8 3v18c0 1.521 1.471 3 3 3h14c1.529 0 3-1.479 3-3V3c0-1.521-1.471-3-3-3zm-9 14h-2v1h2zm0-3h-2V6h2v7zm-3-6.535V18h6v-8.361c0-3.314-1.892-3.792-3.429-3.792-2.196 0-2.547 1.293-2.547 2.531v2.452h-.051v-2.452h-.052V9h-.052v2.531c0 .821-.227 1.584-.838 1.584-.797 0-1.01-.742-1.01-1.584V9h-.052v2.418c0 .743-.034 1.491-1.01 1.491-.863 0-1.01-.742-1.01-1.491V9h-.051v2.531c0 .798-.227 1.584-.838 1.584-.797 0-1.01-.742-1.01-1.584V9h-.052V6h2.002z" /></svg>`;

/** GitHub icon SVG (inline, email-safe). */
const svgGithub = `<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" style="display:block;"><path fill="${COLORS.ink}" d="M12 0c-6.626 0-12 5.373-12 12 0 5.302 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.296c0-6.627-5.373-12-12-12" /></svg>`;

/** WhatsApp icon SVG (inline, email-safe). */
const svgWhatsapp = `<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" style="display:block;"><path fill="${COLORS.ink}" d="M12.032 2C5.473 2 2 5.474 2 12c0 5.082 3.168 9.42 7.624 10.935a1 1 0 0 1-.243.032c-.249 0-.49-.117-.67-.283l-3.37-3.14c-.34-.317-.53-.77-.5-1.21.034-.446.306-.872.76-1.13.456-.258 1.05-.44 1.64-.48 1.345-.094 2.537.598 3.382 1.395l.125.116c1.37 1.364 3.868 1.02 5.366-.477a12.4 12.4 0 0 0 1.784-2.33c.106-.215.23-.475.38-.748a.4.4 0 0 1 .292-.234c.134-.04.293-.003.426.105l2.237 1.865c.227.19.34.445.31.698-.024.207-.168.41-.384.54-.66.398-1.377.635-2.128.716a9.2 9.2 0 0 1-1.826.233c-.878 0-1.761-.15-2.61-.443A12 12 0 0 1 12 22c-5.526 0-10-4.474-10-10S6.474 2 12.032 2" /></svg>`;

/** Website icon SVG (inline, email-safe). */
const svgGlobe = `<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" style="display:block;"><path fill="${COLORS.ink}" d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 18a8 8 0 1 1 0-16 8 8 0 0 1 0 16zm0-14a6 6 0 1 0 0 12 6 6 0 0 0 0-12zM9.374 7.749a4.97 4.97 0 0 1 4.626-.265c1.038.41 1.71 1.485 1.71 2.626 0 .894-.508 1.68-1.253 2.124-.234.137-.5.286-.796.428l-.006.002a3 3 0 0 1-.426-.447c-.18-.243-.39-.463-.624-.646-.384-.377-.81-.69-1.23-.89-.4-.193-.817-.345-1.233-.345-.415 0-.831.152-1.232.345-.42.2-.846.512-1.23.89-.234.182-.445.403-.625.646-.184.243-.368.477-.522.737-.418.751-.677 1.625-.677 2.535 0 1.141.671 2.217 1.71 2.627 1.548.513 3.177-.13 4.626-.265a7 7 0 0 1 .131-1.268c0-2.01-.863-3.842-2.186-5.183A6.98 6.98 0 0 1 9.374 7.749" /></svg>`;

/** Build social links block with icons for welcome email. */
function buildSocialHtml(socialLinks) {
  if (!socialLinks || typeof socialLinks !== 'object') return '';
  const items = [];
  if (socialLinks.linkedin) items.push(socialIcon(socialLinks.linkedin, 'LinkedIn', svgLinkedIn));
  if (socialLinks.github) items.push(socialIcon(socialLinks.github, 'GitHub', svgGithub));
  if (socialLinks.whatsapp) items.push(socialIcon(socialLinks.whatsapp, 'WhatsApp', svgWhatsapp));
  if (socialLinks.website) items.push(socialIcon(socialLinks.website, 'Website', svgGlobe));
  if (!items.length) return '';
  return `<div style="margin:20px 0;padding:16px 18px;background:${COLORS.sand};border:1px solid ${COLORS.sandBorder};border-radius:12px;color:${COLORS.ink};font-size:14px;line-height:1.7;">
    <p style="margin:0 0 10px;font-size:13px;line-height:1.7;"><strong>Connect with us:</strong></p>
    <div style="font-size:0;">
      ${items.join('')}
    </div>
  </div>`;
}

/** Shared branded shell for every transactional email sent by GSHA. */
export function brandEmail({ title = BRAND.shortName, preheader = '', contentHtml = '', footerNote = '' }) {
  const logo = escapeHtml(logoUrl());
  const home = escapeHtml(siteUrl());
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)}</title>
</head>
<body style="margin:0;padding:0;background:${COLORS.sand};font-family:'Plus Jakarta Sans',Arial,Helvetica,sans-serif;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">${escapeHtml(preheader)}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${COLORS.sand};">
    <tr>
      <td align="center" style="padding:28px 12px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;background:#ffffff;border:1px solid ${COLORS.sandBorder};border-radius:16px;overflow:hidden;">
          <tr>
            <td style="height:5px;line-height:5px;font-size:0;background:${COLORS.rust};">&nbsp;</td>
          </tr>
          <tr>
            <td align="center" style="padding:26px 30px 22px;background:${COLORS.sand};border-bottom:1px solid ${COLORS.sandBorder};">
              <a href="${home}" target="_blank" rel="noopener noreferrer">
                <img src="${logo}" alt="${escapeHtml(BRAND.name)} (${escapeHtml(BRAND.shortName)})" width="250" style="display:block;max-width:250px;height:auto;border:0;" />
              </a>
            </td>
          </tr>
          <tr>
            <td style="padding:32px 34px 28px;color:${COLORS.ink};font-size:14px;line-height:1.65;">
              ${contentHtml}
            </td>
          </tr>
          <tr>
            <td style="padding:20px 34px 26px;background:${COLORS.ink};color:${COLORS.softInk};font-size:11px;line-height:1.6;">
              <p style="margin:0 0 6px;font-weight:700;color:#ffffff;letter-spacing:.4px;">${escapeHtml(BRAND.name)}</p>
              <p style="margin:0;">${footerNote ? `${escapeHtml(footerNote)} ` : ''}Sent by ${escapeHtml(BRAND.shortName)}. &copy; ${new Date().getFullYear()} ${escapeHtml(BRAND.name)}.</p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function eyebrow(text) {
  return `<p style="margin:0 0 10px;font-size:11px;font-weight:800;letter-spacing:2px;text-transform:uppercase;color:${COLORS.rust};">${escapeHtml(text)}</p>`;
}

function heading(text) {
  return `<h1 style="margin:0 0 18px;font-size:24px;line-height:1.3;color:${COLORS.ink};">${escapeHtml(text)}</h1>`;
}

function paragraph(text) {
  return `<p style="margin:0 0 16px;color:${COLORS.muted};font-size:14px;line-height:1.7;">${text}</p>`;
}

/** Branded one-time-code email used for verification, sign-in and password reset. */
export function otpEmailHtml({ name = '', otp = '', purpose = 'GSHA account', title = 'Verify your email address' }) {
  const contentHtml = [
    eyebrow(`One-time code ${purpose}`),
    heading(title),
    paragraph(`Hello ${escapeHtml(name || 'there')},`),
    paragraph(`Use the 6-digit code below to continue with your ${purpose}.`),
    `<div style="margin:22px 0;padding:20px 16px;background:${COLORS.sand};border:1px solid ${COLORS.sandBorder};border-radius:12px;text-align:center;">
      <div style="font-family:'JetBrains Mono','Courier New',monospace;font-size:32px;font-weight:800;letter-spacing:10px;color:${COLORS.ink};">${escapeHtml(otp)}</div>
    </div>`,
    `<p style="margin:0 0 12px;font-size:13px;font-weight:700;color:${COLORS.rust};">This code expires in ${OTP_EXPIRY_SECONDS} seconds.</p>`,
    paragraph('If it expires, request a new code from the same screen. If you did not request this code, you can safely ignore this email.')
  ].join('');

  return brandEmail({
    title,
    preheader: `${BRAND.shortName} one-time code valid for ${OTP_EXPIRY_SECONDS} seconds`,
    contentHtml,
    footerNote: 'This is an automated security message. Please do not reply.'
  });
}

const LISTING_DECISIONS = {
  approve: {
    eyebrow: 'Listing approved',
    title: 'Your listing is live',
    message: 'Great news your company listing has been reviewed and approved by the GSHA moderation team. It is now visible in the directory.'
  },
  approve_edits: {
    eyebrow: 'Updates approved',
    title: 'Your profile updates are live',
    message: 'Your requested profile changes have been reviewed and approved. Your listing now shows the latest information.'
  },
  reject: {
    eyebrow: 'Listing update',
    title: 'Your listing needs attention',
    message: 'Your listing could not be approved in its current form. Please review the note below and update your profile before submitting it again.'
  },
  reject_edits: {
    eyebrow: 'Updates need attention',
    title: 'Your profile updates need attention',
    message: 'Your requested profile changes could not be approved. Your previously approved listing remains live while you address the note below.'
  },
  more_info: {
    eyebrow: 'More information needed',
    title: 'We need a little more information',
    message: 'The moderation team needs additional details before your listing can be approved. Please review the note below.'
  }
};

/** Branded moderation outcome email for a company listing. */
export function listingDecisionEmailHtml({ companyName = '', decision = '', reason = '' }) {
  const config = LISTING_DECISIONS[decision] || LISTING_DECISIONS.more_info;
  const note = String(reason || '').trim()
    ? `<div style="margin:4px 0 22px;padding:16px 18px;background:${COLORS.sand};border-left:3px solid ${COLORS.rust};border-radius:0 10px 10px 0;color:${COLORS.ink};font-size:13px;line-height:1.7;">${escapeHtml(reason)}</div>`
    : '';
  const contentHtml = [
    eyebrow(config.eyebrow),
    heading(config.title),
    paragraph(`Hello ${escapeHtml(companyName || 'team')},`),
    paragraph(config.message),
    note,
    paragraph(`Thank you for being part of ${BRAND.name}. If you have questions, contact us through the directory's contact page.`)
  ].join('');

  return brandEmail({
    title: `${BRAND.shortName} listing update: ${companyName}`,
    preheader: config.eyebrow,
    contentHtml,
    footerNote: 'You are receiving this because a moderation decision was made on your listing.'
  });
}

/** Branded buyer inquiry notification for a listed company. */
export function inquiryEmailHtml({ companyName = '', buyerName = '', buyerEmail = '', buyerPhone = '', buyerCountry = '', preferredContactMethod = '', subject = '', message = '' }) {
  const detail = (label, value) => value
    ? `<tr><td style="padding:3px 0;color:${COLORS.muted};font-weight:700;width:130px;">${label}</td><td style="padding:3px 0;color:${COLORS.ink};">${escapeHtml(value)}</td></tr>`
    : '';
  const contentHtml = [
    eyebrow('New buyer inquiry'),
    heading('You have a new inquiry'),
    paragraph(`Hello ${escapeHtml(companyName || 'team')}, a buyer found your listing in the ${BRAND.name} Directory and sent you a message.`),
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 20px;font-size:13px;line-height:1.6;">
      ${detail('Subject', subject)} ${detail('Buyer', buyerName)} ${detail('Email', buyerEmail)} ${detail('Phone', buyerPhone)} ${detail('Country', buyerCountry)} ${detail('Contact via', preferredContactMethod)}
    </table>`,
    `<div style="margin:0 0 20px;padding:18px;background:${COLORS.sand};border:1px solid ${COLORS.sandBorder};border-radius:12px;color:${COLORS.ink};font-size:14px;line-height:1.7;white-space:pre-wrap;">${escapeHtml(message)}</div>`,
    paragraph('Please reply to the buyer directly. You can also track this inquiry in your GSHA company dashboard.')
  ].join('');

  return brandEmail({
    title: `${BRAND.shortName} inquiry: ${subject}`,
    preheader: `New inquiry from ${buyerName}`,
    contentHtml,
    footerNote: 'You are receiving this because your approved listing accepts buyer inquiries.'
  });
}

/** Branded welcome email for new users. */
export function welcomeEmailHtml({ name = '', companyName = '', socialLinks = {}, companyUrl = '' }) {
  const socialHtml = buildSocialHtml(socialLinks);

  const companyUrlHtml = companyUrl
    ? `<p style="margin:12px 0;font-size:13px;line-height:1.7;">
      <a href="${escapeHtml(companyUrl)}" target="_blank" rel="noopener noreferrer" style="color:${COLORS.ink};text-decoration:none;font-weight:700;">${escapeHtml(BRAND.name)} Company Profile</a>
    </p>`
    : '';

  return brandEmail({
    title: 'Welcome to Gujranwala Software House Association',
    preheader: `Welcome to ${BRAND.shortName}`,
    contentHtml: [
      eyebrow('Welcome to our community'),
      heading('Welcome to GSHA, ${name}'),
      paragraph(`Hello ${escapeHtml(name || 'there')},`),
      paragraph('Thank you for registering with ${BRAND.shortName}. We are excited to have you as part of our community of verified software houses in Gujranwala.'),
      socialHtml,
      companyUrlHtml,
      paragraph('If you have any questions, please visit our help center or contact us through the directory\'s contact page.'),
      paragraph('Best regards,'),
      paragraph(BRAND.name)
    ].join('')
  });
}