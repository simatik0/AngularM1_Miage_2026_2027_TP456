import mongoose from "mongoose";

const schema = new mongoose.Schema(
  {
    recipientId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    actorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    type: {
      type: String,
      enum: ["friend_request", "new_follower", "track_published", "track_favorited"],
      required: true,
      index: true,
    },
    resourceId: { type: String, default: "" },
    message: { type: String, required: true, maxlength: 180 },
    read: { type: Boolean, default: false, index: true },
  },
  { timestamps: true },
);

schema.index({ recipientId: 1, read: 1, createdAt: -1 });

export const Notification = mongoose.model("Notification", schema);
