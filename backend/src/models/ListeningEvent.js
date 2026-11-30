import mongoose from "mongoose";

const schema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  trackId: { type: mongoose.Schema.Types.ObjectId, ref: "Track", required: true },
  playedAt: { type: Date, default: Date.now, required: true },
});

schema.index({ userId: 1, playedAt: -1, _id: -1 });
schema.index({ trackId: 1 });

export const ListeningEvent = mongoose.model("ListeningEvent", schema);
