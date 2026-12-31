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
  // Emails are read outside the dev machine, so never link to localhost.
  const candidates = [
    process.env.EMAIL_SITE_URL,
    BRAND.siteUrl,
    ...String(process.env.CLIENT_URL || '').split(',')
  ]
    .map((value) => String(value || '').trim())
    .filter(Boolean);

  const isLocal = (url) => /localhost|127\.0\.0\.1|0\.0\.0\.0/i.test(url);
  const chosen = candidates.find((url) => !isLocal(url)) || candidates[0] || 'https://gsha-directory.vercel.app';
  return chosen.replace(/\/+$/, '');
}

function logoUrl() {
  const rawLogo = process.env.EMAIL_LOGO_URL || BRAND.logoUrl || '';
  if (rawLogo) return String(rawLogo);
  // Embedded inline by sendEmail() as a CID attachment (contentDisposition: inline).
  return 'cid:gsha-logo';
}

/** Inline SVG icon paths (24x24, email-safe). */
const ICON_PATHS = {
  linkedin: 'M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433a2.062 2.062 0 0 1-2.063-2.065 2.064 2.064 0 1 1 2.063 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z',
  facebook: 'M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z',
  instagram: 'M7.8 2h8.4A5.8 5.8 0 0 1 22 7.8v8.4a5.8 5.8 0 0 1-5.8 5.8H7.8A5.8 5.8 0 0 1 2 16.2V7.8A5.8 5.8 0 0 1 7.8 2zm0 2A3.8 3.8 0 0 0 4 7.8v8.4A3.8 3.8 0 0 0 7.8 20h8.4a3.8 3.8 0 0 0 3.8-3.8V7.8A3.8 3.8 0 0 0 16.2 4H7.8zM12 7a5 5 0 1 1 0 10 5 5 0 0 1 0-10zm0 2a3 3 0 1 0 0 6 3 3 0 0 0 0-6zm5.5-3.5a1.2 1.2 0 1 1 0 2.4 1.2 1.2 0 0 1 0-2.4z',
  github: 'M12 0c-6.626 0-12 5.373-12 12 0 5.302 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.296c0-6.627-5.373-12-12-12',
  whatsapp: 'M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 0 1 2.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 0 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 0 0-3.48-8.413Z',
  website: 'M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm6.93 6h-2.95a15.65 15.65 0 0 0-1.38-3.56A8.03 8.03 0 0 1 18.93 8zM12 4.04c.83 1.2 1.48 2.53 1.91 3.96h-3.82c.43-1.43 1.08-2.76 1.91-3.96zM4.26 14C4.1 13.36 4 12.69 4 12s.1-1.36.26-2h3.38c-.08.66-.14 1.32-.14 2 0 .68.06 1.34.14 2H4.26zm.82 2h2.95c.32 1.25.78 2.45 1.38 3.56A7.987 7.987 0 0 1 5.08 16zm2.95-8H5.08a7.987 7.987 0 0 1 4.33-3.56A15.65 15.65 0 0 0 8.03 8zM12 19.96c-.83-1.2-1.48-2.53-1.91-3.96h3.82c-.43 1.43-1.08 2.76-1.91 3.96zM14.34 14H9.66c-.09-.66-.16-1.32-.16-2 0-.68.07-1.35.16-2h4.68c.09.65.16 1.32.16 2 0 .68-.07 1.34-.16 2zm.25 5.56c.6-1.11 1.06-2.31 1.38-3.56h2.95a8.03 8.03 0 0 1-4.33 3.56zM16.36 14c.08-.66.14-1.32.14-2 0-.68-.06-1.34-.14-2h3.38c.16.64.26 1.31.26 2s-.1 1.36-.26 2h-3.38z'
};

function iconSvg(name, color = COLORS.ink, size = 14) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true" style="display:inline-block;vertical-align:-2px;"><path fill="${color}" d="${ICON_PATHS[name] || ICON_PATHS.website}" /></svg>`;
}

/** Association social profiles shown in every email footer. */
const GSHA_SOCIALS = [
  ['linkedin', 'LinkedIn', 'https://www.linkedin.com/company/gsha.official'],
  ['facebook', 'Facebook', 'https://www.facebook.com/gsha.pak'],
  ['instagram', 'Instagram', 'https://www.instagram.com/gsha.official/']
];

/** Build a clickable social icon link for email. */
function socialIcon(url, label, iconName) {
  if (!url) return '';
  return `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;margin-right:14px;color:${COLORS.ink};text-decoration:none;font-size:13px;font-weight:600;">${iconSvg(iconName)}<span style="margin-left:5px;">${escapeHtml(label)}</span></a>`;
}

/** Footer row of GSHA social links (inline CID image + label). */
function footerSocials() {
  const items = GSHA_SOCIALS.map(([icon, label, url]) => (
    `<a href="${url}" target="_blank" rel="noopener noreferrer" style="display:inline-block;margin:4px 14px 4px 0;color:${COLORS.softInk};text-decoration:none;font-size:11px;font-weight:600;"><img src="cid:social-${icon}" width="14" height="14" alt="${label}" style="vertical-align:-2px;border:0;margin-right:5px;" /><span>${label}</span></a>`
  )).join('');
  return `<div style="margin:0 0 10px;line-height:1.8;">${items}</div>`;
}

/** Build social links block with icons for welcome email. */
function buildSocialHtml(socialLinks) {
  if (!socialLinks || typeof socialLinks !== 'object') return '';
  const items = [];
  if (socialLinks.linkedin) items.push(socialIcon(socialLinks.linkedin, 'LinkedIn', 'linkedin'));
  if (socialLinks.github) items.push(socialIcon(socialLinks.github, 'GitHub', 'github'));
  if (socialLinks.whatsapp) items.push(socialIcon(socialLinks.whatsapp, 'WhatsApp', 'whatsapp'));
  if (socialLinks.website) items.push(socialIcon(socialLinks.website, 'Website', 'website'));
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
  <meta name="color-scheme" content="light only" />
  <meta name="supported-color-schemes" content="light only" />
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
            <td align="center" style="padding:24px 30px;background:${COLORS.sand};border-bottom:1px solid ${COLORS.sandBorder};">
              <a href="${home}" target="_blank" rel="noopener noreferrer" style="display:inline-block;background:#ffffff;border:1px solid #e5d8c5;border-radius:12px;padding:10px 20px;text-decoration:none;">
                <img src="${logo}" alt="${escapeHtml(BRAND.shortName)}" width="210" style="display:block;max-width:210px;height:auto;border:0;" />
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
              ${footerSocials()}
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
    title: 'Your company listing got approved',
    message: 'Great news: your company listing has been reviewed and approved by the GSHA moderation team. It is now live and visible in the directory.'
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
export function listingDecisionEmailHtml({ companyName = '', decision = '', reason = '' }) {  const config = LISTING_DECISIONS[decision] || LISTING_DECISIONS.more_info;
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

/** Branded awaiting-approval email sent when a new user verifies their email on registration. */
export function awaitingApprovalEmailHtml({ name = '', companyName = '', dashboardUrl = '' }) {
  const dashLink = dashboardUrl
    ? `<p style="margin:18px 0;font-size:13px;line-height:1.7;">
      <a href="${escapeHtml(dashboardUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:10px 18px;background:${COLORS.ink};color:#ffffff;text-decoration:none;border-radius:8px;font-weight:700;">Open Company Dashboard</a>
    </p>`
    : '';

  return brandEmail({
    title: `Your ${BRAND.shortName} listing is awaiting approval`,
    preheader: `${companyName || 'Your listing'} is awaiting approval on ${BRAND.shortName}`,
    contentHtml: [
      eyebrow('Registration received'),
      heading('Your listing is awaiting approval'),
      paragraph(`Hello ${escapeHtml(name || 'there')},`),
      paragraph(`Thank you for registering${companyName ? ` <strong>${escapeHtml(companyName)}</strong>` : ''} with ${BRAND.shortName}. Your email has been verified and your listing is now <strong>awaiting approval</strong>.`),
      `<div style="margin:0 0 20px;padding:16px 18px;background:${COLORS.sand};border:1px solid ${COLORS.sandBorder};border-left:3px solid ${COLORS.rust};border-radius:0 10px 10px 0;color:${COLORS.ink};font-size:13px;line-height:1.7;">
        <strong>Speed up your approval:</strong> Log in to your dashboard and complete your phone OTP verification, office location confirmation, and business registration documents (FBR NTN, SECP, or PSEB). Once verified, we will send you a welcome email confirming your listing is live.
      </div>`,
      dashLink,
      paragraph('If you have any questions, please contact us through the directory\'s contact page.'),
      paragraph('Best regards,'),
      paragraph(BRAND.name)
    ].join('')
  });
}

/** Branded welcome email sent once a company's listing is approved. */
export function welcomeEmailHtml({ name = '', companyName = '', socialLinks = {}, companyUrl = '' }) {
  const socialHtml = buildSocialHtml(socialLinks);

  const companyUrlHtml = companyUrl
    ? `<p style="margin:12px 0;font-size:13px;line-height:1.7;">
      <a href="${escapeHtml(companyUrl)}" target="_blank" rel="noopener noreferrer" style="color:${COLORS.ink};text-decoration:none;font-weight:700;">View ${escapeHtml(companyName || BRAND.name)} on ${escapeHtml(BRAND.shortName)}</a>
    </p>`
    : '';

  return brandEmail({
    title: 'Welcome to Gujranwala Software House Association',
    preheader: `Welcome to ${BRAND.shortName} — your listing is now live`,
    contentHtml: [
      eyebrow('Listing approved'),
      heading(`Welcome to GSHA, ${companyName || name || 'there'}`),
      paragraph(`Hello ${escapeHtml(name || companyName || 'there')},`),
      paragraph(`Great news! Your listing${companyName ? ` for <strong>${escapeHtml(companyName)}</strong>` : ''} has been approved and is now live on the ${BRAND.shortName} directory.`),
      socialHtml,
      companyUrlHtml,
      paragraph('If you have any questions, please visit our help center or contact us through the directory\'s contact page.'),
      paragraph('Best regards,'),
      paragraph(BRAND.name)
    ].join('')
  });
}

/** Internal alert to the association inbox when a new company listing is submitted. */
export function adminNewListingEmailHtml({
  companyName = '',
  companyEmail = '',
  contactName = '',
  contactEmail = '',
  phone = '',
  website = '',
  city = '',
  submittedAt = new Date()
}) {
  const adminUrl = `${siteUrl()}/admin`;
  const displayName = String(companyName || 'Company').trim();
  const rows = [
    ['Company', displayName],
    ['Business Email', companyEmail],
    ['Submitted By', [contactName, contactEmail].filter(Boolean).join(' · ')],
    ['Phone', phone],
    ['Website', website],
    ['City', city],
    ['Date Submitted', new Date(submittedAt).toLocaleString('en-PK', { dateStyle: 'medium', timeStyle: 'short' })]
  ].filter(([, value]) => value);

  const detailsTable = `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="width:100%;margin:0 0 24px;border:1px solid ${COLORS.sandBorder};border-radius:12px;overflow:hidden;">
    ${rows.map(([label, value], index) => `
    <tr style="background:${index % 2 ? '#ffffff' : COLORS.sand};">
      <td style="padding:11px 16px;font-size:11px;font-weight:800;letter-spacing:.6px;text-transform:uppercase;color:${COLORS.ink};width:150px;vertical-align:top;">${escapeHtml(label)}</td>
      <td style="padding:11px 16px;font-size:13px;line-height:1.5;color:${COLORS.muted};text-align:left;word-break:break-word;">${escapeHtml(value)}</td>
    </tr>`).join('')}
  </table>`;

  return brandEmail({
    title: `New Company Listing: ${displayName}`,
    preheader: `${displayName} submitted a new company listing for review.`,
    contentHtml: [
      eyebrow('New Company Listing'),
      heading('New Company Listing Submitted for Review'),
      paragraph(`<strong>${escapeHtml(displayName)}</strong> has registered on the ${escapeHtml(BRAND.name)} directory. The listing is waiting in the moderation queue and needs an administrator to review it.`),
      detailsTable,
      `<p style="margin:0 0 18px;text-align:center;"><a href="${escapeHtml(adminUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:13px 26px;background:${COLORS.rust};color:#ffffff;font-weight:700;text-decoration:none;border-radius:10px;font-size:14px;">Review in Admin Console</a></p>`,
      paragraph(`<span style="font-size:12px;color:${COLORS.muted};">If the button does not work, copy and paste this link into your browser: ${escapeHtml(adminUrl)}</span>`)
    ].join(''),
    footerNote: 'This is an automated notification sent to GSHA administrators.'
  });
}

const JOB_DECISIONS = {
  approve: {
    eyebrow: 'Job approved',
    title: 'Your job is now live',
    message: 'Your job listing passed review and is now visible on the GSHA Jobs board for 30 days. You can renew it from your company dashboard before it expires.'
  },
  request_changes: {
    eyebrow: 'Changes requested',
    title: 'Your job needs a few changes',
    message: 'The moderation team reviewed your job and asked for changes before it can go live. Update the listing in your company dashboard and resubmit it.'
  },
  reject: {
    eyebrow: 'Job rejected',
    title: 'Your job was not approved',
    message: 'The moderation team could not approve this job listing. Please review the reason below before posting again.'
  }
};

/** Branded decision email for a job listing (approved / changes requested / rejected). */
export function jobDecisionEmailHtml({ companyName = '', jobTitle = '', decision = 'approve', reason = '' }) {
  const config = JOB_DECISIONS[decision] || JOB_DECISIONS.request_changes;
  const note = String(reason || '').trim()
    ? `<div style="margin:4px 0 22px;padding:16px 18px;background:${COLORS.sand};border-left:3px solid ${COLORS.rust};border-radius:0 10px 10px 0;color:${COLORS.ink};font-size:13px;line-height:1.7;">${escapeHtml(reason)}</div>`
    : '';
  const contentHtml = [
    eyebrow(config.eyebrow),
    heading(config.title),
    paragraph(`Hello ${escapeHtml(companyName || 'team')},`),
    paragraph(`This is an update about your job listing <strong>${escapeHtml(jobTitle || 'Untitled job')}</strong>.`),
    paragraph(config.message),
    note,
    paragraph(`Manage your jobs from the company dashboard on ${escapeHtml(BRAND.name)}.`)
  ].join('');

  return brandEmail({
    title: `${BRAND.shortName} job update: ${jobTitle}`,
    preheader: config.eyebrow,
    contentHtml,
    footerNote: 'You are receiving this because your company posted a job on GSHA.'
  });
}

/** Alert to the company when someone applies to one of its jobs. */
export function jobApplicationEmailHtml({ companyName = '', jobTitle = '', applicantName = '', applicantEmail = '' }) {
  const contentHtml = [
    eyebrow('New job applicant'),
    heading('Someone applied to your job'),
    paragraph(`Hello ${escapeHtml(companyName || 'team')},`),
    paragraph(`<strong>${escapeHtml(applicantName || 'A candidate')}</strong> (${escapeHtml(applicantEmail)}) applied for <strong>${escapeHtml(jobTitle || 'your job')}</strong>.`),
    paragraph('Review the applicant, download their CV and update their status in your company dashboard.')
  ].join('');

  return brandEmail({
    title: `New applicant: ${jobTitle}`,
    preheader: `${applicantName} applied to ${jobTitle}`,
    contentHtml
  });
}

/** Daily digest of new applicants, grouped per job. */
export function jobApplicantDigestEmailHtml({ companyName = '', jobs = [] }) {
  const blocks = jobs.map((entry) => `
    <div style="margin:0 0 16px;padding:14px 16px;background:${COLORS.sand};border:1px solid ${COLORS.sandBorder};border-radius:12px;">
      <div style="font-weight:800;color:${COLORS.ink};margin-bottom:6px;">${escapeHtml(entry.title)} <span style="color:${COLORS.muted};font-weight:600;">(${entry.applicants.length} new)</span></div>
      ${entry.applicants.map((a) => `<div style="font-size:13px;color:${COLORS.muted};padding:2px 0;">${escapeHtml(a.name || 'Candidate')} · ${escapeHtml(a.email || '')}${a.role ? ` · ${escapeHtml(a.role)}` : ''}</div>`).join('')}
    </div>`).join('');

  const contentHtml = [
    eyebrow('Daily applicant digest'),
    heading('New applicants today'),
    paragraph(`Hello ${escapeHtml(companyName || 'team')}, here is a summary of the candidates who applied to your jobs recently.`),
    blocks || paragraph('No new applicants.'),
    paragraph('Open your company dashboard to shortlist or reject candidates.')
  ].join('');

  return brandEmail({
    title: `${BRAND.shortName} daily applicant digest`,
    preheader: 'New applicants for your jobs',
    contentHtml
  });
}

/** Branded confirmation email sent when a user confirms event attendance. */
export function eventAttendanceEmailHtml({
  eventTitle = '',
  eventDate = '',
  eventTime = '',
  location = '',
  personCount = 1,
  personNames = [],
  phone = '',
  email = ''
}) {
  const namesList = personNames.length > 0
    ? personNames.map((n) => `<li>${escapeHtml(n)}</li>`).join('')
    : '';
  return brandEmail({
    title: `Attendance Confirmed: ${eventTitle}`,
    preheader: `Your attendance for ${eventTitle} is confirmed.`,
    contentHtml: [
      eyebrow('Attendance confirmed'),
      heading(eventTitle || 'Event Check-In Confirmed'),
      paragraph(`Thank you for confirming your attendance. Below are your check-in details:`),
      `<div style="margin:0 0 20px;padding:16px 18px;background:${COLORS.sand};border:1px solid ${COLORS.sandBorder};border-left:3px solid ${COLORS.rust};border-radius:0 10px 10px 0;color:${COLORS.ink};font-size:13px;line-height:1.8;">
        ${eventDate ? `<div><strong>Date:</strong> ${escapeHtml(eventDate)}</div>` : ''}
        ${eventTime ? `<div><strong>Time:</strong> ${escapeHtml(eventTime)}</div>` : ''}
        ${location ? `<div><strong>Location:</strong> ${escapeHtml(location)}</div>` : ''}
        <div><strong>Number of persons:</strong> ${Number(personCount) || 1}</div>
        ${namesList ? `<div><strong>Attendees:</strong><ul style="margin:4px 0 0 18px;padding:0;">${namesList}</ul></div>` : ''}
        ${phone ? `<div><strong>Phone:</strong> ${escapeHtml(phone)}</div>` : ''}
        ${email ? `<div><strong>Email:</strong> ${escapeHtml(email)}</div>` : ''}
      </div>`,
      paragraph('We look forward to seeing you there!'),
      paragraph(BRAND.name)
    ].join('')
  });
}

/** Branded event/announcement email modeled on the official GSHA event poster layout. */
export function committeePostEmailHtml({
  type = 'announcement',
  title = '',
  summary = '',
  body = '',
  eventDate = '',
  eventTime = '',
  location = '',
  detailUrl = '',
  attendanceUrl = '',
  qrDataUrl = ''
}) {
  const isEvent = type === 'event';
  const ctaUrl = (isEvent && attendanceUrl) ? attendanceUrl : detailUrl;
  const displayHost = (() => {
    try {
      const u = new URL(ctaUrl);
      return `${u.hostname}${u.pathname === '/' ? '' : u.pathname}`;
    } catch {
      return 'gsha.pk';
    }
  })();

  if (!isEvent) {
    const buttonHtml = detailUrl
      ? `<p style="margin:22px 0;text-align:center;">
        <a href="${escapeHtml(detailUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:12px 24px;background:#042436;color:#ffffff;text-decoration:none;border-radius:10px;font-weight:700;font-size:13px;">Read Full Announcement</a>
      </p>`
      : '';
    return brandEmail({
      title: `${BRAND.shortName} Announcement: ${title}`,
      preheader: summary || title,
      contentHtml: [
        eyebrow('Official Announcement'),
        heading(title),
        summary ? paragraph(escapeHtml(summary)) : '',
        body ? paragraph(escapeHtml(body).replace(/\n/g, '<br/>')) : '',
        buttonHtml,
        paragraph('Best regards,'),
        paragraph(BRAND.name)
      ].join('')
    });
  }

  const qrBlock = qrDataUrl
    ? `<td style="padding-left:16px;border-left:1px solid #decfb8;vertical-align:middle;white-space:nowrap;">
        <table role="presentation" cellpadding="0" cellspacing="0" border="0">
          <tr>
            <td style="vertical-align:middle;">
              <img src="${qrDataUrl}" alt="Scan to Register" width="56" height="56" style="display:block;border:1px solid #e5d8c5;border-radius:6px;background:#ffffff;padding:2px;" />
            </td>
            <td style="padding-left:8px;vertical-align:middle;font-family:Arial,Helvetica,sans-serif;font-size:11px;line-height:1.3;color:#042436;font-weight:600;">
              Scan to<br/>Register
            </td>
          </tr>
        </table>
      </td>`
    : '';

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1.0" />
    <meta name="color-scheme" content="light only" />
    <meta name="supported-color-schemes" content="light only" />
    <title>${escapeHtml(title)}</title>
  </head>
  <body style="margin:0;padding:0;background:#ede3d2;font-family:Arial,Helvetica,sans-serif;color:#042436;">
    <span style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(summary || title)}</span>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#ede3d2;padding:24px 12px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;background:#f9f3e9;border:1px solid #decfb8;border-radius:14px;overflow:hidden;">
            <!-- Header Brand -->
            <tr>
              <td align="center" style="padding:28px 24px 10px;">
                <div style="display:inline-block;background:#ffffff;border:1px solid #e5d8c5;border-radius:12px;padding:10px 22px;">
                  <div style="font-size:34px;font-weight:800;letter-spacing:-1px;line-height:1;color:#042436;">
                    G<span style="color:#b85232;">@</span>SHA
                  </div>
                </div>
              </td>
            </tr>

            <!-- Eyebrow Pill -->
            <tr>
              <td align="center" style="padding:14px 24px 6px;">
                <span style="display:inline-block;padding:6px 16px;background:#f2dfd3;border-radius:999px;font-size:10px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:#a0401d;">
                  OFFICIAL GSHA EVENT
                </span>
              </td>
            </tr>

            <!-- Two-Tone Hero Headline -->
            <tr>
              <td align="center" style="padding:12px 24px 6px;">
                <div style="font-size:44px;font-weight:900;line-height:0.98;letter-spacing:-0.5px;text-transform:uppercase;color:#c25934;">
                  RESERVE
                </div>
                <div style="font-size:44px;font-weight:900;line-height:1.02;letter-spacing:-0.5px;text-transform:uppercase;color:#042436;">
                  YOUR SEAT
                </div>
              </td>
            </tr>

            <!-- Event Title & Summary -->
            <tr>
              <td align="center" style="padding:14px 32px 10px;">
                <div style="font-size:17px;font-weight:800;letter-spacing:0.3px;text-transform:uppercase;color:#a0401d;line-height:1.3;">
                  ${escapeHtml(title)}
                </div>
                ${summary ? `<p style="margin:8px 0 0;font-size:14px;color:#1e3a4a;line-height:1.5;font-weight:500;">${escapeHtml(summary)}</p>` : ''}
              </td>
            </tr>

            ${body ? `
            <tr>
              <td align="center" style="padding:4px 36px 18px;">
                <div style="border-top:1px solid #e3d6c3;padding-top:14px;font-size:13px;color:#2c4452;line-height:1.65;">
                  ${escapeHtml(body).replace(/\n/g, '<br/>')}
                </div>
              </td>
            </tr>` : ''}

            <!-- 3-Column Date / Time / Venue + RSVP Box -->
            <tr>
              <td style="padding:8px 24px 26px;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#fdf8f0;border:1px solid #decfb8;border-top:3px solid #c25934;border-radius:10px;overflow:hidden;">
                  <tr>
                    <td style="padding:16px 14px;width:36%;vertical-align:top;border-right:1px solid #e3d6c3;">
                      <div style="font-size:9px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:#a0401d;margin-bottom:4px;">DATE</div>
                      <div style="font-size:13px;font-weight:700;color:#042436;line-height:1.35;">${escapeHtml(eventDate || 'To be announced')}</div>
                    </td>
                    <td style="padding:16px 14px;width:28%;vertical-align:top;border-right:1px solid #e3d6c3;">
                      <div style="font-size:9px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:#a0401d;margin-bottom:4px;">TIME</div>
                      <div style="font-size:13px;font-weight:700;color:#042436;line-height:1.35;">${escapeHtml(eventTime || 'TBA')}</div>
                    </td>
                    <td style="padding:16px 14px;width:36%;vertical-align:top;">
                      <div style="font-size:9px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:#a0401d;margin-bottom:4px;">VENUE</div>
                      <div style="font-size:13px;font-weight:700;color:#042436;line-height:1.35;">${escapeHtml(location || 'TBA')}</div>
                    </td>
                  </tr>
                  <tr>
                    <td colspan="3" align="center" style="border-top:1px solid #e3d6c3;padding:14px 16px 18px;">
                      <div style="font-size:10px;font-weight:800;letter-spacing:0.8px;text-transform:uppercase;color:#042436;margin-bottom:12px;">
                        LIMITED SEATS &nbsp;&bull;&nbsp; REGISTRATION MANDATORY FOR ATTENDANCE
                      </div>
                      <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                        <tr>
                          <td style="vertical-align:middle;">
                            <a href="${escapeHtml(ctaUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:10px 18px;background:#f5e5d9;border:1px solid #c25934;border-radius:8px;color:#042436;text-decoration:none;font-size:12px;font-weight:700;">
                              Confirm Your Attendance${displayHost && displayHost.length <= 28 ? ` at ${escapeHtml(displayHost)}` : ''}
                            </a>
                          </td>
                          ${qrBlock}
                        </tr>
                      </table>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>

            <!-- Bottom Navy Bar with Terracotta Stripe -->
            <tr>
              <td style="border-top:4px solid #a0401d;background:#042436;padding:12px 24px;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                  <tr>
                    <td style="font-size:10px;font-weight:700;letter-spacing:0.9px;text-transform:uppercase;color:#f9f3e9;">
                      GUJRANWALA SOFTWARE HOUSE ASSOCIATION
                    </td>
                    <td align="right" style="font-size:11px;font-weight:600;color:#f9f3e9;">
                      <a href="https://gsha.pk" target="_blank" rel="noopener noreferrer" style="color:#f9f3e9;text-decoration:none;">gsha.pk</a>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}
