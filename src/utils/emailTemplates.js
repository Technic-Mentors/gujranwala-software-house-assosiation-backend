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
  if (process.env.EMAIL_LOGO_URL || BRAND.logoUrl) return process.env.EMAIL_LOGO_URL || BRAND.logoUrl;
  return `${siteUrl()}/gsha-logo.png`;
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
export function welcomeEmailHtml({ name = '', companyName = '', socialLinks = '', companyUrl = '' }) {
  const socialHtml = socialLinks
    ? `<div style="margin:20px 0;padding:16px 18px;background:${COLORS.sand};border:1px solid ${COLORS.sandBorder};border-radius:12px;color:${COLORS.ink};font-size:14px;line-height:1.7;">
      <p style="margin:0 0 8px;font-size:13px;line-height:1.7;"><strong>Connect with us:</strong></p>
      ${socialHtml}
    </div>`
    : '';

  const companyUrlHtml = companyUrl
    ? `<p style="margin:12px 0;font-size:13px;line-height:1.7;">
      <a href="${companyUrl}" target="_blank" rel="noopener noreferrer" style="color:${COLORS.ink};text-decoration:none;font-weight:700;">${BRAND.name} Company Profile</a>
    </p>`
    : '';

  return brandEmail({
    title: 'Welcome to Gujranwala Software House Association',
    preheader: `Welcome message valid for ${OTP_EXPIRY_SECONDS} seconds`,
    contentHtml: [
      eyebrow('Welcome to our community'),
      heading('Welcome to GSHA, ${name}'),
      paragraph(`Hello ${escapeHtml(name || 'there')},`),
      paragraph('Thank you for registering with ${BRAND.shortName}. We are excited to have you as part of our community of verified software houses in Gujranwala.'),
      socialHtml,
      companyUrlHtml,
      paragraph('If you have any questions, please visit our help center or contact us through the directory\'s contact page.'),
      paragraph('Best regards,'),
      paragraph('Best regards,'), paragraph(BRAND.name)
    ].join('')
  });
}