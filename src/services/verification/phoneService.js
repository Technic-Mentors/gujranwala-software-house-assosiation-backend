import crypto from 'crypto';
import axios from 'axios';

export function normalizePakistanPhone(rawPhone) {
  const digits = String(rawPhone || '').replace(/[^\d+]/g, '');
  if (!digits) return null;

  if (/^\+92\d{10}$/.test(digits)) return digits;
  if (/^92\d{10}$/.test(digits)) return `+${digits}`;
  if (/^0\d{10}$/.test(digits)) return `+92${digits.slice(1)}`;
  if (/^\d{10}$/.test(digits) && digits.startsWith('3')) return `+92${digits}`;
  return null;
}

export function hashOtp(otp) {
  return crypto.createHash('sha256').update(String(otp)).digest('hex');
}

export function isTwilioConfigured() {
  return Boolean(
    process.env.TWILIO_ACCOUNT_SID &&
    process.env.TWILIO_AUTH_TOKEN &&
    process.env.TWILIO_VERIFY_SERVICE_SID
  );
}

/**
 * Sends a +92 verification OTP via Twilio Verify when configured.
 * Returns { sentVia: 'twilio_sms' } or { sentVia: 'email_fallback' } for the free stack.
 */
export async function dispatchPhoneOtp(normalizedPhone, otp) {
  if (isTwilioConfigured()) {
    const auth = Buffer.from(`${process.env.TWILIO_ACCOUNT_SID}:${process.env.TWILIO_AUTH_TOKEN}`).toString('base64');
    const url = `https://verify.twilio.com/v2/Services/${process.env.TWILIO_VERIFY_SERVICE_SID}/Verifications`;
    const body = new URLSearchParams({ To: normalizedPhone, Channel: 'sms' });
    await axios.post(url, body.toString(), {
      timeout: 10000,
      headers: {
        Authorization: `Basic ${auth}`,
        'Content-Type': 'application/x-www-form-urlencoded'
      }
    });
    return { sentVia: 'twilio_sms' };
  }
  // Free fallback: route handles emailing the OTP via existing SMTP.
  return { sentVia: 'email_fallback', otp };
}

export async function checkTwilioOtp(normalizedPhone, code) {
  const auth = Buffer.from(`${process.env.TWILIO_ACCOUNT_SID}:${process.env.TWILIO_AUTH_TOKEN}`).toString('base64');
  const url = `https://verify.twilio.com/v2/Services/${process.env.TWILIO_VERIFY_SERVICE_SID}/VerificationCheck`;
  const body = new URLSearchParams({ To: normalizedPhone, Code: String(code).trim() });
  const res = await axios.post(url, body.toString(), {
    timeout: 10000,
    headers: {
      Authorization: `Basic ${auth}`,
      'Content-Type': 'application/x-www-form-urlencoded'
    }
  });
  return res.data?.status === 'approved';
}

export function evaluatePhoneModule(verification, company) {
  const checkedAt = new Date();
  const maxScore = 20;
  const rawPhone = verification?.phoneVerification?.phone || company?.phone || '';
  const normalized = normalizePakistanPhone(rawPhone);

  if (!rawPhone) {
    return {
      status: 'needs_info',
      score: 0,
      maxScore,
      source: 'phone_validator',
      summary: 'No Pakistani (+92) phone number provided.',
      details: { validFormat: false, otpVerified: false },
      checkedAt
    };
  }

  if (!normalized) {
    return {
      status: 'needs_info',
      score: 0,
      maxScore,
      source: 'phone_validator',
      summary: 'Phone number does not match Pakistani (+92) format.',
      details: { rawPhone, validFormat: false, otpVerified: false },
      checkedAt
    };
  }

  if (verification?.phoneVerification?.verified) {
    const channel = verification.phoneVerification.channel || 'email_fallback';
    const isSms = channel === 'twilio_sms';
    return {
      status: isSms ? 'pass' : 'partial',
      score: isSms ? 20 : 15,
      maxScore,
      source: channel,
      summary: isSms
        ? `Pakistani phone ${normalized} verified via SMS OTP.`
        : `Pakistani phone ${normalized} format valid and confirmed via free Email OTP (SMS provider not configured).`,
      details: { phone: normalized, validFormat: true, otpVerified: true, channel },
      checkedAt: verification.phoneVerification.verifiedAt || checkedAt
    };
  }

  return {
    status: 'pending',
    score: 5,
    maxScore,
    source: 'phone_validator',
    summary: `Valid +92 phone format (${normalized}), awaiting OTP verification.`,
    details: { phone: normalized, validFormat: true, otpVerified: false },
    checkedAt
  };
}
