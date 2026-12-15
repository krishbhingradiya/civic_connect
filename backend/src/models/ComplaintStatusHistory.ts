import mongoose, { Schema, Document } from 'mongoose';
import { ComplaintStatus } from '../types';

export interface IComplaintStatusHistory extends Document {
  complaintId: mongoose.Types.ObjectId;
  fromStatus: ComplaintStatus | null;
  toStatus: ComplaintStatus;
  changedBy: mongoose.Types.ObjectId;
  note?: string;
  evidencePhoto?: string;
  evidenceMedia?: string[];
  milestone?: string;
  progressPercent?: number;
  createdAt: Date;
}

const complaintStatusHistorySchema = new Schema<IComplaintStatusHistory>(
  {
    complaintId: {
      type: Schema.Types.ObjectId,
      ref: 'Complaint',
      required: true,
      index: true,
    },
    fromStatus: {
      type: String,
      default: null,
    },
    toStatus: {
      type: String,
      required: true,
    },
    changedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    note: String,
    evidencePhoto: String,
    evidenceMedia: [String],
    milestone: String,
    progressPercent: {
      type: Number,
      min: 0,
      max: 100,
    },
  },
  {
    timestamps: true,
  }
);

complaintStatusHistorySchema.index({ complaintId: 1, createdAt: 1 });

export const ComplaintStatusHistory = mongoose.model<IComplaintStatusHistory>(
  'ComplaintStatusHistory',
  complaintStatusHistorySchema
);
