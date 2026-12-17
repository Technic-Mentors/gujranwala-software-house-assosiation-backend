import mongoose from 'mongoose';

const jobApplicationSchema = new mongoose.Schema(
  {
    jobId: { type: mongoose.Schema.Types.ObjectId, ref: 'Job', required: true, index: true },
    companyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    applicantUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    // Snapshot of the seeker details at apply time.
    applicantName: { type: String, required: true, trim: true },
    applicantEmail: { type: String, required: true, lowercase: true, trim: true },
    applicantPhone: { type: String, default: '' },
    cvPath: { type: String, default: '' },
    cvOriginalName: { type: String, default: '' },
    note: { type: String, trim: true, maxlength: 300, default: '' },
    status: {
      type: String,
      enum: ['applied', 'in_review', 'shortlisted', 'not_selected', 'hired'],
      default: 'applied'
    },
    privateNote: { type: String, default: '' },
    // Daily applicant digest tracking.
    digestSentAt: { type: Date, default: null }
  },
  { timestamps: true }
);

// One application per person per job.
jobApplicationSchema.index({ jobId: 1, applicantUserId: 1 }, { unique: true });

export default mongoose.model('JobApplication', jobApplicationSchema);
