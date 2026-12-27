import { Schema, model, type Document, type Types } from "mongoose";

export type SubmissionStatus = "inbox" | "spam";

export interface SubmissionField {
  name: string;
  value: string | string[];
}

export interface SubmissionAi {
  category: string;
  urgency: string;
  summary: string;
  spamScore: number;
}

export interface SubmissionFields {
  ownerId: Types.ObjectId;
  formId: Types.ObjectId;
  data: SubmissionField[];
  status: SubmissionStatus;
  spamReason: string | null;
  read: boolean;
  notifyStatus: string;
  ai: SubmissionAi | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface SubmissionDocument
  extends Document<Types.ObjectId>,
    SubmissionFields {}

export interface PublicSubmission {
  id: string;
  formId: string;
  data: SubmissionField[];
  status: SubmissionStatus;
  spamReason: string | null;
  read: boolean;
  notifyStatus: string;
  ai: SubmissionAi | null;
  createdAt: string;
}

const submissionFieldSchema = new Schema<SubmissionField>(
  {
    name: { type: String, required: true },
    value: { type: Schema.Types.Mixed, required: true },
  },
  { _id: false }
);

const submissionAiSchema = new Schema<SubmissionAi>(
  {
    category: { type: String, required: true },
    urgency: { type: String, required: true },
    summary: { type: String, required: true },
    spamScore: { type: Number, required: true },
  },
  { _id: false }
);

const submissionSchema = new Schema<SubmissionFields>(
  {
    ownerId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    formId: {
      type: Schema.Types.ObjectId,
      ref: "Form",
      required: true,
      index: true,
    },
    data: {
      type: [submissionFieldSchema],
      required: true,
    },
    status: {
      type: String,
      enum: ["inbox", "spam"],
      required: true,
      default: "inbox",
    },
    spamReason: {
      type: String,
      default: null,
    },
    read: {
      type: Boolean,
      required: true,
      default: false,
    },
    notifyStatus: {
      type: String,
      required: true,
      default: "none",
    },
    ai: {
      type: submissionAiSchema,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

submissionSchema.index({ formId: 1, status: 1, createdAt: -1 });
submissionSchema.index({ ownerId: 1, formId: 1, status: 1 });

export const Submission = model<SubmissionFields>(
  "Submission",
  submissionSchema
);

export function toPublicSubmission(
  submission: Pick<
    SubmissionDocument,
    | "_id"
    | "formId"
    | "data"
    | "status"
    | "spamReason"
    | "read"
    | "notifyStatus"
    | "ai"
    | "createdAt"
  >
): PublicSubmission {
  return {
    id: submission._id.toString(),
    formId: submission.formId.toString(),
    data: submission.data.map((field) => ({
      name: field.name,
      value: Array.isArray(field.value) ? [...field.value] : field.value,
    })),
    status: submission.status,
    spamReason: submission.spamReason,
    read: submission.read,
    notifyStatus: submission.notifyStatus,
    ai: submission.ai
      ? {
          category: submission.ai.category,
          urgency: submission.ai.urgency,
          summary: submission.ai.summary,
          spamScore: submission.ai.spamScore,
        }
      : null,
    createdAt: submission.createdAt.toISOString(),
  };
}
