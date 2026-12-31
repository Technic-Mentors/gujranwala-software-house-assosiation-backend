import mongoose from 'mongoose';

const teamMemberSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    slug: { type: String, trim: true, lowercase: true, default: '', index: true },
    role: { type: String, trim: true, maxlength: 120, default: '' },
    company: { type: String, trim: true, maxlength: 120, default: '' },
    description: { type: String, trim: true, maxlength: 300, default: '' },
    socialLinks: {
      linkedin: { type: String, trim: true, default: '' },
      facebook: { type: String, trim: true, default: '' },
      twitter: { type: String, trim: true, default: '' },
      github: { type: String, trim: true, default: '' },
      instagram: { type: String, trim: true, default: '' },
      website: { type: String, trim: true, default: '' }
    },
    // Inline data URL (compressed in the browser) so photos survive deployments.
    photoUrl: { type: String, default: '' },
    order: { type: Number, default: 0 }
  },
  { timestamps: true }
);

export default mongoose.model('TeamMember', teamMemberSchema);
