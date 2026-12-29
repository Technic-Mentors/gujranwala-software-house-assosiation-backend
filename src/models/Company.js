import mongoose from 'mongoose';

const serviceItemSchema = new mongoose.Schema(
  {
    categoryId: { type: mongoose.Schema.Types.ObjectId, ref: 'Category' },
    name: { type: String, required: true, trim: true },
    slug: { type: String, trim: true },
    isPrimary: { type: Boolean, default: false },
    focusShare: { type: Number, min: 0, max: 100, default: 0 },
    description: { type: String, trim: true, default: '' }
  },
  { _id: false }
);

const locationItemSchema = new mongoose.Schema(
  {
    area: { type: String, trim: true, default: '' },
    address: { type: String, trim: true, default: '' },
    city: { type: String, trim: true, default: 'Gujranwala' },
    isPrimary: { type: Boolean, default: false }
  },
  { _id: false }
);

const companySchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
    ceoName: { type: String, trim: true, maxlength: 120, default: '' },
    logoUrl: { type: String, default: '' },
    tagline: { type: String, trim: true, maxlength: 120, default: '' },
    description: { type: String, trim: true, default: '' },
    foundingYear: { type: Number, min: 1980, max: 2030 },
    teamSizeBand: {
      type: String,
      enum: ['1-10', '11-50', '51-200', '201-500', '500+'],
      default: '1-10'
    },
    locations: [locationItemSchema],
    website: { type: String, trim: true, default: '' },
    email: { type: String, trim: true, lowercase: true, default: '' },
    phone: { type: String, trim: true, default: '' },
    whatsapp: { type: String, trim: true, default: '' },
    languages: [{ type: String, trim: true }],
    socialLinks: {
      linkedin: { type: String, default: '' },
      github: { type: String, default: '' },
      twitter: { type: String, default: '' },
      facebook: { type: String, default: '' },
      instagram: { type: String, default: '' }
    },
    services: [serviceItemSchema],
    industries: [{ type: String, trim: true }],
    clientTypes: [
      {
        type: String,
        enum: ['startup', 'SME', 'enterprise', 'government']
      }
    ],
    technologies: [{ type: String, trim: true }],

    // Moderation & Verification (PL-ACC-03, PL-VER-01 to 05)
    listingStatus: {
      type: String,
      enum: ['draft', 'pending_review', 'approved', 'rejected', 'more_info_requested', 'suspended'],
      default: 'pending_review'
    },
    hasPendingEdits: { type: Boolean, default: false },
    pendingEdits: { type: mongoose.Schema.Types.Mixed, default: null },
    verificationLevel: {
      type: String,
      enum: ['unverified', 'email_verified', 'business_verified', 'association_member'],
      default: 'unverified'
    },
    // AI-Powered Business Verification fields
    verificationStatus: {
      type: String,
      enum: ['not_started', 'in_progress', 'pending_review', 'needs_info', 'verified', 'rejected'],
      default: 'not_started'
    },
    verificationScore: { type: Number, min: 0, max: 100, default: 0 },
    verificationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Verification', default: null },
    verifiedAt: { type: Date, default: null },
    verifiedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    membershipStatus: {
      type: String,
      enum: ['non_member', 'member', 'lapsed'],
      default: 'non_member'
    },
    membershipFeeStatus: {
      type: String,
      enum: ['na', 'paid', 'due', 'overdue'],
      default: 'na'
    },
    membershipValidUntil: { type: Date, default: null },
    domainVerified: { type: Boolean, default: false },
    eligibilityChecked: { type: Boolean, default: false },
    moderationNotes: { type: String, default: '' },
    rejectionReason: { type: String, default: '' },
    // Admin-only record of every moderation decision and its reason.
    moderationHistory: [
      {
        action: { type: String, default: '' },
        reason: { type: String, default: '' },
        actorEmail: { type: String, default: '' },
        createdAt: { type: Date, default: Date.now }
      }
    ],
    ownerUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },

    // Privacy & Consent (PL-PRV-01)
    consentGiven: { type: Boolean, default: false },
    consentAt: { type: Date, default: null },

    // Provider Profile Extensions
    minProjectSize: { type: String, default: '' },
    hourlyRate: { type: String, default: '' },
    utmTracking: { type: String, default: '' },
    diversityRecognition: { type: String, default: '' },
    portfolio: [{ type: mongoose.Schema.Types.Mixed }],
    awards: [{
      title: { type: String, default: '' },
      issuer: { type: String, default: '' },
      year: { type: String, default: '' }
    }],
    reviews: [{
      author: { type: String, default: '' },
      role: { type: String, default: '' },
      rating: { type: Number, default: 5 },
      comment: { type: String, default: '' },
      date: { type: String, default: '' }
    }],
    teamMembers: [{
      firstName: { type: String, default: '' },
      lastName: { type: String, default: '' },
      role: { type: String, default: '' },
      favoriteProject: { type: String, default: '' },
      photoUrl: { type: String, default: '' },
      bio: { type: String, default: '' },
      longBio: { type: String, default: '' },
      tags: [{ type: String, trim: true }],
      featured: { type: Boolean, default: false },
      socialLinks: {
        linkedin: { type: String, default: '' },
        facebook: { type: String, default: '' },
        twitter: { type: String, default: '' },
        github: { type: String, default: '' },
        instagram: { type: String, default: '' },
        website: { type: String, default: '' }
      }
    }],

    // Extension hooks (unused in neutral ordering)
    isFeatured: { type: Boolean, default: false },
    averageRating: { type: Number, default: null },
    reviewCount: { type: Number, default: 0 }
  },
  { timestamps: true }
);

companySchema.index({
  name: 'text',
  tagline: 'text',
  description: 'text',
  'services.name': 'text',
  technologies: 'text',
  industries: 'text'
});

export default mongoose.model('Company', companySchema);
