import mongoose from 'mongoose';

const verificationEvidenceSchema = new mongoose.Schema(
  {
    verificationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Verification', required: true, index: true },
    companyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    evidenceType: {
      type: String,
      enum: ['phone', 'location', 'website', 'registration', 'online_presence', 'ai_analysis', 'document'],
      required: true,
      index: true
    },
    source: { type: String, required: true, trim: true },
    result: {
      type: String,
      enum: ['pass', 'partial', 'fail', 'admin_assisted', 'unavailable'],
      required: true
    },
    summary: { type: String, default: '' },
    data: { type: mongoose.Schema.Types.Mixed, default: {} },
    verifiedAt: { type: Date, default: Date.now }
  },
  { timestamps: true }
);

export default mongoose.model('VerificationEvidence', verificationEvidenceSchema);
