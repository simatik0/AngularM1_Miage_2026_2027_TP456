import mongoose from "mongoose";

const schema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    trackId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Track",
      required: true,
      index: true,
    },
  },
  { timestamps: true },
);

schema.index({ userId: 1, trackId: 1 }, { unique: true });

schema.methods.toPublic = function () {
  return {
    id: this.id,
    userId: String(this.userId),
    trackId: String(this.trackId),
    createdAt: this.createdAt,
  };
};

export const LibraryEntry = mongoose.model("LibraryEntry", schema);
