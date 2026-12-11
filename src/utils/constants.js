// Shared, canonical values used across API responses and transactional emails.

export const BRAND = {
  name: 'Gujranwala Software House Association',
  shortName: 'GSHA',
  email: 'no-reply@gsha.pk',
  // Override with EMAIL_LOGO_URL when the site is hosted somewhere other than CLIENT_URL.
  logoUrl: null,
  siteUrl: null
};

// OTPs are short-lived on purpose. Keep the server expiry and the UI countdown in sync.
export const OTP_EXPIRY_MS = 90 * 1000;
export const OTP_EXPIRY_SECONDS = OTP_EXPIRY_MS / 1000;
