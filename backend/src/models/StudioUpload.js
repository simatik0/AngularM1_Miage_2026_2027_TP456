import mongoose from "mongoose";

/*
 * Fichier MP3 importé depuis l'ordinateur pour le studio.
 * Les octets sont dans GridFS (comme les pistes de la bibliothèque) ; ce
 * document conserve uniquement le propriétaire et les métadonnées. Le fichier
 * n'apparaît pas dans la bibliothèque et n'est jamais modifié par le montage.
 */
const schema = new mongoose.Schema(
  {
    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    originalName: { type: String, required: true },
    audioFileId: { type: mongoose.Schema.Types.ObjectId, required: true, select: false },
    mimeType: { type: String, required: true },
    size: { type: Number, required: true, min: 0 },
  },
  { timestamps: true },
);

schema.methods.toPublic = function () {
  return {
    id: this.id,
    name: this.name,
    originalName: this.originalName,
    mimeType: this.mimeType,
    size: this.size,
    createdAt: this.createdAt,
  };
};

export const StudioUpload = mongoose.model("StudioUpload", schema);
