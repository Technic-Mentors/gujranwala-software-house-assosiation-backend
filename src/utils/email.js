import nodemailer from 'nodemailer';
import { BRAND } from './constants.js';
import { GSHA_EMAIL_LOGO_BASE64 } from './emailLogo.js';
import { SOCIAL_ICON_BASE64 } from './emailSocialIcons.js';

let transporter = null;

function getTransporter() {
  if (transporter) return transporter;
  if (process.env.SMTP_HOST && process.env.SMTP_USER) {
    const port = Number(process.env.SMTP_PORT) || 587;
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure: port === 465,
      auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS
      }
    });
  }
  return transporter;
}

export function isSmtpConfigured() {
  return Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
}

/**
 * Always present GSHA as the sender — never "GSHA Directory".
 * A custom SMTP_FROM is honoured unless it still uses the old display name.
 */
export function fromAddress() {
  const raw = String(process.env.SMTP_FROM || `${BRAND.name} <${BRAND.email}>`).trim();
  const match = raw.match(/^(.*?)\s*<([^>]+)>$/);
  if (!match) return `${BRAND.name} <${raw || BRAND.email}>`;
  const address = match[2].trim();
  const displayName = match[1].trim().replace(/^"|"$/g, '');
  if (!displayName || /gsha\s*directory/i.test(displayName)) {
    return `${BRAND.name} <${address}>`;
  }
  return `${displayName} <${address}>`;
}

/**
 * Sends a transactional email (PL-INT-01).
 * Falls back to structured console logging in development when SMTP is not configured.
 */
export async function sendEmail({ to, subject, html, text, replyTo }) {
  const mail = getTransporter();
  if (!mail) {
    console.log(`\n[EMAIL-DEV] From: ${fromAddress()} | To: ${to} | Subject: ${subject}\n${text || html}\n`);
    return { delivered: true, devMode: true };
  }
  const attachments = [];
  if (html?.includes('cid:gsha-logo')) {
    attachments.push({
      filename: 'gsha-logo.png',
      content: Buffer.from(GSHA_EMAIL_LOGO_BASE64, 'base64'),
      contentType: 'image/png',
      cid: 'gsha-logo',
      // Inline so Gmail renders it in the body instead of listing it as a file.
      contentDisposition: 'inline'
    });
  }
  for (const [cid, base64] of Object.entries(SOCIAL_ICON_BASE64)) {
    if (html?.includes(`cid:${cid}`)) {
      attachments.push({
        filename: `${cid}.png`,
        content: Buffer.from(base64, 'base64'),
        contentType: 'image/png',
        cid,
        contentDisposition: 'inline'
      });
    }
  }
  const info = await mail.sendMail({ from: fromAddress(), to, subject, html, text, replyTo, attachments: attachments.length ? attachments : undefined });
  return { delivered: true, devMode: false, messageId: info.messageId };
}
