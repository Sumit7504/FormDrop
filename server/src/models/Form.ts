import { Schema, model, type Document, type Types } from "mongoose";

export interface FormFields {
  ownerId: Types.ObjectId;
  formSlot?: number;
  name: string;
  publicId: string;
  websiteUrl: string | null;
  notifyEmail: string;
  notifyVerifiedAt: Date | null;
  redirectUrl: string | null;
  turnstileSecret: string | null;
  aiEnabled: boolean;
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface FormDocument extends Document<Types.ObjectId>, FormFields {}

export interface PublicForm {
  id: string;
  name: string;
  publicId: string;
  websiteUrl: string | null;
  notifyEmail: string;
  notifyVerifiedAt: string | null;
  redirectUrl: string | null;
  hasTurnstileSecret: boolean;
  aiEnabled: boolean;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

const formSchema = new Schema<FormFields>(
  {
    ownerId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    formSlot: {
      type: Number,
      min: 0,
      max: 19,
      select: false,
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    publicId: {
      type: String,
      required: true,
      unique: true,
      immutable: true,
    },
    websiteUrl: {
      type: String,
      default: null,
    },
    notifyEmail: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
    },
    notifyVerifiedAt: {
      type: Date,
      default: null,
    },
    redirectUrl: {
      type: String,
      default: null,
    },
    turnstileSecret: {
      type: String,
      default: null,
      select: false,
    },
    aiEnabled: {
      type: Boolean,
      default: false,
    },
    active: {
      type: Boolean,
      default: true,
    },
  },
  {
    timestamps: true,
  }
);

formSchema.index(
  { ownerId: 1, formSlot: 1 },
  {
    unique: true,
    partialFilterExpression: { formSlot: { $type: "number" } },
  }
);

export const Form = model<FormFields>("Form", formSchema);

export function toPublicForm(
  form: Pick<
    FormDocument,
    | "_id"
    | "name"
    | "publicId"
    | "websiteUrl"
    | "notifyEmail"
    | "notifyVerifiedAt"
    | "redirectUrl"
    | "turnstileSecret"
    | "aiEnabled"
    | "active"
    | "createdAt"
    | "updatedAt"
  >
): PublicForm {
  return {
    id: form._id.toString(),
    name: form.name,
    publicId: form.publicId,
    websiteUrl: form.websiteUrl,
    notifyEmail: form.notifyEmail,
    notifyVerifiedAt: form.notifyVerifiedAt
      ? form.notifyVerifiedAt.toISOString()
      : null,
    redirectUrl: form.redirectUrl,
    hasTurnstileSecret: Boolean(form.turnstileSecret),
    aiEnabled: form.aiEnabled,
    active: form.active,
    createdAt: form.createdAt.toISOString(),
    updatedAt: form.updatedAt.toISOString(),
  };
}
