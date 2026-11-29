import mongoose from "mongoose";

const schema = new mongoose.Schema(
  {
    blockerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    blockedId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
  },
  { timestamps: true },
);

schema.index({ blockerId: 1, blockedId: 1 }, { unique: true });

export const Block = mongoose.model("Block", schema);
