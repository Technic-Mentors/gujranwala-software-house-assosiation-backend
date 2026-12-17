import mongoose from 'mongoose';

const errorLogSchema = new mongoose.Schema(
  {
    message: { type: String, required: true },
    stack: { type: String, default: '' },
    statusCode: { type: Number, default: 500 },
    method: { type: String, default: '' },
    path: { type: String, default: '' },
    ip: { type: String, default: '' },
    userAgent: { type: String, default: '' },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    userRole: { type: String, default: '' },
    // Sanitized request context (passwords/tokens/files are redacted).
    requestBody: { type: String, default: '' },
    query: { type: String, default: '' },
    source: { type: String, enum: ['middleware', 'response', 'process'], default: 'middleware' }
  },
  { timestamps: true }
);

errorLogSchema.index({ createdAt: -1 });

export default mongoose.model('ErrorLog', errorLogSchema);
