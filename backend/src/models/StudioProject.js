import mongoose from "mongoose";

/*
 * Un projet du studio ne contient que des réglages : les fichiers audio
 * d'origine (piste de la bibliothèque ou import MP3) ne sont jamais modifiés.
 * Toutes les durées (position, découpe, fondus) sont exprimées en millisecondes.
 */
export const MAX_STUDIO_TRACKS = 4;
const MAX_TIMELINE_MS = 60 * 60 * 1000;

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
    // Identifiant de la piste dans le projet, généré par le navigateur.
    clipId: { type: String, required: true, trim: true, minlength: 1, maxlength: 64 },
    source: { type: String, enum: ["library", "upload"], required: true },
    libraryTrackId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Track",
      default: null,
      required: function () {
        return this.source === "library";
      },
    },
    uploadId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "StudioUpload",
      default: null,
      required: function () {
        return this.source === "upload";
      },
    },
    name: { type: String, required: true, trim: true, minlength: 1, maxlength: 80 },
    offsetMs: { type: Number, default: 0, min: 0, max: MAX_TIMELINE_MS },
    startTrimMs: { type: Number, default: 0, min: 0, max: MAX_TIMELINE_MS },
    endTrimMs: { type: Number, default: null, min: 0, max: MAX_TIMELINE_MS },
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
    // Privé par défaut ; « public » le rend visible dans la page Découvrir.
    visibility: { type: String, enum: ["private", "public"], default: "private" },
    publishedAt: { type: Date, default: null },
    tracks: {
      type: [projectTrackSchema],
      default: [],
      validate: {
        validator: (v) => v.length <= MAX_STUDIO_TRACKS,
        message: `Un projet ne peut pas contenir plus de ${MAX_STUDIO_TRACKS} pistes`,
      },
    },
  },
  { timestamps: true },
);

schema.index({ ownerId: 1, updatedAt: -1 });
schema.index({ visibility: 1, publishedAt: -1 });

schema.methods.toPublic = function () {
  return {
    id: this.id,
    name: this.name,
    bpm: this.bpm ?? null,
    visibility: this.visibility || "private",
    publishedAt: this.publishedAt ?? null,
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
    visibility: this.visibility || "private",
    publishedAt: this.publishedAt ?? null,
    tracks: this.tracks.map((t) => ({
      clipId: t.clipId,
      source: t.source,
      libraryTrackId: t.libraryTrackId ? String(t.libraryTrackId) : null,
      uploadId: t.uploadId ? String(t.uploadId) : null,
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
