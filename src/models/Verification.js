import mongoose from 'mongoose';

const moduleResultSchema = new mongoose.Schema(
  {
    status: {
      type: String,
      enum: ['pending', 'in_progress', 'pass', 'partial', 'fail', 'needs_info', 'admin_assisted', 'unavailable'],
      default: 'pending'
    },
    score: { type: Number, min: 0, max: 100, default: 0 },
    maxScore: { type: Number, required: true },
    summary: { type: String, default: '' },
    source: { type: String, default: '' },
    details: { type: mongoose.Schema.Types.Mixed, default: {} },
    checkedAt: { type: Date, default: null }
  },
  { _id: false }
);

const verificationSchema = new mongoose.Schema(
  {
    companyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, unique: true, index: true },
    overallStatus: {
      type: String,
      enum: ['not_started', 'in_progress', 'pending_review', 'needs_info', 'verified', 'rejected'],
      default: 'not_started',
      index: true
    },
    score: { type: Number, min: 0, max: 100, default: 0 },
    scoreBand: {
      type: String,
      enum: ['strong', 'manual_review', 'insufficient'],
      default: 'insufficient'
    },
    riskLevel: {
      type: String,
      enum: ['low', 'medium', 'high', 'unknown'],
      default: 'unknown'
    },
    modules: {
      phone: { type: moduleResultSchema, default: () => ({ maxScore: 20 }) },
      location: { type: moduleResultSchema, default: () => ({ maxScore: 25 }) },
      website: { type: moduleResultSchema, default: () => ({ maxScore: 15 }) },
      registration: { type: moduleResultSchema, default: () => ({ maxScore: 25 }) },
      onlinePresence: { type: moduleResultSchema, default: () => ({ maxScore: 15 }) }
    },
    // Phone OTP state (never exposed raw to public endpoints)
    phoneVerification: {
      phone: { type: String, default: '' },
      otpHash: { type: String, default: '' },
      expiresAt: { type: Date, default: null },
      attempts: { type: Number, default: 0 },
      lastSentAt: { type: Date, default: null },
      verified: { type: Boolean, default: false },
      verifiedAt: { type: Date, default: null },
      channel: { type: String, default: '' }
    },
    // Confirmed office location
    confirmedLocation: {
      address: { type: String, default: '' },
      city: { type: String, default: '' },
      placeId: { type: String, default: '' },
      lat: { type: Number, default: null },
      lng: { type: Number, default: null },
      confirmedAt: { type: Date, default: null }
    },
    // Advisory AI / Automated Analysis (never approves or rejects autonomously)
    aiAnalysis: {
      provider: { type: String, default: '' },
      summary: { type: String, default: '' },
      riskAssessment: { type: String, enum: ['low', 'medium', 'high', 'unknown'], default: 'unknown' },
      recommendation: { type: String, default: '' },
      discrepancies: [{ type: String }],
      missingDetails: [{ type: String }],
      analyzedAt: { type: Date, default: null }
    },
    discrepancies: [{ type: String }],
    adminDecision: {
      decision: { type: String, enum: ['', 'approved', 'auto_approved', 'rejected', 'needs_info'], default: '' },
      reason: { type: String, default: '' },
      decidedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
      decidedAt: { type: Date, default: null }
    },
    lastCheckedAt: { type: Date, default: null },
    submittedAt: { type: Date, default: null }
  },
  { timestamps: true }
);

export default mongoose.model('Verification', verificationSchema);
