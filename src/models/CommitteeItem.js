import mongoose from 'mongoose';

const attachmentSchema = new mongoose.Schema(
  {
    originalName: { type: String, required: true, trim: true, maxlength: 200 },
    mimeType: { type: String, required: true, trim: true },
    size: { type: Number, default: 0 },
    // Stored persistently in MongoDB (select: false keeps list queries lightweight)
    fileData: { type: Buffer, required: true, select: false }
  },
  { _id: true, timestamps: false }
);

const committeeItemSchema = new mongoose.Schema(
  {
    type: { type: String, enum: ['announcement', 'event'], required: true, default: 'announcement', index: true },
    committee: { type: String, trim: true, default: 'Website Committee', maxlength: 120 },
    title: { type: String, required: true, trim: true, maxlength: 160 },
    slug: { type: String, trim: true, lowercase: true, default: '', index: true },
    summary: { type: String, trim: true, default: '', maxlength: 300 },
    body: { type: String, trim: true, default: '', maxlength: 4000 },
    // Inline compressed data URL or external https URL
    imageUrl: { type: String, default: '' },
    // Persistent PDF & image attachments
    attachments: [attachmentSchema],
    // Event-specific fields
    eventDate: { type: Date, default: null },
    eventTime: { type: String, trim: true, default: '', maxlength: 80 },
    location: { type: String, trim: true, default: '', maxlength: 200 },
    maxAttendees: { type: Number, min: 0, default: 0 }, // 0 = unlimited
    registrationOpen: { type: Boolean, default: true },
    // Built-in check-in token + optional external attendance URL
    attendanceCode: { type: String, trim: true, default: '', index: true },
    attendanceLink: { type: String, trim: true, default: '', maxlength: 500 },
    // Optional keynote / guest speaker profile for events
    speaker: {
      label: { type: String, trim: true, default: 'Keynote Speaker', maxlength: 60 },
      name: { type: String, trim: true, default: '', maxlength: 120 },
      title: { type: String, trim: true, default: '', maxlength: 200 },
      bio: { type: String, trim: true, default: '', maxlength: 300 },
      photoUrl: { type: String, default: '' }
    },
    status: { type: String, enum: ['published', 'draft'], default: 'published', index: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }
  },
  { timestamps: true }
);

export default mongoose.model('CommitteeItem', committeeItemSchema);
