import mongoose from "mongoose";

const schema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    trackId: { type: mongoose.Schema.Types.ObjectId, ref: "Track", required: true },
    playCount: { type: Number, min: 0, default: 0 },
    positionMs: { type: Number, min: 0, default: 0 },
    lastPlayedAt: { type: Date, default: Date.now },
  },
  { timestamps: true },
);

schema.index({ userId: 1, trackId: 1 }, { unique: true });
schema.index({ userId: 1, lastPlayedAt: -1 });

schema.methods.toPublic = function () {
  return {
    id: this.id,
    userId: String(this.userId),
    trackId: String(this.trackId),
    playCount: this.playCount,
    positionMs: this.positionMs,
    lastPlayedAt: this.lastPlayedAt,
  };
};

export const ListeningHistory = mongoose.model("ListeningHistory", schema);
