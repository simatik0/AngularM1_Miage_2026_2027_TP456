import mongoose from "mongoose";

const effectsSchema = new mongoose.Schema(
  {
    bass: { type: Number, default: 0, min: -12, max: 12 },
    treble: { type: Number, default: 0, min: -12, max: 12 },
    echo: {
      enabled: { type: Boolean, default: false },
      delay: { type: Number, default: 0.3, min: 0.01, max: 2 },
      feedback: { type: Number, default: 0.3, min: 0, max: 0.9 },
    },
    reverb: {
      enabled: { type: Boolean, default: false },
      mix: { type: Number, default: 0.3, min: 0, max: 1 },
    },
    fadeIn: { type: Number, default: 0, min: 0, max: 30000 },
    fadeOut: { type: Number, default: 0, min: 0, max: 30000 },
  },
  { _id: false },
);

const projectTrackSchema = new mongoose.Schema(
  {
    trackId: { type: String, required: true },
    source: { type: String, enum: ["library", "upload"], required: true },
    libraryTrackId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Track",
      default: null,
    },
    audioFileId: { type: mongoose.Schema.Types.ObjectId, required: true },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    offsetMs: { type: Number, default: 0, min: 0 },
    startTrimMs: { type: Number, default: 0, min: 0 },
    endTrimMs: { type: Number, default: null },
    volume: { type: Number, default: 1, min: 0, max: 2 },
    muted: { type: Boolean, default: false },
    effects: { type: effectsSchema, default: () => ({}) },
  },
  { _id: false },
);

const schema = new mongoose.Schema(
  {
    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
      minlength: 1,
      maxlength: 80,
    },
    bpm: { type: Number, default: null, min: 20, max: 300 },
    tracks: {
      type: [projectTrackSchema],
      default: [],
      validate: {
        validator: (v) => v.length <= 4,
        message: "Un projet ne peut pas contenir plus de 4 pistes",
      },
    },
  },
  { timestamps: true },
);

schema.index({ ownerId: 1, updatedAt: -1 });

schema.methods.toPublic = function () {
  return {
    id: this.id,
    name: this.name,
    bpm: this.bpm ?? null,
    trackCount: this.tracks.length,
    createdAt: this.createdAt,
    updatedAt: this.updatedAt,
  };
};

schema.methods.toFull = function () {
  return {
    id: this.id,
    name: this.name,
    bpm: this.bpm ?? null,
    tracks: this.tracks.map((t) => ({
      trackId: t.trackId,
      source: t.source,
      libraryTrackId: t.libraryTrackId ? String(t.libraryTrackId) : null,
      audioFileId: String(t.audioFileId),
      name: t.name,
      offsetMs: t.offsetMs,
      startTrimMs: t.startTrimMs,
      endTrimMs: t.endTrimMs ?? null,
      volume: t.volume,
      muted: t.muted,
      effects: {
        bass: t.effects?.bass ?? 0,
        treble: t.effects?.treble ?? 0,
        echo: {
          enabled: t.effects?.echo?.enabled ?? false,
          delay: t.effects?.echo?.delay ?? 0.3,
          feedback: t.effects?.echo?.feedback ?? 0.3,
        },
        reverb: {
          enabled: t.effects?.reverb?.enabled ?? false,
          mix: t.effects?.reverb?.mix ?? 0.3,
        },
        fadeIn: t.effects?.fadeIn ?? 0,
        fadeOut: t.effects?.fadeOut ?? 0,
      },
    })),
    createdAt: this.createdAt,
    updatedAt: this.updatedAt,
  };
};

export const StudioProject = mongoose.model("StudioProject", schema);
