import express from 'express';
import crypto from 'crypto';
import slugify from 'slugify';
import { authenticator } from 'otplib';
import QRCode from 'qrcode';
import User from '../models/User.js';
import Company from '../models/Company.js';
import { authenticate, signToken } from '../middleware/auth.js';
import { sendEmail, isSmtpConfigured } from '../utils/email.js';
import { BRAND, OTP_EXPIRY_MS, OTP_EXPIRY_SECONDS } from '../utils/constants.js';
import { otpEmailHtml, awaitingApprovalEmailHtml, adminNewListingEmailHtml } from '../utils/emailTemplates.js';
import { recordAudit } from '../utils/audit.js';
import { runVerificationChecks } from '../services/verification/verificationRunner.js';

const router = express.Router();

function generateOtp() {
  return String(crypto.randomInt(100000, 1000000));
}

function otpExpiresAt() {
  return new Date(Date.now() + OTP_EXPIRY_MS);
}

async function sendOtpEmail(user, otp, purpose = 'GSHA account', title = 'Verify your email address') {
  const subject = `Your ${BRAND.shortName} verification code`;
  const text = `Hello ${user.name},\n\nYour 6-digit ${BRAND.shortName} verification code is: ${otp}\n\nThis code expires in ${OTP_EXPIRY_SECONDS} seconds.\n\nIf you did not request this code, please ignore this email.`;
  return sendEmail({ to: user.email, subject, text, html: otpEmailHtml({ name: user.name, otp, purpose, title }) });
}

// PL-ACC-01: Register a software house + company user
router.post('/register-company', async (req, res) => {
  try {
    const { name, email, password, companyName, city, website, phone, tagline, consentGiven } = req.body;
    if (!email || !companyName) {
      return res.status(400).json({ error: 'Company name and business email are required.' });
    }

    const existing = await User.findOne({ email: email.toLowerCase() });
    if (existing) {
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }

    const baseSlug = slugify(companyName, { lower: true, strict: true }) || 'company';
    let slug = baseSlug;
    let counter = 1;
    while (await Company.findOne({ slug })) {
      slug = `${baseSlug}-${counter++}`;
    }

    const verificationToken = crypto.randomBytes(20).toString('hex');
    const otp = generateOtp();
    const passwordHash = await User.hashPassword(password || crypto.randomBytes(24).toString('hex'));

    const company = await Company.create({
      name: companyName,
      slug,
      city: city || 'Gujranwala',
      website: website || '',
      email: email.toLowerCase(),
      phone: phone || '',
      tagline: tagline || '',
      listingStatus: 'pending_review', // PL-ACC-03
      verificationLevel: 'unverified',
      membershipStatus: 'non_member',
      consentGiven: true,
      consentAt: new Date()
    });

    const user = await User.create({
      name: name || companyName,
      email: email.toLowerCase(),
      passwordHash,
      passwordSet: Boolean(password),
      role: 'company_user',
      companyId: company._id,
      affiliatedCompanyIds: [company._id],
      emailVerified: false,
      emailVerificationToken: verificationToken,
      emailOtp: otp,
      emailOtpExpiresAt: otpExpiresAt(),
      consentGiven: true,
      consentAt: new Date()
    });

    company.ownerUserId = user._id;
    await company.save();

    // Automatically generate the initial verification report for the new listing
    // without requiring any admin action; never block registration on external checks.
    try {
      await runVerificationChecks(company._id);
    } catch (verifyErr) {
      console.error('[VERIFY] Initial verification report failed:', verifyErr.message);
    }

    await sendOtpEmail(user, otp, `${BRAND.shortName} company account`);

    // Alert the association inbox about the new listing; never block registration.
    try {
      await sendEmail({
        to: process.env.ADMIN_NOTIFICATION_EMAIL || 'hello@kualitysoft.co.uk',
        subject: `[${BRAND.shortName}] New company listing: ${company.name}`,
        text: `A new company listing was submitted.\n\nCompany: ${company.name}\nBusiness email: ${company.email}\nContact: ${user.name} (${user.email})\nPhone: ${company.phone || 'N/A'}\nWebsite: ${company.website || 'N/A'}\nCity: ${city || 'Gujranwala'}\n\nReview it in the admin console.`,
        html: adminNewListingEmailHtml({
          companyName: company.name,
          companyEmail: company.email,
          contactName: user.name,
          contactEmail: user.email,
          phone: company.phone,
          website: company.website,
          city: city || 'Gujranwala'
        }),
        replyTo: company.email || undefined
      });
    } catch (err) {
      console.error('[EMAIL] Could not send new-listing alert:', err.message);
    }

    await recordAudit({
      actor: user,
      action: 'COMPANY_REGISTERED',
      targetType: 'Company',
      targetId: company._id,
      reason: 'New company registration submitted for moderation.'
    });

    const token = signToken(user);
    res.status(201).json({
      token,
      requiresOtpVerification: true,
      user: { id: user._id, name: user.name, email: user.email, role: user.role, companyId: company._id, emailVerified: false },
      company,
      otpExpiresAt: user.emailOtpExpiresAt,
      otpExpirySeconds: OTP_EXPIRY_SECONDS,
      devOtp: process.env.NODE_ENV !== 'production' && !isSmtpConfigured() ? otp : undefined
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PL-ACC-02: Optional buyer registration
router.post('/register-buyer', async (req, res) => {
  try {
    const { name, email, password, consentGiven } = req.body;
    if (!name || !email) {
      return res.status(400).json({ error: 'Name and email are required.' });
    }
    const existing = await User.findOne({ email: email.toLowerCase() });
    if (existing) return res.status(409).json({ error: 'Email already registered.' });

    const passwordHash = await User.hashPassword(password || crypto.randomBytes(24).toString('hex'));
    const verificationToken = crypto.randomBytes(20).toString('hex');
    const otp = generateOtp();
    const user = await User.create({
      name,
      email: email.toLowerCase(),
      passwordHash,
      passwordSet: Boolean(password),
      role: 'buyer',
      emailVerified: false,
      emailVerificationToken: verificationToken,
      emailOtp: otp,
      emailOtpExpiresAt: otpExpiresAt(),
      consentGiven: true,
      consentAt: new Date()
    });

    await sendOtpEmail(user, otp, `${BRAND.shortName} buyer account`);

    const token = signToken(user);
    res.status(201).json({
      token,
      requiresOtpVerification: true,
      user: { id: user._id, name: user.name, email: user.email, role: user.role, emailVerified: false, shortlist: [] },
      otpExpiresAt: user.emailOtpExpiresAt,
      otpExpirySeconds: OTP_EXPIRY_SECONDS,
      devOtp: process.env.NODE_ENV !== 'production' && !isSmtpConfigured() ? otp : undefined
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Job seeker registration: name, email and email OTP only - the profile is
// completed later in the job seeker portal.
router.post('/register-job-seeker', async (req, res) => {
  try {
    const { name, email, consentGiven } = req.body;
    if (!name || !email) return res.status(400).json({ error: 'Name and email are required.' });
    if (!consentGiven) return res.status(400).json({ error: 'Please accept the Terms and Privacy Policy to continue.' });

    const existing = await User.findOne({ email: String(email).toLowerCase() });
    if (existing) return res.status(409).json({ error: 'Email already registered.' });

    const otp = generateOtp();
    const user = await User.create({
      name: String(name).trim().slice(0, 120),
      email: String(email).toLowerCase().trim(),
      role: 'job_seeker',
      emailVerified: false,
      emailOtp: otp,
      emailOtpExpiresAt: otpExpiresAt(),
      consentGiven: true,
      consentAt: new Date()
    });

    await sendOtpEmail(user, otp, `${BRAND.shortName} job seeker account`);

    const token = signToken(user);
    res.status(201).json({
      token,
      requiresOtpVerification: true,
      user: { id: user._id, name: user.name, email: user.email, role: user.role, emailVerified: false },
      otpExpiresAt: user.emailOtpExpiresAt,
      otpExpirySeconds: OTP_EXPIRY_SECONDS,
      devOtp: process.env.NODE_ENV !== 'production' && !isSmtpConfigured() ? otp : undefined
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Verify email token
router.post('/verify-email', async (req, res) => {
  try {
    const { token } = req.body;
    if (!token) return res.status(400).json({ error: 'Verification token is required.' });
    const user = await User.findOne({ emailVerificationToken: token });
    if (!user) return res.status(400).json({ error: 'Invalid or expired verification token.' });

    user.emailVerified = true;
    user.emailVerificationToken = null;
    await user.save();

    if (user.companyId) {
      const company = await Company.findById(user.companyId);
      if (company && company.verificationLevel === 'unverified') {
        company.verificationLevel = 'email_verified';
        await company.save();
      }
    }
    res.json({ message: 'Email verified successfully.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Verify 6-digit email OTP
router.post('/verify-otp', async (req, res) => {
  try {
    const { email, otp } = req.body;
    if (!email || !otp) {
      return res.status(400).json({ error: 'Email and 6-digit OTP are required.' });
    }
    const user = await User.findOne({ email: String(email).toLowerCase().trim() });
    if (!user) return res.status(404).json({ error: 'Account not found.' });

    if (!user.emailOtp || user.emailOtp !== String(otp).trim()) {
      return res.status(400).json({ error: 'Invalid OTP code.' });
    }
    if (!user.emailOtpExpiresAt || user.emailOtpExpiresAt < new Date()) {
      return res.status(400).json({ error: 'OTP has expired. Please request a new code.' });
    }

    const wasUnverified = !user.emailVerified;

    user.emailVerified = true;
    user.emailOtp = null;
    user.emailOtpExpiresAt = null;
    user.emailVerificationToken = null;
    await user.save();

    let company = null;
    if (user.companyId) {
      company = await Company.findById(user.companyId);
      if (company && company.verificationLevel === 'unverified') {
        company.verificationLevel = 'email_verified';
        await company.save();
      }
    }

    // Awaiting-approval email goes out once, when the account is first verified after sign-up.
    // The Welcome email is sent only after the company's listing is approved.
    if (wasUnverified) {
      try {
        await sendEmail({
          to: user.email,
          subject: `${BRAND.shortName}: Your listing is awaiting approval`,
          html: awaitingApprovalEmailHtml({
            name: user.name,
            companyName: company?.name || '',
            dashboardUrl: `${process.env.CLIENT_URL || 'https://gsha-directory.vercel.app'}/dashboard`
          })
        });
      } catch (emailErr) {
        console.error('Awaiting approval email failed:', emailErr.message);
      }
    }

    const token = signToken(user);
    res.json({
      message: 'Email verified successfully.',
      token,
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        companyId: user.companyId,
        affiliatedCompanyIds: user.affiliatedCompanyIds,
        emailVerified: true,
        mfaEnabled: user.mfaEnabled,
        passwordSet: user.passwordSet,
        shortlist: user.shortlist,
        notificationPrefs: user.notificationPrefs
      }
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Resend 6-digit email OTP
router.post('/resend-otp', async (req, res) => {
  try {
    const { email } = req.body;
    if (!email) return res.status(400).json({ error: 'Email is required.' });
    const user = await User.findOne({ email: String(email).toLowerCase().trim() });
    if (!user) return res.status(404).json({ error: 'Account not found.' });

    const otp = generateOtp();
    user.emailOtp = otp;
    user.emailOtpExpiresAt = otpExpiresAt();
    await user.save();

    const purpose = user.role === 'buyer' ? `${BRAND.shortName} buyer account` : `${BRAND.shortName} company account`;
    await sendOtpEmail(user, otp, purpose);

    res.json({
      message: 'A new 6-digit OTP has been sent to your email.',
      otpExpiresAt: user.emailOtpExpiresAt,
      otpExpirySeconds: OTP_EXPIRY_SECONDS,
      devOtp: process.env.NODE_ENV !== 'production' && !isSmtpConfigured() ? otp : undefined
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PL-ACC-05: Login with optional MFA TOTP check and buyer/company differentiation
// Passwordless sign-in: request a 6-digit email OTP
router.post('/request-otp', async (req, res) => {
  try {
    const { email } = req.body;
    if (!email) return res.status(400).json({ error: 'Email is required.' });
    const user = await User.findOne({ email: email.toLowerCase() });
    if (!user) return res.status(404).json({ error: 'No account found with this email.' });

    const otp = generateOtp();
    user.emailOtp = otp;
    user.emailOtpExpiresAt = otpExpiresAt();
    await user.save();

    await sendOtpEmail(user, otp, `${BRAND.shortName} sign-in`, 'Your sign-in code');

    res.json({
      message: '6-digit sign-in OTP sent to your email.',
      email: user.email,
      otpExpiresAt: user.emailOtpExpiresAt,
      otpExpirySeconds: OTP_EXPIRY_SECONDS,
      devOtp: process.env.NODE_ENV !== 'production' && !isSmtpConfigured() ? otp : undefined
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/login', async (req, res) => {
  try {
    const { email, password, totpCode, accountType } = req.body;
    if (!email || !password) return res.status(400).json({ error: 'Email and password are required.' });

    const user = await User.findOne({ email: email.toLowerCase() });
    if (!user || !(await user.comparePassword(password))) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    if (accountType === 'buyer' && !['buyer', 'job_seeker'].includes(user.role)) {
      return res.status(403).json({ error: 'This email is registered as a Company/Staff account. Please use Company / Staff Sign In.' });
    }
    if (accountType === 'company' && user.role === 'buyer') {
      return res.status(403).json({ error: 'This email is registered as a Buyer account. Please use Buyer Sign In.' });
    }

    if (user.mfaEnabled) {
      if (!totpCode) {
        return res.status(200).json({ mfaRequired: true, message: 'Enter your 6-digit MFA code.' });
      }
      const valid = authenticator.verify({ token: String(totpCode), secret: user.mfaSecret });
      if (!valid) {
        return res.status(401).json({ error: 'Invalid MFA code.' });
      }
    }

    const token = signToken(user);
    res.json({
      token,
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        companyId: user.companyId,
        affiliatedCompanyIds: user.affiliatedCompanyIds,
        emailVerified: user.emailVerified,
        mfaEnabled: user.mfaEnabled,
        passwordSet: user.passwordSet,
        shortlist: user.shortlist,
        notificationPrefs: user.notificationPrefs
      }
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Step 1: Request a 6-digit password-reset OTP by email.
router.post('/forgot-password', async (req, res) => {
  try {
    const email = String(req.body.email || '').toLowerCase().trim();
    if (!email) return res.status(400).json({ error: 'Email is required.' });

    const user = await User.findOne({ email });
    if (user) {
      const otp = generateOtp();
      user.resetPasswordToken = otp;
      user.resetPasswordExpires = otpExpiresAt();
      await user.save();

      await sendOtpEmail(user, otp, `${BRAND.shortName} password reset`, 'Reset your password');

      return res.json({
        message: 'If an account exists with that email, a 6-digit password reset code has been sent.',
        email: user.email,
        otpExpiresAt: user.resetPasswordExpires,
        otpExpirySeconds: OTP_EXPIRY_SECONDS,
        devOtp: process.env.NODE_ENV !== 'production' && !isSmtpConfigured() ? otp : undefined
      });
    }

    // Do not reveal whether the email is registered.
    res.json({ message: 'If an account exists with that email, a 6-digit password reset code has been sent.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Step 2: Confirm the emailed OTP and receive a short-lived reset token.
router.post('/forgot-password/verify-otp', async (req, res) => {
  try {
    const email = String(req.body.email || '').toLowerCase().trim();
    const otp = String(req.body.otp || '').trim();
    if (!email || !otp) return res.status(400).json({ error: 'Email and OTP are required.' });

    const user = await User.findOne({
      email,
      resetPasswordToken: otp,
      resetPasswordExpires: { $gt: new Date() }
    });
    if (!user) return res.status(400).json({ error: 'Invalid or expired password reset code.' });

    const resetToken = crypto.randomBytes(32).toString('hex');
    user.resetPasswordToken = resetToken;
    user.resetPasswordExpires = new Date(Date.now() + 15 * 60 * 1000);
    await user.save();

    res.json({ message: 'Email confirmed. Choose a new password.', resetToken });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Step 3: Set the new password using the token from step 2.
router.post('/reset-password', async (req, res) => {
  try {
    const { token, newPassword } = req.body;
    if (!token) return res.status(400).json({ error: 'Reset token is required.' });
    if (!newPassword || String(newPassword).length < 8) {
      return res.status(400).json({ error: 'New password must be at least 8 characters.' });
    }

    const user = await User.findOne({
      resetPasswordToken: token,
      resetPasswordExpires: { $gt: new Date() }
    });
    if (!user) return res.status(400).json({ error: 'Invalid or expired reset session. Please start again.' });

    user.passwordHash = await User.hashPassword(newPassword);
    user.passwordSet = true;
    user.resetPasswordToken = null;
    user.resetPasswordExpires = null;
    await user.save();
    res.json({ message: 'Password updated successfully. You can now sign in.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Set or change the signed-in user's password.
// First time (passwordless account): only the new password is required.
// Afterwards: the current password must be provided.
router.put('/change-password', authenticate, async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;
    if (!newPassword) {
      return res.status(400).json({ error: 'New password is required.' });
    }
    if (String(newPassword).length < 8) {
      return res.status(400).json({ error: 'New password must be at least 8 characters.' });
    }

    const user = await User.findById(req.user._id);
    if (!user) return res.status(404).json({ error: 'Account not found.' });

    if (user.passwordSet) {
      if (!currentPassword) {
        return res.status(400).json({ error: 'Current password is required.' });
      }
      if (String(newPassword) === String(currentPassword)) {
        return res.status(400).json({ error: 'New password must be different from the current password.' });
      }
      if (!(await user.comparePassword(currentPassword))) {
        return res.status(401).json({ error: 'Current password is incorrect.' });
      }
    }

    user.passwordHash = await User.hashPassword(newPassword);
    user.passwordSet = true;
    await user.save();
    res.json({ message: 'Password updated successfully.', passwordSet: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Update the signed-in user's profile details from the profile page.
router.put('/profile', authenticate, async (req, res) => {
  try {
    const updates = {};

    if (req.body.name !== undefined) {
      const name = String(req.body.name || '').trim();
      if (name.length < 2 || name.length > 80) {
        return res.status(400).json({ error: 'Name must be between 2 and 80 characters.' });
      }
      updates.name = name;
    }
    if (req.body.tagline !== undefined) {
      const tagline = String(req.body.tagline || '').trim();
      if (tagline.length > 120) return res.status(400).json({ error: 'Tagline must be 120 characters or fewer.' });
      updates.tagline = tagline;
    }
    if (req.body.bio !== undefined) {
      const bio = String(req.body.bio || '').trim();
      if (bio.length > 600) return res.status(400).json({ error: 'About Me must be 600 characters or fewer.' });
      updates.bio = bio;
    }
    if (req.body.skills !== undefined) {
      if (!Array.isArray(req.body.skills) || req.body.skills.length > 12) {
        return res.status(400).json({ error: 'Add up to 12 skills.' });
      }
      const skills = req.body.skills.map((s) => String(s || '').trim()).filter(Boolean);
      if (skills.some((s) => s.length > 40)) return res.status(400).json({ error: 'Each skill must be 40 characters or fewer.' });
      updates.skills = skills;
    }

    if (!Object.keys(updates).length) return res.status(400).json({ error: 'Nothing to update.' });

    const user = await User.findByIdAndUpdate(req.user._id, updates, { new: true });
    if (!user) return res.status(404).json({ error: 'Account not found.' });
    res.json({
      message: 'Profile updated.',
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        companyId: user.companyId,
        tagline: user.tagline,
        bio: user.bio,
        skills: user.skills
      }
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Resolve the signed-in user's shortlist and drop saves for companies that no longer exist.
router.get('/shortlist-companies', authenticate, async (req, res) => {
  try {
    const user = await User.findById(req.user._id);
    const ids = (user.shortlist || []).map(String);
    const companies = await Company.find({ _id: { $in: ids } })
      .select('name slug logoUrl tagline description city locations teamSizeBand verificationLevel services products listingStatus whatsapp membershipStatus')
      .lean();
    const byId = new Map(companies.map((c) => [String(c._id), c]));
    const ordered = ids.map((id) => byId.get(id)).filter(Boolean);
    if (ordered.length !== ids.length) {
      user.shortlist = user.shortlist.filter((id) => byId.has(String(id)));
      await user.save();
    }
    res.json({ companies: ordered, shortlist: user.shortlist });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// MFA Setup (PL-ACC-05)
router.post('/mfa/setup', authenticate, async (req, res) => {
  try {
    const secret = authenticator.generateSecret();
    const otpauth = authenticator.keyuri(req.user.email, BRAND.shortName, secret);
    const qrDataUrl = await QRCode.toDataURL(otpauth);
    await User.findByIdAndUpdate(req.user._id, { mfaSecret: secret });
    res.json({ secret, qrDataUrl });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/mfa/enable', authenticate, async (req, res) => {
  try {
    const { totpCode } = req.body;
    const user = await User.findById(req.user._id);
    if (!user?.mfaSecret) return res.status(400).json({ error: 'Run MFA setup first.' });
    const valid = authenticator.verify({ token: String(totpCode), secret: user.mfaSecret });
    if (!valid) return res.status(400).json({ error: 'Invalid TOTP code.' });
    user.mfaEnabled = true;
    await user.save();
    res.json({ message: 'MFA enabled for your account.', mfaEnabled: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/me', authenticate, async (req, res) => {
  // Team photos are inline data URLs and can be megabytes; nothing that reads
  // this endpoint needs them, so keep the auth bootstrap response small.
  const company = req.user.companyId
    ? await Company.findById(req.user.companyId).select('-teamMembers.photoUrl')
    : null;
  res.json({ user: req.user, company });
});

// Shortlist toggle (PL-ACC-02, PL-SRC-07)
router.post('/shortlist/:companyId', authenticate, async (req, res) => {
  try {
    const { companyId } = req.params;
    const user = await User.findById(req.user._id);
    const idx = user.shortlist.findIndex((id) => String(id) === String(companyId));
    if (idx >= 0) {
      user.shortlist.splice(idx, 1);
    } else {
      user.shortlist.push(companyId);
    }
    await user.save();
    res.json({ shortlist: user.shortlist });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Notification preferences (PL-DSH-03)
router.put('/notifications', authenticate, async (req, res) => {
  try {
    const { emailOnInquiry, emailOnModeration, weeklyDigest } = req.body;
    const user = await User.findByIdAndUpdate(
      req.user._id,
      {
        notificationPrefs: {
          emailOnInquiry: Boolean(emailOnInquiry),
          emailOnModeration: Boolean(emailOnModeration),
          weeklyDigest: Boolean(weeklyDigest)
        }
      },
      { new: true }
    ).select('-passwordHash -mfaSecret');
    res.json({ notificationPrefs: user.notificationPrefs });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Privacy: Data Export & Deletion Request (PL-PRV-02)
router.get('/export-data', authenticate, async (req, res) => {
  try {
    const user = await User.findById(req.user._id).select('-passwordHash -mfaSecret').lean();
    const company = user.companyId ? await Company.findById(user.companyId).lean() : null;
    res.setHeader('Content-Disposition', 'attachment; filename="gsha-user-data.json"');
    res.json({ exportedAt: new Date().toISOString(), user, company });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/request-deletion', authenticate, async (req, res) => {
  try {
    await User.findByIdAndUpdate(req.user._id, { deletionRequestedAt: new Date() });
    await recordAudit({
      actor: req.user,
      action: 'DATA_DELETION_REQUESTED',
      targetType: 'User',
      targetId: req.user._id,
      reason: req.body.reason || 'User requested account/data deletion.'
    });
    res.json({ message: 'Data deletion request recorded. An administrator will process it per policy.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Google Sign-In (primarily for buyers)
router.post('/google', async (req, res) => {
  try {
    const { credential } = req.body;
    if (!credential) {
      return res.status(400).json({ error: 'Google credential is required.' });
    }

    const verifyRes = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`);
    if (!verifyRes.ok) {
      return res.status(401).json({ error: 'Invalid Google sign-in token.' });
    }
    const payload = await verifyRes.json();

    if (process.env.GOOGLE_CLIENT_ID && payload.aud !== process.env.GOOGLE_CLIENT_ID) {
      return res.status(401).json({ error: 'Google token audience mismatch.' });
    }
    if (!payload.email || payload.email_verified !== 'true') {
      return res.status(401).json({ error: 'Google account email is not verified.' });
    }

    const email = payload.email.toLowerCase();
    let user = await User.findOne({ email });

    if (!user) {
      const passwordHash = await User.hashPassword(crypto.randomBytes(24).toString('hex'));
      user = await User.create({
        name: payload.name || email.split('@')[0],
        email,
        passwordHash,
        role: 'buyer',
        emailVerified: true,
        consentGiven: true,
        consentAt: new Date()
      });
    } else if (!user.emailVerified) {
      user.emailVerified = true;
      await user.save();
    }

    const token = signToken(user);
    res.json({
      token,
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        companyId: user.companyId || null,
        emailVerified: user.emailVerified,
        shortlist: user.shortlist || []
      }
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
