import mongoose from 'mongoose';

const eventAttendanceSchema = new mongoose.Schema(
  {
    eventId: { type: mongoose.Schema.Types.ObjectId, ref: 'CommitteeItem', required: true, index: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    companyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', default: null },
    attendeeName: { type: String, required: true, trim: true, maxlength: 120 },
    attendeeEmail: { type: String, required: true, trim: true, maxlength: 160 },
    attendeePhone: { type: String, trim: true, default: '', maxlength: 40 },
    personCount: { type: Number, min: 1, max: 20, default: 1 },
    personNames: [{ type: String, trim: true, maxlength: 120 }],
    note: { type: String, trim: true, default: '', maxlength: 500 },
    status: {
      type: String,
      enum: ['applied', 'attended', 'absent', 'cancelled'],
      default: 'applied',
      index: true
    },
    markedAt: { type: Date, default: null },
    markedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }
  },
  { timestamps: true }
);

eventAttendanceSchema.index({ eventId: 1, userId: 1 }, { unique: true });

export default mongoose.model('EventAttendance', eventAttendanceSchema);
