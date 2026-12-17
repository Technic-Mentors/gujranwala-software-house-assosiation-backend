import mongoose from 'mongoose';

export const JOB_CATEGORIES = [
  'Software Development',
  'Mobile & Game',
  'Data & AI',
  'Design & UX',
  'QA & Testing',
  'DevOps & Cloud',
  'Product & Project',
  'Marketing & Sales',
  'Support & Operations',
  'Other'
];

export const JOB_TYPES = ['full_time', 'part_time', 'contract', 'internship'];
export const WORK_MODES = ['on_site', 'hybrid', 'remote'];
export const EXPERIENCE_LEVELS = ['entry', 'mid', 'senior', 'lead'];

const jobSchema = new mongoose.Schema(
  {
    companyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    postedByUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    title: { type: String, required: true, trim: true, maxlength: 140 },
    category: { type: String, enum: JOB_CATEGORIES, default: 'Software Development' },
    jobType: { type: String, enum: JOB_TYPES, default: 'full_time' },
    workMode: { type: String, enum: WORK_MODES, default: 'on_site' },
    experienceLevel: { type: String, enum: EXPERIENCE_LEVELS, default: 'mid' },
    location: { type: String, trim: true, default: 'Gujranwala' },
    salaryMin: { type: Number, min: 0, default: null },
    salaryMax: { type: Number, min: 0, default: null },
    description: { type: String, required: true, trim: true },
    skills: [{ type: String, trim: true }],
    deadline: { type: Date, required: true },
    // Draft → Pending review → Live → Closed / Expired (Paused while membership lapses)
    status: {
      type: String,
      enum: ['draft', 'pending_review', 'changes_requested', 'live', 'rejected', 'closed', 'expired', 'paused'],
      default: 'pending_review',
      index: true
    },
    reviewReason: { type: String, default: '' },
    approvedAt: { type: Date, default: null },
    expiresAt: { type: Date, default: null },
    closedAt: { type: Date, default: null },
    applicantsCount: { type: Number, default: 0 },
    viewsCount: { type: Number, default: 0 }
  },
  { timestamps: true }
);

jobSchema.index({ status: 1, createdAt: -1 });
jobSchema.index({ title: 'text', description: 'text', skills: 'text' });

export default mongoose.model('Job', jobSchema);
