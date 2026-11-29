import mongoose from "mongoose";

/*
 * Favori sur une création publique du studio. Modèle séparé de Favorite pour
 * ne pas modifier l'index unique existant (userId, trackId) des favoris de pistes.
 */
const schema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    projectId: { type: mongoose.Schema.Types.ObjectId, ref: "StudioProject", required: true, index: true },
  },
  { timestamps: true },
);

// Unicité : une création ne peut être mise en favori qu'une seule fois par utilisateur.
schema.index({ userId: 1, projectId: 1 }, { unique: true });

schema.methods.toPublic = function () {
  return {
    id: this.id,
    userId: String(this.userId),
    projectId: String(this.projectId),
    createdAt: this.createdAt,
  };
};

export const StudioFavorite = mongoose.model("StudioFavorite", schema);
