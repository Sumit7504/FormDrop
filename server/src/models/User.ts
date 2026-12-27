import { Schema, model, type Document, type Types } from "mongoose";

export interface UserFields {
  email: string;
  passwordHash: string;
  emailVerifiedAt: Date | null;
  tokenVersion: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface UserDocument extends Document<Types.ObjectId>, UserFields {}

export interface PublicUser {
  id: string;
  email: string;
  emailVerifiedAt: string | null;
}

const userSchema = new Schema<UserFields>(
  {
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    passwordHash: {
      type: String,
      required: true,
      select: false,
    },
    emailVerifiedAt: {
      type: Date,
      default: null,
    },
    tokenVersion: {
      type: Number,
      required: true,
      default: 0,
    },
  },
  {
    timestamps: true,
  }
);

export const User = model<UserFields>("User", userSchema);

export function toPublicUser(user: Pick<UserDocument, "_id" | "email" | "emailVerifiedAt">): PublicUser {
  return {
    id: user._id.toString(),
    email: user.email,
    emailVerifiedAt: user.emailVerifiedAt ? user.emailVerifiedAt.toISOString() : null,
  };
}
