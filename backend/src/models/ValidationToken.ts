import mongoose, { Schema, Document } from 'mongoose';

export interface IValidationToken extends Document {
  _id: mongoose.Types.ObjectId;
  jti: string;
  tokenHash: string;
  userId: mongoose.Types.ObjectId;
  category: string;
  subcategory?: string;
  titleHash?: string;
  locationHash?: string;
  descriptionHash: string;
  evidenceHash: string;
  validationStatus: 'PASS';
  detectedIssue?: string;
  confidence?: number;
  aiSnapshot: Record<string, any>;
  usedAt: Date | null;
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const validationTokenSchema = new Schema<IValidationToken>(
  {
    jti: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    tokenHash: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    category: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
    },
    subcategory: {
      type: String,
      trim: true,
    },
    titleHash: {
      type: String,
    },
    locationHash: {
      type: String,
    },
    descriptionHash: {
      type: String,
      required: true,
    },
    evidenceHash: {
      type: String,
      required: true,
    },
    validationStatus: {
      type: String,
      enum: ['PASS'],
      required: true,
      default: 'PASS',
    },
    detectedIssue: String,
    confidence: Number,
    aiSnapshot: {
      type: Schema.Types.Mixed,
      required: true,
    },
    usedAt: {
      type: Date,
      default: null,
      index: true,
    },
    expiresAt: {
      type: Date,
      required: true,
    },
  },
  {
    timestamps: true,
  }
);

// Automatically expire stale unused validation tokens cleanly in MongoDB
validationTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const ValidationToken = mongoose.model<IValidationToken>('ValidationToken', validationTokenSchema);
