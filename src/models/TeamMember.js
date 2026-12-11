import mongoose from 'mongoose';

const teamMemberSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    role: { type: String, trim: true, maxlength: 120, default: '' },
    description: { type: String, trim: true, maxlength: 300, default: '' },
    // Inline data URL (compressed in the browser) so photos survive deployments.
    photoUrl: { type: String, default: '' },
    order: { type: Number, default: 0 }
  },
  { timestamps: true }
);

export default mongoose.model('TeamMember', teamMemberSchema);
