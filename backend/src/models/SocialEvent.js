import mongoose from "mongoose";

const schema = new mongoose.Schema(
  {
    actorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    type: {
      type: String,
      enum: ["track_added", "track_favorited", "playlist_created", "playlist_track_added"],
      required: true,
      index: true,
    },
    resourceId: { type: String, required: true },
    title: { type: String, required: true, maxlength: 120 },
    visibility: {
      type: String,
      enum: ["public", "friends"],
      default: "public",
    },
    hiddenBy: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
  },
  { timestamps: true },
);

schema.index({ actorId: 1, createdAt: -1 });

export const SocialEvent = mongoose.model("SocialEvent", schema);
