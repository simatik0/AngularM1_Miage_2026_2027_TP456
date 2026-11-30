import multer from "multer";
import mongoose from "mongoose";
import fsPromises from "node:fs/promises";
import path from "node:path";
import { Track } from "./models/Track.js";
import { StudioProject, MAX_STUDIO_TRACKS } from "./models/StudioProject.js";
import { StudioUpload } from "./models/StudioUpload.js";
import { StudioFavorite } from "./models/StudioFavorite.js";
import { getAudioBucket, storeAudioFile } from "./audio-storage.js";
import { scanAudioFile } from "./clamav-service.js";

/*
 * Routes du studio multipiste.
 *
 * Flux d'un projet : route -> auth -> validation (parseProjectUpdate)
 *   -> contrôle d'accès aux sources audio -> Mongoose -> MongoDB.
 * Flux d'un import MP3 : multipart/form-data -> Multer (disque temporaire,
 *   MP3 uniquement, 25 Mo) -> GridFS -> métadonnées StudioUpload.
 *
 * Chaque requête est filtrée par l'identifiant du JWT (`req.auth.sub`) :
 * un utilisateur ne voit, ne modifie et n'écoute que ses propres projets et imports.
 */

const MAX_FILE_SIZE = 25 * 1024 * 1024;
const MP3_TYPES = new Set(["audio/mpeg", "audio/mp3"]);

function badRequest(message) {
  const error = new Error(message);
  error.status = 400;
  return error;
}

function optionalNumber(value, fallback, label) {
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw badRequest(`${label} doit être un nombre`);
  }
  return value;
}

function optionalBoolean(value, fallback, label) {
  if (value === undefined) return fallback;
  if (typeof value !== "boolean") throw badRequest(`${label} doit être un booléen`);
  return value;
}

function requiredObjectId(value, label) {
  if (typeof value !== "string" || !mongoose.isValidObjectId(value)) {
    throw badRequest(`${label} invalide`);
  }
  return value;
}

/**
 * Valide une piste reçue du navigateur et ne conserve que les champs connus.
 * Les bornes numériques sont ensuite vérifiées par le schéma Mongoose.
 */
export function parseProjectTrack(raw, index) {
  const label = `Piste ${index + 1}`;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw badRequest(`${label} invalide`);

  const clipId = typeof raw.clipId === "string" ? raw.clipId.trim() : "";
  if (!clipId || clipId.length > 64) throw badRequest(`${label} : identifiant invalide`);
  if (!["library", "upload"].includes(raw.source)) throw badRequest(`${label} : source invalide`);
  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  if (!name || name.length > 80) throw badRequest(`${label} : nom de 1 à 80 caractères requis`);

  const startTrimMs = optionalNumber(raw.startTrimMs, 0, `${label} : début de découpe`);
  const endTrimMs = raw.endTrimMs === null || raw.endTrimMs === undefined
    ? null
    : optionalNumber(raw.endTrimMs, null, `${label} : fin de découpe`);
  if (endTrimMs !== null && endTrimMs <= startTrimMs) {
    throw badRequest(`${label} : la fin de découpe doit suivre le début`);
  }

  const effects = raw.effects ?? {};
  if (typeof effects !== "object" || Array.isArray(effects)) throw badRequest(`${label} : effets invalides`);
  const echo = effects.echo ?? {};
  const reverb = effects.reverb ?? {};

  return {
    clipId,
    source: raw.source,
    libraryTrackId: raw.source === "library" ? requiredObjectId(raw.libraryTrackId, `${label} : piste de bibliothèque`) : null,
    uploadId: raw.source === "upload" ? requiredObjectId(raw.uploadId, `${label} : fichier importé`) : null,
    name,
    offsetMs: optionalNumber(raw.offsetMs, 0, `${label} : position`),
    startTrimMs,
    endTrimMs,
    volume: optionalNumber(raw.volume, 1, `${label} : volume`),
    muted: optionalBoolean(raw.muted, false, `${label} : sourdine`),
    effects: {
      bass: optionalNumber(effects.bass, 0, `${label} : basses`),
      treble: optionalNumber(effects.treble, 0, `${label} : aigus`),
      echo: {
        enabled: optionalBoolean(echo.enabled, false, `${label} : écho`),
        delay: optionalNumber(echo.delay, 0.3, `${label} : délai de l'écho`),
        feedback: optionalNumber(echo.feedback, 0.3, `${label} : répétitions de l'écho`),
      },
      reverb: {
        enabled: optionalBoolean(reverb.enabled, false, `${label} : réverbération`),
        mix: optionalNumber(reverb.mix, 0.3, `${label} : dosage de la réverbération`),
      },
      fadeIn: optionalNumber(effects.fadeIn, 0, `${label} : fondu entrant`),
      fadeOut: optionalNumber(effects.fadeOut, 0, `${label} : fondu sortant`),
    },
  };
}

/** Valide le corps d'un PUT : nom, tempo, visibilité et/ou liste complète des pistes. */
export function parseProjectUpdate(body) {
  const updates = {};
  if (Object.hasOwn(body || {}, "name")) updates.name = parseProjectName(body.name);
  if (Object.hasOwn(body || {}, "bpm")) {
    if (body.bpm !== null && (typeof body.bpm !== "number" || !Number.isFinite(body.bpm))) {
      throw badRequest("Tempo invalide");
    }
    updates.bpm = body.bpm;
  }
  if (Object.hasOwn(body || {}, "visibility")) {
    if (!["private", "public"].includes(body.visibility)) throw badRequest("Visibilité invalide");
    updates.visibility = body.visibility;
  }
  if (Object.hasOwn(body || {}, "tracks")) {
    if (!Array.isArray(body.tracks)) throw badRequest("La liste des pistes est invalide");
    if (body.tracks.length > MAX_STUDIO_TRACKS) {
      throw badRequest(`Un projet ne peut pas contenir plus de ${MAX_STUDIO_TRACKS} pistes`);
    }
    updates.tracks = body.tracks.map(parseProjectTrack);
    const clipIds = new Set(updates.tracks.map((track) => track.clipId));
    if (clipIds.size !== updates.tracks.length) throw badRequest("Deux pistes ont le même identifiant");
  }
  if (!Object.keys(updates).length) throw badRequest("Aucune modification fournie");
  return updates;
}

function parseProjectName(value) {
  const name = typeof value === "string" ? value.trim() : "";
  if (!name || name.length > 80) throw badRequest("Le nom du projet doit contenir de 1 à 80 caractères");
  return name;
}

/**
 * Vérifie que chaque source audio est accessible à l'utilisateur :
 * piste de la bibliothèque qui lui appartient ou qui est publique,
 * ou fichier MP3 qu'il a lui-même importé dans le studio.
 */
async function assertSourcesAllowed(tracks, userId) {
  const libraryIds = [...new Set(tracks.filter((t) => t.source === "library").map((t) => t.libraryTrackId))];
  const uploadIds = [...new Set(tracks.filter((t) => t.source === "upload").map((t) => t.uploadId))];

  if (libraryIds.length) {
    const allowed = await Track.find({
      _id: { $in: libraryIds },
      $or: [{ ownerId: userId }, { visibility: "public" }],
    }).select("_id").lean();
    if (allowed.length !== libraryIds.length) {
      console.warn(`[studio] Piste de bibliothèque refusée pour ${userId}`);
      return false;
    }
  }

  if (uploadIds.length) {
    const owned = await StudioUpload.find({ _id: { $in: uploadIds }, ownerId: userId }).select("_id").lean();
    if (owned.length !== uploadIds.length) {
      console.warn(`[studio] Fichier importé refusé pour ${userId}`);
      return false;
    }
  }
  return true;
}

/**
 * Supprime les imports MP3 qui ne sont plus utilisés par aucun projet de
 * l'utilisateur. Un échec est journalisé sans annuler l'opération principale.
 */
async function removeUnusedUploads(ownerId, uploadIds) {
  for (const uploadId of new Set(uploadIds.map(String))) {
    try {
      if (await StudioProject.exists({ ownerId, "tracks.uploadId": uploadId })) continue;
      const upload = await StudioUpload.findOneAndDelete({ _id: uploadId, ownerId }).select("+audioFileId");
      if (upload?.audioFileId) await getAudioBucket().delete(upload.audioFileId);
      if (upload) console.log(`[studio] Import inutilisé supprimé : ${uploadId}`);
    } catch (error) {
      console.error(`[studio] Nettoyage impossible pour l'import ${uploadId}`, error);
    }
  }
}

function uploadIdsOf(tracks) {
  return tracks.filter((t) => t.source === "upload" && t.uploadId).map((t) => String(t.uploadId));
}

/**
 * Enregistre les routes du studio sur l'application Express.
 * @param app application Express
 * @param options.auth middleware JWT de l'application
 * @param options.storage stockage disque temporaire de Multer
 * @param options.resumableUploads service de sessions d'import reprenables
 */
export function registerStudioRoutes(app, { auth, storage, resumableUploads }) {
  const uploadMp3 = multer({
    storage,
    limits: { fileSize: MAX_FILE_SIZE },
    fileFilter: (_request, file, callback) => {
      const isMp3 = MP3_TYPES.has(file.mimetype) && path.extname(file.originalname).toLowerCase() === ".mp3";
      if (isMp3) return callback(null, true);
      console.warn(`[studio] Import refusé : ${file.mimetype}`);
      return callback(badRequest("Seuls les fichiers MP3 sont acceptés dans le studio"));
    },
  });

  /** Liste les projets de l'utilisateur, du plus récent au plus ancien. */
  app.get("/api/studio/projects", auth, async (req, res, next) => {
    try {
      const projects = await StudioProject.find({ ownerId: req.auth.sub }).sort({ updatedAt: -1 });
      console.log(`[studio] ${projects.length} projet(s) envoyé(s) à ${req.auth.sub}`);
      return res.json(projects.map((project) => project.toPublic()));
    } catch (error) {
      console.error("[studio] Erreur de lecture des projets", error);
      return next(error);
    }
  });

  /** Crée un projet vide et privé appartenant à l'utilisateur connecté. */
  app.post("/api/studio/projects", auth, async (req, res, next) => {
    try {
      const name = parseProjectName(req.body?.name);
      const project = await StudioProject.create({ ownerId: req.auth.sub, name, tracks: [] });
      console.log(`[studio] Projet créé : ${project.id} par ${req.auth.sub}`);
      return res.status(201).json(project.toFull());
    } catch (error) {
      console.error("[studio] Erreur de création de projet", error);
      return next(error);
    }
  });

  /** Renvoie un projet complet (pistes, positions, découpes, effets). */
  app.get("/api/studio/projects/:id", auth, async (req, res, next) => {
    try {
      if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: "Projet inconnu" });
      const project = await StudioProject.findOne({ _id: req.params.id, ownerId: req.auth.sub });
      if (!project) {
        console.warn(`[studio] Projet introuvable ou interdit : ${req.params.id}`);
        return res.status(404).json({ message: "Projet inconnu" });
      }
      return res.json(project.toFull());
    } catch (error) {
      console.error(`[studio] Erreur de lecture du projet ${req.params.id}`, error);
      return next(error);
    }
  });

  /** Renomme et/ou enregistre l'état complet des pistes d'un projet. */
  app.put("/api/studio/projects/:id", auth, async (req, res, next) => {
    try {
      if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: "Projet inconnu" });
      const updates = parseProjectUpdate(req.body);
      const project = await StudioProject.findOne({ _id: req.params.id, ownerId: req.auth.sub });
      if (!project) {
        console.warn(`[studio] Mise à jour refusée : ${req.params.id}`);
        return res.status(404).json({ message: "Projet inconnu" });
      }

      const previousUploads = uploadIdsOf(project.tracks);
      if (updates.tracks && !(await assertSourcesAllowed(updates.tracks, req.auth.sub))) {
        return res.status(404).json({ message: "Fichier audio inconnu ou non autorisé" });
      }

      const tracksAfter = updates.tracks ?? project.tracks;
      const visibilityAfter = updates.visibility ?? project.visibility;
      if (visibilityAfter === "public" && tracksAfter.length === 0) {
        return res.status(400).json({ message: "Ajoutez au moins une piste avant de publier le projet" });
      }
      if (updates.visibility === "public" && project.visibility !== "public") updates.publishedAt = new Date();
      if (updates.visibility === "private") updates.publishedAt = null;

      project.set(updates);
      await project.save();
      if (updates.visibility) console.log(`[studio] Visibilité de ${project.id} : ${project.visibility}`);
      console.log(`[studio] Projet enregistré : ${project.id} (${project.tracks.length} piste(s))`);

      if (updates.tracks) {
        const kept = new Set(uploadIdsOf(project.tracks));
        await removeUnusedUploads(req.auth.sub, previousUploads.filter((id) => !kept.has(id)));
      }
      return res.json(project.toFull());
    } catch (error) {
      console.error(`[studio] Erreur d'enregistrement du projet ${req.params.id}`, error);
      return next(error);
    }
  });

  /** Supprime un projet et les imports MP3 qu'il était le seul à utiliser. */
  app.delete("/api/studio/projects/:id", auth, async (req, res, next) => {
    try {
      if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: "Projet inconnu" });
      const project = await StudioProject.findOneAndDelete({ _id: req.params.id, ownerId: req.auth.sub });
      if (!project) {
        console.warn(`[studio] Suppression refusée : ${req.params.id}`);
        return res.status(404).json({ message: "Projet inconnu" });
      }
      console.log(`[studio] Projet supprimé : ${req.params.id}`);
      try {
        await StudioFavorite.deleteMany({ projectId: project._id });
      } catch (error) {
        console.error(`[studio] Favoris du projet ${req.params.id} non supprimés`, error);
      }
      await removeUnusedUploads(req.auth.sub, uploadIdsOf(project.tracks));
      return res.status(204).end();
    } catch (error) {
      console.error(`[studio] Erreur de suppression du projet ${req.params.id}`, error);
      return next(error);
    }
  });

  /** Importe un MP3 depuis l'ordinateur, réservé à l'utilisateur qui l'envoie. */
  app.post("/api/studio/uploads", auth, uploadMp3.single("audio"), async (req, res, next) => {
    const resumableUploadId = req.body?.uploadId || null;
    try {
      if (!req.file && resumableUploadId) {
        req.file = await resumableUploads.assemble(req.auth.sub, resumableUploadId, "studio");
      }
      if (!req.file) {
        console.warn(`[studio] Import sans fichier par ${req.auth.sub}`);
        return res.status(400).json({ message: "Fichier MP3 requis" });
      }
      await scanAudioFile(req.file.path);
      const audioFileId = await storeAudioFile(req.file, req.auth.sub);
      const baseName = path.basename(req.file.originalname, path.extname(req.file.originalname)).trim();
      try {
        const upload = await StudioUpload.create({
          ownerId: req.auth.sub,
          name: (baseName || "Import MP3").slice(0, 80),
          originalName: req.file.originalname,
          audioFileId,
          mimeType: "audio/mpeg",
          size: req.file.size,
        });
        console.log(`[studio] Import MP3 enregistré : ${upload.id} par ${req.auth.sub}`);
        if (resumableUploadId) {
          try {
            await resumableUploads.remove(req.auth.sub, resumableUploadId);
          } catch (cleanupError) {
            console.error(`[studio] Session d'import terminée mais non nettoyée : ${resumableUploadId}`, cleanupError);
          }
        }
        return res.status(201).json(upload.toPublic());
      } catch (error) {
        try {
          await getAudioBucket().delete(audioFileId);
        } catch (cleanupError) {
          console.error(`[studio] Impossible de supprimer l'audio orphelin ${audioFileId}`, cleanupError);
        }
        throw error;
      }
    } catch (error) {
      console.error("[studio] Erreur pendant l'import MP3", error);
      if (req.file) {
        try {
          await fsPromises.unlink(req.file.path);
        } catch (cleanupError) {
          if (cleanupError?.code !== "ENOENT") {
            console.error(`[studio] Fichier temporaire conservé : ${req.file.path}`, cleanupError);
          }
        }
      }
      if (resumableUploadId && error?.status === 422) {
        try {
          await resumableUploads.remove(req.auth.sub, resumableUploadId);
        } catch (cleanupError) {
          console.error(`[studio] Session infectée non nettoyée : ${resumableUploadId}`, cleanupError);
        }
      }
      return next(error);
    }
  });

  /** Diffuse un MP3 importé, uniquement à son propriétaire. */
  app.get("/api/studio/uploads/:id/audio", auth, async (req, res, next) => {
    try {
      if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: "Fichier inconnu" });
      const upload = await StudioUpload.findOne({ _id: req.params.id, ownerId: req.auth.sub }).select("+audioFileId");
      if (!upload) {
        console.warn(`[studio] Import introuvable ou interdit : ${req.params.id}`);
        return res.status(404).json({ message: "Fichier inconnu" });
      }
      res.type(upload.mimeType);
      const stream = getAudioBucket().openDownloadStream(upload.audioFileId);
      stream.on("error", (error) => {
        console.error(`[studio] Erreur de lecture GridFS ${upload.id}`, error);
        if (!res.headersSent) next(error);
        else res.destroy(error);
      });
      stream.pipe(res);
    } catch (error) {
      console.error(`[studio] Erreur de préparation du flux ${req.params.id}`, error);
      return next(error);
    }
  });
}
