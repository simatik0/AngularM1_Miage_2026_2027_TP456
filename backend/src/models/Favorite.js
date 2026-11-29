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
    visibility: {
      type: String,
      enum: ["public", "private"],
      default: "private",
      index: true,
    },
  },
  { timestamps: true },
);

// Unicité : un utilisateur ne peut mettre en favori une musique qu'une seule fois.
schema.index({ userId: 1, trackId: 1 }, { unique: true });
schema.index({ userId: 1, createdAt: -1 });

schema.methods.toPublic = function () {
  return {
    id: this.id,
    userId: String(this.userId),
    trackId: String(this.trackId),
    visibility: this.visibility || "private",
    createdAt: this.createdAt,
  };
};

export const Favorite = mongoose.model("Favorite", schema);
