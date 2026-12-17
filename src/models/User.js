import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String },
    // False for passwordless (OTP-only) accounts until they enable a password.
    // Defaults to true so accounts created before this field count as having one.
    passwordSet: { type: Boolean, default: true },
    role: {
      type: String,
      enum: [
        'buyer',
        'job_seeker',
        'company_user',
        'moderator',
        'membership_officer',
        'content_editor',
        'auditor',
        'governance_committee',
        'super_admin'
      ],
      default: 'buyer'
    },
    companyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', default: null },
    // Tracks any companies a moderator/committee member is affiliated with (PL-ADM-04)
    affiliatedCompanyIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Company' }],
    emailVerified: { type: Boolean, default: false },
    emailVerificationToken: { type: String, default: null },
    emailOtp: { type: String, default: null },
    emailOtpExpiresAt: { type: Date, default: null },
    resetPasswordToken: { type: String, default: null },
    resetPasswordExpires: { type: Date, default: null },
    googleId: { type: String, default: null },
    mfaEnabled: { type: Boolean, default: false },
    mfaSecret: { type: String, default: null },
    shortlist: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Company' }],
    // Public profile fields for buyer / staff accounts (shown on /profile).
    tagline: { type: String, trim: true, maxlength: 120, default: '' },
    bio: { type: String, trim: true, maxlength: 600, default: '' },
    skills: [{ type: String, trim: true, maxlength: 40 }],
    notificationPrefs: {
      emailOnInquiry: { type: Boolean, default: true },
      emailOnModeration: { type: Boolean, default: true },
      weeklyDigest: { type: Boolean, default: false }
    },
    // Job seeker profile (filled in after signing up).
    phone: { type: String, trim: true, default: '' },
    city: { type: String, trim: true, default: '' },
    currentRole: { type: String, trim: true, default: '' },
    yearsExperience: { type: Number, min: 0, max: 60, default: null },
    cvPath: { type: String, default: '' },
    cvOriginalName: { type: String, default: '' },
    linkedinUrl: { type: String, trim: true, default: '' },
    savedJobs: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Job' }],
    jobSeekerSuspended: { type: Boolean, default: false },
    deletionRequestedAt: { type: Date, default: null }
  },
  { timestamps: true }
);

userSchema.methods.comparePassword = async function (candidatePassword) {
  if (!this.passwordHash) return false;
  return bcrypt.compare(candidatePassword, this.passwordHash);
};

userSchema.statics.hashPassword = async function (plainPassword) {
  const salt = await bcrypt.genSalt(10);
  return bcrypt.hash(plainPassword, salt);
};

export default mongoose.model('User', userSchema);
