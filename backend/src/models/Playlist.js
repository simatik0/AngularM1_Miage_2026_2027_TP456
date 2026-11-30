import mongoose from "mongoose";

const schema = new mongoose.Schema(
  {
    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    name: { type: String, required: true, trim: true, minlength: 1, maxlength: 60 },
    description: { type: String, trim: true, maxlength: 300, default: "" },
    hasCover: { type: Boolean, default: false },
    coverImage: { type: Buffer, select: false },
    coverMimeType: { type: String, select: false },
    trackIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "Track" }],
    visibility: {
      type: String,
      enum: ["private", "public"],
      default: "private",
    },
    collaboration: {
      type: String,
      enum: ["none", "invite", "open"],
      default: "none",
    },
    collaborators: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
    invitations: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
  },
  { timestamps: true },
);

schema.index({ ownerId: 1, createdAt: -1 });

schema.methods.toPublic = function () {
  return {
    id: this.id,
    name: this.name,
    trackIds: this.trackIds.map(String),
    createdAt: this.createdAt,
    visibility: this.visibility || "private",
    ownerId: String(this.ownerId),
    collaboration: this.collaboration || "none",
    type: (this.collaboration || "none") === "none" ? "personal" : "collaborative",
    description: this.description || "",
    hasCover: Boolean(this.hasCover),
    memberCount: (this.collaboration || "none") === "none" ? 1 : 1 + (this.collaborators?.length || 0),
  };
};

export const Playlist = mongoose.model("Playlist", schema);
