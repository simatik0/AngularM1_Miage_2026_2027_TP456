import express from "express";
import cors from "cors";
import multer from "multer";
import jwt from "jsonwebtoken";
import fs from "node:fs";
import fsPromises from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import mongoose from "mongoose";
import { User } from "./models/User.js";
import { Track } from "./models/Track.js";
import { Playlist } from "./models/Playlist.js";
import { Favorite } from "./models/Favorite.js";
import { RevokedToken } from "./models/RevokedToken.js";
import { getAudioBucket, storeAudioFile } from "./audio-storage.js";
import { registerStudioRoutes } from "./studio-routes.js";
import { registerDiscoverRoutes } from "./discover-routes.js";
import { COVER_TYPES, MAX_COVER_SIZE, readCoverUpload, validateCover } from "./cover-image.js";

// Le disque sert uniquement de zone temporaire avant le stockage audio dans GridFS.
const UPLOADS = path.resolve("data/uploads");

try {
  // mkdirSync est utilisé au démarrage : l'application doit disposer de ce
  // dossier avant de pouvoir accepter le premier upload.
  fs.mkdirSync(UPLOADS, { recursive: true });
  console.log(`[startup] Dossier des uploads prêt : ${UPLOADS}`);
} catch (error) {
  console.error("[startup] Impossible de créer le dossier des uploads", error);
  throw error;
}

// Ce secret reste côté serveur. Il ne doit jamais être copié dans Angular.
const SECRET = process.env.JWT_SECRET || "development-only-secret";

// La taille maximale d'un fichier audio est de 25 Mo. Les fichiers plus gros
// sont refusés par Multer avant d'être écrits sur le disque.
const MAX_FILE_SIZE = 25 * 1024 * 1024;

// Les types MIME autorisés correspondent aux formats demandés dans le sujet.
const allowed = new Set([
  "audio/mpeg",
  "audio/wav",
  "audio/x-wav",
  "audio/ogg",
  "audio/mp4",
  "audio/x-m4a",
]);

/**
 * Crée un jeton JWT contenant uniquement l'identité nécessaire à l'API.
 * Le mot de passe n'est jamais placé dans le token. `sub` signifie subject
 * et contient l'identifiant MongoDB de l'utilisateur.
 */
function token(user) {
  console.log(`[auth] Création d'un token pour l'utilisateur ${user.id}`);
  return jwt.sign({ sub: user.id, email: user.email }, SECRET, {
    expiresIn: "2h",
  });
}

/** Middleware Express qui protège les routes privées. */
async function auth(req, res, next) {
  const raw = req.headers.authorization;

  // Le token est transmis dans l'en-tête Authorization sous la forme
    // "Authorization: Bearer <token>". Le préfixe "Bearer " est obligatoire pour que
    // le middleware sache qu'il s'agit d'un JWT et non d'un autre type de jeton.
  if (!raw?.startsWith("Bearer ")) {
    console.warn(`[auth] Authorization absente pour ${req.method} ${req.path}`);
    return res.status(401).json({ message: "Authentification requise" });
  }

  let payload;
  try {
    // jwt.verify vérifie la signature et la date d'expiration du token.
    // On ne logue jamais sa valeur, car un JWT permettrait une usurpation.
    payload = jwt.verify(raw.slice(7), SECRET);
  } catch (error) {
    console.error("[auth] Token invalide ou expiré", error);
    return res.status(401).json({ message: "Jeton invalide ou expiré" });
  }

  if (
    typeof payload !== "object" ||
    payload === null ||
    typeof payload.exp !== "number"
  ) {
    return res.status(401).json({ message: "Jeton invalide ou expiré" });
  }

  const tokenHash = crypto.createHash("sha256").update(raw.slice(7)).digest("hex");
  try {
    if (await RevokedToken.exists({ tokenHash })) {
      console.warn(`[auth] Session révoquée refusée pour ${payload.sub}`);
      return res.status(401).json({ message: "Session terminée" });
    }

    req.auth = payload;
    req.tokenHash = tokenHash;
    console.log(`[auth] Token accepté pour ${payload.sub}`);
    return next();
  } catch (error) {
    console.error("[auth] Impossible de vérifier la révocation du token", error);
    return next(error);
  }
}

/*
 * Multer transforme une requête HTTP multipart/form-data en données exploitables
 * par Express et traite les fichiers envoyés par un formulaire HTML.
 * Documentation officielle : https://github.com/expressjs/multer
 *
 * diskStorage indique que Multer écrit directement le fichier sur disque.
 * Chaque callback doit appeler cb(error, value) : null signifie qu'il n'y a
 * pas d'erreur. Le nom aléatoire évite les collisions entre utilisateurs.
 */
const storage = multer.diskStorage({
  destination: (_request, _file, callback) => {
    console.debug(`[multer] Destination sélectionnée : ${UPLOADS}`);
    callback(null, UPLOADS);
  },
  filename: (_request, file, callback) => {
    const filename =
      crypto.randomUUID() + path.extname(file.originalname).toLowerCase();
    console.log(`[multer] Nom de stockage généré pour ${file.originalname}`);
    callback(null, filename);
  },
});

/*
 * limits.fileSize protège le serveur contre les fichiers trop volumineux.
 * fileFilter est appelé avant l'enregistrement : accepter le fichier appelle
 * callback(null, true), le refuser transmet une vraie Error à Express.
 */
const upload = multer({
  storage,
  limits: { fileSize: MAX_FILE_SIZE },
  fileFilter: (_request, file, callback) => {
    // Le champ « cover » (pochette facultative) n'accepte que des images.
    if (file.fieldname === "cover") {
      if (COVER_TYPES.has(file.mimetype)) return callback(null, true);
      console.error(`[multer] Pochette refusée : ${file.mimetype}`);
      return callback(new Error("Format d’image non accepté"));
    }
    // Seuls les types MIME audio demandés dans le sujet sont acceptés.
    if (allowed.has(file.mimetype)) {
      console.log(`[multer] Type accepté : ${file.mimetype}`);
      return callback(null, true);
    }

    const error = new Error("Format audio non accepté");
    console.error(`[multer] Type refusé : ${file.mimetype}`, error);
    return callback(error);
  },
});

const uploadCover = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_COVER_SIZE },
  fileFilter: (_request, file, callback) => {
    if (COVER_TYPES.has(file.mimetype)) return callback(null, true);
    callback(new Error("Format d’image non accepté"));
  },
});

const uploadAvatar = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 },
  fileFilter: (_request, file, callback) => {
    if (["image/jpeg", "image/png", "image/webp"].includes(file.mimetype)) {
      return callback(null, true);
    }
    callback(new Error("Format d’image non accepté"));
  },
});

function parseAudioAnalysis(body) {
  const bpm = body?.bpm === "" || body?.bpm === undefined || body?.bpm === null
    ? null
    : Number(body.bpm);
  const waveformProvided = body?.waveform !== undefined && body.waveform !== "";
  let waveform = [];
  if (waveformProvided) {
    try {
      waveform = JSON.parse(body.waveform);
    } catch {
      waveform = null;
    }
  }
  const key = typeof body?.key === "string" ? body.key.trim() : "";
  if (
    (bpm !== null && (!Number.isFinite(bpm) || bpm < 20 || bpm > 300)) ||
    key.length > 24 ||
    (waveformProvided && (
      !Array.isArray(waveform) || waveform.length !== 128 ||
      waveform.some((point) => typeof point !== "number" || !Number.isFinite(point) || point < 0 || point > 1)
    ))
  ) {
    const error = new Error("Analyse audio invalide");
    error.status = 400;
    throw error;
  }
  return { bpm, key, waveform };
}

/** Une piste est visible par son propriétaire, ou par tous si elle est publique. */
export function canSeeTrack(track, userId) {
  return String(track.ownerId) === String(userId) || track.visibility === "public";
}

function parseTrackMetadata(body) {
  const tuning = typeof body?.tuning === "string" ? body.tuning.trim() : "";
  const genre = typeof body?.genre === "string" ? body.genre.trim() : "";
  const level = typeof body?.level === "string" ? body.level : "";
  if (
    (body?.tuning !== undefined && typeof body.tuning !== "string") ||
    (body?.genre !== undefined && typeof body.genre !== "string") ||
    (body?.level !== undefined && typeof body.level !== "string") ||
    tuning.length > 32 ||
    genre.length > 40 ||
    !["", "debutant", "intermediaire", "avance"].includes(level)
  ) {
    const error = new Error("Métadonnées musicales invalides");
    error.status = 400;
    throw error;
  }
  return { tuning, genre, level };
}

/**
 * Construit l'application Express sans ouvrir de port.
 * Cette séparation permet au serveur réel et aux tests de créer la même
 * application. Le port est ouvert uniquement dans server.js.
 */
export function createApp() {
  const app = express();

  // Journaliser la fin de chaque requête permet de suivre méthode, URL,
  // statut et durée sans exposer les corps contenant des mots de passe.
  app.use((req, res, next) => {
    const startedAt = Date.now();
    res.on("finish", () => {
      console.log(
        `[http] ${req.method} ${req.originalUrl} -> ${res.statusCode} (${Date.now() - startedAt} ms)`,
      );
    });
    next();
  });

  // CORS est nécessaire pour que le frontend Angular puisse appeler l'API.
  // C'est-à-dire que le navigateur autorise les requêtes cross-origin depuis localhost:4200.
  // Dans un vrai projet, il est recommandé de limiter les origines autorisées.
  app.use(cors());

  // Express ne gère pas nativement le JSON : ce middleware transforme le corps JSON en objet JavaScript 
  // accessible via req.body.
  // Il est placé avant les routes pour que toutes les requêtes JSON soient traitées.
  app.use(express.json());

  /** Endpoint public utilisé pour vérifier que l'API répond. */
  app.get("/api/health", (_req, res) => {
    console.log("[health] Vérification de l'API");
    res.json({ status: "ok" });
  });

  /** Requête POST pour "insertion" de donnée.
   * Inscrit un utilisateur et renvoie un token avec ses données publiques. 
   * @param {Object} req - La requête HTTP.
   * @param {Object} res - La réponse HTTP.
   * @param {Function} next - La fonction de middleware suivante.
   */
  app.post("/api/auth/register", async (req, res, next) => {
    try {
      const { name, email, password } = req.body || {};
      console.log(`[auth] Tentative d'inscription pour ${email || "email absent"}`);

      if (!name || !email || !password || password.length < 8) {
        console.warn("[auth] Inscription refusée : données invalides ou incomplètes");
        return res.status(400).json({
          message: "Nom, email et mot de passe de 8 caractères requis",
        });
      }

      // Vérifie si l'email est déjà utilisé avant de créer un nouvel utilisateur.
      if (await User.exists({ email: String(email).toLowerCase() })) {
        console.warn(`[auth] Email déjà utilisé : ${email}`);
        return res.status(409).json({ message: "Email déjà utilisé" });
      }

      // Crée l'utilisateur et le stocke dans MongoDB. Le mot de passe est haché
      // par le hook pre('validate') défini dans le schéma Mongoose.
      const user = await User.create({ name, email, password });
      console.log(`[auth] Utilisateur créé : ${user.id}`);
      res.status(201).json({ token: token(user), user: user.toPublic() });
    } catch (error) {
      console.error("[auth] Erreur pendant l'inscription", error);
      next(error);
    }
  });

  /** Vérifie les identifiants et ouvre une session JWT. Les identifiants sont envoyés dans le corps de la 
   * requête par un HTTP POST. */
  app.post("/api/auth/login", async (req, res, next) => {
    try {
        // req.body est déjà un objet JavaScript grâce au middleware express.json() placé plus haut.
        // il contient les champs email et password envoyés par le frontend Angular.
      const email = String(req.body?.email || "").toLowerCase();
      console.log(`[auth] Tentative de connexion pour ${email || "email absent"}`);

      // Sélectionne le mot de passe haché pour vérifier les identifiants.
      // User est un modèle Mongoose qui correspond au schéma défini dans models/User.js.
      // on envoie les requête à MongoDB via cet objet. Le mot de passe haché est stocké dans 
      // passwordHash, mais il n'est pas renvoyé par défaut dans les requêtes pour 
      // des raisons de sécurité.
      const user = await User.findOne({ email }).select("+passwordHash");

      if (!user || !(await user.verifyPassword(req.body?.password || ""))) {
        console.warn(`[auth] Identifiants incorrects pour ${email}`);
        return res.status(401).json({ message: "Identifiants incorrects" });
      }

      console.log(`[auth] Connexion réussie : ${user.id}`);
      res.json({ token: token(user), user: user.toPublic() });
    } catch (error) {
      console.error("[auth] Erreur pendant la connexion", error);
      next(error);
    }
  });

  /** Révoque le JWT courant et termine sa session côté serveur. */
  app.post("/api/auth/logout", auth, async (req, res, next) => {
    try {
      await RevokedToken.updateOne(
        { tokenHash: req.tokenHash },
        { $setOnInsert: { expiresAt: new Date(req.auth.exp * 1000) } },
        { upsert: true },
      );

      console.log(`[auth] Session révoquée pour ${req.auth.sub}`);
      return res.status(204).end();
    } catch (error) {
      console.error("[auth] Erreur pendant la révocation de session", error);
      return next(error);
    }
  });

  /** Retourne le profil public de l'utilisateur identifié par le JWT. 
   * Les paramètres sont :
   * @param auth - Le middleware qui vérifie le JWT et ajoute req.auth. 
   * @param {Object} req - La requête HTTP.
   * @param {Object} res - La réponse HTTP.
   * @param {Function} next - La fonction de middleware suivante.
  */
  app.get("/api/users/me", auth, async (req, res, next) => {
    try {
        // req.auth.sub contient l'identifiant MongoDB de l'utilisateur 
        // extrait du JWT par le middleware auth. ici req.auth est un objet ajouté par le middleware 
        // auth à la requête, et sub est la propriété qui contient l'identifiant de l'utilisateur.
      const user = await User.findById(req.auth.sub);
      if (!user) {
        console.warn(`[user] Profil introuvable : ${req.auth.sub}`);
        return res.status(404).json({ message: "Utilisateur inconnu" });
      }

      console.log(`[user] Profil envoyé : ${user.id}`);
      res.json(user.toPublic());
    } catch (error) {
      console.error("[user] Erreur de lecture du profil", error);
      next(error);
    }
  });

  /** Modifie uniquement le nom de l'utilisateur connecté. */
  app.put("/api/users/me", auth, async (req, res, next) => {
    try {
      const user = await User.findByIdAndUpdate(
        req.auth.sub,
        { $set: { name: req.body?.name } },
        { new: true, runValidators: true },
      );

      if (!user) {
        console.warn(`[user] Mise à jour impossible : ${req.auth.sub}`);
        return res.status(404).json({ message: "Utilisateur inconnu" });
      }

      console.log(`[user] Nom mis à jour : ${user.id}`);
      res.json(user.toPublic());
    } catch (error) {
      console.error("[user] Erreur de mise à jour du profil", error);
      next(error);
    }
  });

  app.put("/api/users/me/profile", auth, async (req, res, next) => {
    try {
      const { name, bio } = req.body || {};
      if (
        typeof name !== "string" || name.trim().length < 2 ||
        typeof bio !== "string" || bio.trim().length > 500
      ) {
        return res.status(400).json({ message: "Nom ou biographie invalide" });
      }

      const user = await User.findByIdAndUpdate(
        req.auth.sub,
        { $set: { name: name.trim(), bio: bio.trim() } },
        { new: true, runValidators: true },
      );
      if (!user) return res.status(404).json({ message: "Utilisateur inconnu" });
      console.log(`[user] Profil mis à jour : ${user.id}`);
      return res.json(user.toPublic());
    } catch (error) {
      console.error("[user] Erreur de mise à jour du profil", error);
      return next(error);
    }
  });

  app.put("/api/users/me/avatar", auth, uploadAvatar.single("avatar"), async (req, res, next) => {
    try {
      if (!req.file) return res.status(400).json({ message: "Fichier image requis" });
      const user = await User.findById(req.auth.sub);
      if (!user) return res.status(404).json({ message: "Utilisateur inconnu" });
      user.profileImage = req.file.buffer;
      user.profileImageMimeType = req.file.mimetype;
      user.hasProfileImage = true;
      await user.save();
      console.log(`[user] Photo de profil mise à jour : ${user.id}`);
      return res.json(user.toPublic());
    } catch (error) {
      console.error("[user] Erreur de mise à jour de la photo de profil", error);
      return next(error);
    }
  });

  app.get("/api/users/me/avatar", auth, async (req, res, next) => {
    try {
      const user = await User.findById(req.auth.sub).select("+profileImage +profileImageMimeType");
      if (!user?.profileImage || !user.profileImageMimeType) {
        return res.status(404).json({ message: "Aucune photo de profil" });
      }
      res.type(user.profileImageMimeType).set("Cache-Control", "private, max-age=3600");
      return res.send(user.profileImage);
    } catch (error) {
      console.error("[user] Erreur de lecture de la photo de profil", error);
      return next(error);
    }
  });

  app.delete("/api/users/me/avatar", auth, async (req, res, next) => {
    try {
      const user = await User.findById(req.auth.sub).select("+profileImage +profileImageMimeType");
      if (!user) return res.status(404).json({ message: "Utilisateur inconnu" });
      user.profileImage = undefined;
      user.profileImageMimeType = undefined;
      user.hasProfileImage = false;
      await user.save();
      return res.json(user.toPublic());
    } catch (error) {
      console.error("[user] Erreur de suppression de la photo de profil", error);
      return next(error);
    }
  });

  /** Retourne une page des pistes appartenant exclusivement à l'utilisateur. */
  app.get("/api/tracks", auth, async (req, res, next) => {
    try {
      const page = Math.max(1, Number(req.query.page) || 1);
      const limit = Math.min(20, Math.max(1, Number(req.query.limit) || 5));
      const filter = { ownerId: req.auth.sub };

      console.log(`[tracks] Lecture page=${page}, limit=${limit}, user=${req.auth.sub}`);

      // La lecture des pistes et le comptage total sont parallélisés pour réduire la latence.
      // on utilise Promise.all pour exécuter les deux opérations en parallèle. 
      // Track.find() récupère les pistes de l'utilisateur avec pagination, 
      // tandis que Track.countDocuments() compte le nombre total de pistes pour cet utilisateur.
      // Promise.all attend que les deux opérations soient terminées avant de continuer et les résultats
        // sont stockés dans les variables items et total.
      const [items, total] = await Promise.all([
        Track.find(filter)
          .sort({ createdAt: -1 })
          .skip((page - 1) * limit)
          .limit(limit)
          .select("-storedName")
          .lean(),
        Track.countDocuments(filter),
      ]);

      // items.map(track) crée un nouveau tableau publicItems en transformant chaque piste pour inclure 
      // uniquement les champs nécessaires à l'API.
      // L'identifiant MongoDB (_id) est converti en chaîne de caractères (id) pour être plus lisible 
      // côté frontend.
      // Le champ _id (généré par MongoDB) est supprimé pour éviter de l'exposer dans la réponse JSON.
      const publicItems = items.map((track) => ({
        ...track,
        id: String(track._id),
        bpm: track.bpm ?? null,
        key: track.key || "",
        tuning: track.tuning || "",
        genre: track.genre || "",
        level: track.level || "",
        waveform: track.waveform || [],
        visibility: track.visibility || "private",
        publishedAt: track.publishedAt ?? null,
        hasCover: Boolean(track.hasCover),
        _id: undefined,
      }));

      console.log(`[tracks] ${publicItems.length} piste(s) envoyée(s) sur ${total}`);

      // envoi de la réponse JSON avec les pistes publiques, la page actuelle, la limite par page, 
      // le nombre total de pistes et le nombre total de pages.
      res.json({
        items: publicItems,
        page,
        limit,
        total,
        pages: Math.max(1, Math.ceil(total / limit)),
      });
    } catch (error) {
      console.error("[tracks] Erreur de pagination", error);
      next(error);
    }
  });

  /**
   * Reçoit le fichier audio, son titre et l'analyse calculée par le navigateur.
   * upload.single("audio") traite un seul fichier et le place dans req.file,
   * tandis que req.body.title contient le champ texte associé.
   * C'est ici qu'est fait l'upload de fichiers sur le serveur. 
   * Le middleware auth vérifie le JWT avant d'accepter l'upload.
   * Le middleware upload.single("audio") traite le fichier audio envoyé dans le champ "audio" du formulaire
   * ou de l'appel depuis le frontend avec un objet FormData.
   * Le fichier est temporairement reçu sur disque, puis enregistré dans GridFS
   * avec son analyse et ses métadonnées dans MongoDB.
   */
  app.post(
    "/api/tracks",
    auth,
    upload.fields([{ name: "audio", maxCount: 1 }, { name: "cover", maxCount: 1 }]),
    async (req, res, next) => {
      // Le fichier audio et la pochette facultative arrivent dans req.files.
      req.file = req.files?.audio?.[0];
      const coverFile = req.files?.cover?.[0];
      try {
        if (!req.file) {
          console.warn(`[tracks] Upload sans fichier par ${req.auth.sub}`);
          return res.status(400).json({ message: "Fichier audio requis" });
        }

        const analysis = parseAudioAnalysis(req.body);
        const metadata = parseTrackMetadata(req.body);
        const cover = coverFile ? await readCoverUpload(coverFile) : null;
        const audioFileId = await storeAudioFile(req.file, req.auth.sub);
        let track;
        try {
          track = await Track.create({
            ownerId: req.auth.sub,
            title: req.body.title || req.file.originalname,
            originalName: req.file.originalname,
            audioFileId,
            mimeType: req.file.mimetype,
            size: req.file.size,
            ...analysis,
            ...metadata,
            ...(cover ? { hasCover: true, coverImage: cover.buffer, coverMimeType: cover.mimeType } : {}),
          });
        } catch (error) {
          try {
            await getAudioBucket().delete(audioFileId);
          } catch (cleanupError) {
            console.error(`[tracks] Impossible de supprimer l’audio orphelin ${audioFileId}`, cleanupError);
          }
          throw error;
        }

        console.log(`[tracks] Upload enregistré : ${track.id}`);
        res.status(201).json(track.toPublic());
      } catch (error) {
        console.error("[tracks] Erreur après l'enregistrement du fichier", error);

        for (const temporary of [req.file, coverFile]) {
          if (!temporary) continue;
          try {
            await fsPromises.unlink(temporary.path);
            console.log(`[tracks] Fichier temporaire supprimé : ${temporary.path}`);
          } catch (cleanupError) {
            if (cleanupError?.code !== "ENOENT") {
              console.error(`[tracks] Impossible de supprimer le fichier temporaire ${temporary.path}`, cleanupError);
            }
          }
        }
        next(error);
      }
    },
  );

  app.put("/api/tracks/:id", auth, async (req, res, next) => {
    try {
      const updates = {};
      if (Object.hasOwn(req.body || {}, "bpm")) {
        const bpm = req.body.bpm === null ? null : Number(req.body.bpm);
        if (bpm !== null && (!Number.isFinite(bpm) || bpm < 20 || bpm > 300)) {
          return res.status(400).json({ message: "Tempo estimé invalide" });
        }
        updates.bpm = bpm;
      }
      if (Object.hasOwn(req.body || {}, "key")) {
        if (typeof req.body.key !== "string" || req.body.key.length > 24) {
          return res.status(400).json({ message: "Tonalité estimée invalide" });
        }
        updates.key = req.body.key;
      }
      if (Object.hasOwn(req.body || {}, "tuning")) {
        if (typeof req.body.tuning !== "string" || req.body.tuning.length > 32) {
          return res.status(400).json({ message: "Accordage invalide" });
        }
        updates.tuning = req.body.tuning;
      }
      if (Object.hasOwn(req.body || {}, "genre")) {
        if (typeof req.body.genre !== "string" || req.body.genre.length > 40) {
          return res.status(400).json({ message: "Genre invalide" });
        }
        updates.genre = req.body.genre;
      }
      if (Object.hasOwn(req.body || {}, "level")) {
        if (!["", "debutant", "intermediaire", "avance"].includes(req.body.level)) {
          return res.status(400).json({ message: "Niveau invalide" });
        }
        updates.level = req.body.level;
      }
      if (Object.hasOwn(req.body || {}, "waveform")) {
        if (
          !Array.isArray(req.body.waveform) || req.body.waveform.length !== 128 ||
          req.body.waveform.some((point) => typeof point !== "number" || !Number.isFinite(point) || point < 0 || point > 1)
        ) {
          return res.status(400).json({ message: "Forme d’onde invalide" });
        }
        updates.waveform = req.body.waveform;
      }
      if (Object.hasOwn(req.body || {}, "visibility")) {
        if (!["private", "public"].includes(req.body.visibility)) {
          return res.status(400).json({ message: "Visibilité invalide" });
        }
        updates.visibility = req.body.visibility;
        // La date de publication sert au classement « Les dernières publications ».
        updates.publishedAt = req.body.visibility === "public" ? new Date() : null;
      }
      if (!Object.keys(updates).length) {
        return res.status(400).json({ message: "Aucune métadonnée ou analyse audio fournie" });
      }
      const track = await Track.findOneAndUpdate(
        { _id: req.params.id, ownerId: req.auth.sub },
        { $set: updates },
        { new: true, runValidators: true },
      );
      if (!track) return res.status(404).json({ message: "Piste inconnue" });
      if (updates.visibility) {
        console.log(`[tracks] Visibilité de ${track.id} : ${updates.visibility}`);
      }
      return res.json(track.toPublic());
    } catch (error) {
      console.error(`[tracks] Erreur de mise à jour des métadonnées ${req.params.id}`, error);
      return next(error);
    }
  });

  app.get("/api/playlists", auth, async (req, res, next) => {
    try {
      const playlists = await Playlist.find({ ownerId: req.auth.sub }).sort({ createdAt: -1 });
      return res.json(playlists.map((playlist) => playlist.toPublic()));
    } catch (error) {
      console.error("[playlists] Erreur de lecture", error);
      return next(error);
    }
  });

  app.post("/api/playlists", auth, async (req, res, next) => {
    try {
      const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
      if (!name || name.length > 60) {
        return res.status(400).json({ message: "Le nom de la playlist doit contenir de 1 à 60 caractères" });
      }
      const playlist = await Playlist.create({ ownerId: req.auth.sub, name });
      return res.status(201).json(playlist.toPublic());
    } catch (error) {
      console.error("[playlists] Erreur de création", error);
      return next(error);
    }
  });

  app.put("/api/playlists/:id/tracks", auth, async (req, res, next) => {
    try {
      const { trackId, action } = req.body || {};
      if (typeof trackId !== "string" || !["add", "remove"].includes(action)) {
        return res.status(400).json({ message: "Piste ou action invalide" });
      }
      if (action === "add" && !(await Track.exists({ _id: trackId, ownerId: req.auth.sub }))) {
        return res.status(404).json({ message: "Piste inconnue" });
      }
      const update = action === "add"
        ? { $addToSet: { trackIds: trackId } }
        : { $pull: { trackIds: trackId } };
      const playlist = await Playlist.findOneAndUpdate(
        { _id: req.params.id, ownerId: req.auth.sub },
        update,
        { new: true, runValidators: true },
      );
      if (!playlist) return res.status(404).json({ message: "Playlist inconnue" });
      return res.json(playlist.toPublic());
    } catch (error) {
      console.error(`[playlists] Erreur de modification ${req.params.id}`, error);
      return next(error);
    }
  });

  app.delete("/api/playlists/:id", auth, async (req, res, next) => {
    try {
      const result = await Playlist.deleteOne({ _id: req.params.id, ownerId: req.auth.sub });
      if (!result.deletedCount) return res.status(404).json({ message: "Playlist inconnue" });
      return res.status(204).end();
    } catch (error) {
      console.error(`[playlists] Erreur de suppression ${req.params.id}`, error);
      return next(error);
    }
  });

  /** Retourne la liste des morceaux favoris de l'utilisateur connecté. */
  app.get("/api/favorites", auth, async (req, res, next) => {
    try {
      const favorites = await Favorite.find({ userId: req.auth.sub })
        .sort({ createdAt: -1 })
        .populate("trackId")
        .lean();

      // Une piste devenue privée n'est plus visible que par son propriétaire.
      const items = favorites
        .filter((fav) => fav.trackId != null && canSeeTrack(fav.trackId, req.auth.sub))
        .map((fav) => {
          const track = fav.trackId;
          return {
            id: String(track._id),
            ownerId: String(track.ownerId),
            title: track.title,
            originalName: track.originalName,
            mimeType: track.mimeType,
            size: track.size,
            bpm: track.bpm ?? null,
            key: track.key || "",
            tuning: track.tuning || "",
            genre: track.genre || "",
            level: track.level || "",
            waveform: track.waveform || [],
            visibility: track.visibility || "private",
            publishedAt: track.publishedAt ?? null,
            hasCover: Boolean(track.hasCover),
            createdAt: track.createdAt,
            favoritedAt: fav.createdAt,
          };
        });

      console.log(`[favorites] ${items.length} favori(s) retourné(s) pour ${req.auth.sub}`);
      return res.json(items);
    } catch (error) {
      console.error("[favorites] Erreur de lecture des favoris", error);
      return next(error);
    }
  });

  /** Retourne uniquement les identifiants de pistes favorites pour optimiser l'affichage de la bibliothèque. */
  app.get("/api/favorites/ids", auth, async (req, res, next) => {
    try {
      const favorites = await Favorite.find({ userId: req.auth.sub })
        .select("trackId -_id")
        .lean();
      return res.json(favorites.map((fav) => String(fav.trackId)));
    } catch (error) {
      console.error("[favorites] Erreur de lecture des IDs de favoris", error);
      return next(error);
    }
  });

  /** Ajoute une piste aux favoris de l'utilisateur connecté. */
  async function handleAddFavorite(req, res, next) {
    try {
      const trackId = req.params.trackId || req.body?.trackId;
      if (!trackId || !mongoose.isValidObjectId(trackId)) {
        return res.status(400).json({ message: "Identifiant de piste invalide" });
      }

      // On ne peut mettre en favori qu'une piste à soi ou publique.
      const track = await Track.findById(trackId);
      if (!track || !canSeeTrack(track, req.auth.sub)) {
        console.warn(`[favorites] Piste inconnue ou privée refusée : ${trackId}`);
        return res.status(404).json({ message: "Piste inconnue" });
      }

      const favorite = await Favorite.findOneAndUpdate(
        { userId: req.auth.sub, trackId },
        { $setOnInsert: { userId: req.auth.sub, trackId } },
        { upsert: true, new: true, setDefaultsOnInsert: true },
      );

      console.log(`[favorites] Piste ${trackId} ajoutée aux favoris de ${req.auth.sub}`);
      return res.status(201).json(favorite.toPublic());
    } catch (error) {
      console.error("[favorites] Erreur d’ajout de favori", error);
      return next(error);
    }
  }

  app.post("/api/favorites", auth, handleAddFavorite);
  app.post("/api/favorites/:trackId", auth, handleAddFavorite);

  /** Retire une piste des favoris de l'utilisateur connecté. */
  app.delete("/api/favorites/:trackId", auth, async (req, res, next) => {
    try {
      const trackId = req.params.trackId;
      if (!trackId || !mongoose.isValidObjectId(trackId)) {
        return res.status(400).json({ message: "Identifiant de piste invalide" });
      }

      const result = await Favorite.deleteOne({
        userId: req.auth.sub,
        trackId,
      });

      if (result.deletedCount === 0) {
        return res.status(404).json({ message: "Favori introuvable" });
      }

      console.log(`[favorites] Piste ${trackId} retirée des favoris de ${req.auth.sub}`);
      return res.status(204).end();
    } catch (error) {
      console.error(`[favorites] Erreur de suppression de favori ${req.params.trackId}`, error);
      return next(error);
    }
  });

  /** Envoie le contenu binaire d'une piste à son propriétaire, ou à tous si elle est publique. */
  app.get("/api/tracks/:id/audio", auth, async (req, res, next) => {
    try {
      // Vérification d'abord si la piste appartient à l'utilisateur
      let track = await Track.findOne({
        _id: req.params.id,
        ownerId: req.auth.sub,
      }).select("+storedName +audioFileId");

      // Sinon, la piste n'est lisible que si elle est publique (un favori ne suffit plus).
      if (!track && mongoose.isValidObjectId(req.params.id)) {
        track = await Track.findOne({
          _id: req.params.id,
          visibility: "public",
        }).select("+storedName +audioFileId");
      }

      if (!track) {
        console.warn(`[tracks] Audio introuvable ou interdit : ${req.params.id}`);
        return res.status(404).json({ message: "Piste inconnue" });
      }

      res.type(track.mimeType);
      if (track.audioFileId) {
        const audioStream = getAudioBucket().openDownloadStream(track.audioFileId);
        audioStream.on("error", (error) => {
          console.error(`[tracks] Erreur de lecture GridFS ${track.id}`, error);
          if (!res.headersSent) next(error);
          else res.destroy(error);
        });
        audioStream.on("end", () => console.log(`[tracks] Audio GridFS envoyé : ${track.id}`));
        audioStream.pipe(res);
        return;
      }

      if (!track.storedName || path.basename(track.storedName) !== track.storedName) {
        console.error(`[tracks] Aucun fichier audio valide associé à ${track.id}`);
        return res.status(404).json({ message: "Fichier audio indisponible ; réimportez cette piste" });
      }
      const audioPath = path.join(UPLOADS, track.storedName);
      res.sendFile(audioPath, (error) => {
        if (error) {
          console.error(`[tracks] Erreur d'envoi audio ${track.id}`, error);
          if (!res.headersSent && error.code === "ENOENT") {
            res.status(404).json({ message: "Fichier audio indisponible ; réimportez cette piste" });
          } else if (!res.headersSent) {
            next(error);
          }
          return;
        }
        console.log(`[tracks] Audio envoyé : ${track.id}`);
      });
    } catch (error) {
      console.error("[tracks] Erreur de préparation du flux audio", error);
      next(error);
    }
  });

  /** Pochette d'un morceau : visible par son propriétaire, ou par tous si le morceau est public. */
  app.get("/api/tracks/:id/cover", auth, async (req, res, next) => {
    try {
      if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: "Pochette introuvable" });
      const track = await Track.findOne({
        _id: req.params.id,
        $or: [{ ownerId: req.auth.sub }, { visibility: "public" }],
      }).select("+coverImage +coverMimeType");
      if (!track?.coverImage || !track.coverMimeType) {
        return res.status(404).json({ message: "Pochette introuvable" });
      }
      res.type(track.coverMimeType).set("Cache-Control", "private, max-age=3600");
      return res.send(track.coverImage);
    } catch (error) {
      console.error(`[tracks] Erreur de lecture de la pochette ${req.params.id}`, error);
      return next(error);
    }
  });

  /** Ajoute ou remplace la pochette d'un morceau de l'utilisateur (champ multipart « cover »). */
  app.put("/api/tracks/:id/cover", auth, uploadCover.single("cover"), async (req, res, next) => {
    try {
      if (!req.file) return res.status(400).json({ message: "Image de pochette requise" });
      if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: "Piste inconnue" });
      const cover = validateCover(req.file.buffer, req.file.mimetype);
      const track = await Track.findOneAndUpdate(
        { _id: req.params.id, ownerId: req.auth.sub },
        { $set: { hasCover: true, coverImage: cover.buffer, coverMimeType: cover.mimeType } },
        { new: true, runValidators: true },
      );
      if (!track) return res.status(404).json({ message: "Piste inconnue" });
      console.log(`[tracks] Pochette mise à jour : ${track.id}`);
      return res.json(track.toPublic());
    } catch (error) {
      console.error(`[tracks] Erreur de mise à jour de la pochette ${req.params.id}`, error);
      return next(error);
    }
  });

  /** Retire la pochette d'un morceau de l'utilisateur. */
  app.delete("/api/tracks/:id/cover", auth, async (req, res, next) => {
    try {
      if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: "Piste inconnue" });
      const track = await Track.findOneAndUpdate(
        { _id: req.params.id, ownerId: req.auth.sub },
        { $set: { hasCover: false }, $unset: { coverImage: 1, coverMimeType: 1 } },
        { new: true },
      );
      if (!track) return res.status(404).json({ message: "Piste inconnue" });
      console.log(`[tracks] Pochette retirée : ${track.id}`);
      return res.json(track.toPublic());
    } catch (error) {
      console.error(`[tracks] Erreur de suppression de la pochette ${req.params.id}`, error);
      return next(error);
    }
  });

  /** Supprime le fichier physique et sa métadonnée sans laisser de piste active si la base échoue. */
  app.delete("/api/tracks/:id", auth, async (req, res, next) => {
    try {
      const track = await Track.findOne({
        _id: req.params.id,
        ownerId: req.auth.sub,
      }).select("+storedName +audioFileId");

      if (!track) {
        console.warn(`[tracks] Suppression impossible : ${req.params.id}`);
        return res.status(404).json({ message: "Piste inconnue" });
      }

      if (track.audioFileId) {
        const deletion = await Track.deleteOne({
          _id: track._id,
          ownerId: req.auth.sub,
        });
        if (deletion.deletedCount === 0) {
          return res.status(404).json({ message: "Piste inconnue" });
        }
        try {
          await getAudioBucket().delete(track.audioFileId);
        } catch (error) {
          console.error(`[tracks] Métadonnée supprimée mais audio GridFS conservé pour ${track.id}`, error);
          return res.status(500).json({
            message: "La piste est supprimée, mais le fichier audio n’a pas pu être effacé de MongoDB",
          });
        }
        if (mongoose.connection.readyState === 1) {
          try {
            await Favorite.deleteMany({ trackId: track._id });
          } catch (favErr) {
            console.warn(`[tracks] Nettoyage favoris ignoré ou échoué pour ${track.id}`, favErr?.message);
          }
        }
        console.log(`[tracks] Piste et audio GridFS supprimés : ${track.id}`);
        return res.status(204).end();
      }

      if (!track.storedName || path.basename(track.storedName) !== track.storedName) {
        console.error(`[tracks] Nom de fichier stocké invalide pour ${track.id}`);
        return res.status(500).json({ message: "Impossible de supprimer ce fichier audio" });
      }

      const audioPath = path.join(UPLOADS, track.storedName);
      const pendingPath = path.join(UPLOADS, `.deleting-${crypto.randomUUID()}`);
      let fileMoved = false;

      try {
        await fsPromises.rename(audioPath, pendingPath);
        fileMoved = true;
      } catch (error) {
        if (error?.code !== "ENOENT") {
          console.error(`[tracks] Impossible de préparer la suppression du fichier ${track.id}`, error);
          return next(error);
        }
        console.warn(`[tracks] Fichier physique déjà absent pour ${track.id}`);
      }

      let deletion;
      try {
        deletion = await Track.deleteOne({
          _id: track._id,
          ownerId: req.auth.sub,
        });
      } catch (error) {
        if (fileMoved) {
          try {
            await fsPromises.rename(pendingPath, audioPath);
          } catch (restoreError) {
            console.error(`[tracks] Échec de restauration du fichier ${track.id}`, restoreError);
          }
        }
        throw error;
      }

      if (deletion.deletedCount === 0) {
        if (fileMoved) {
          await fsPromises.rename(pendingPath, audioPath);
        }
        return res.status(404).json({ message: "Piste inconnue" });
      }

      if (fileMoved) {
        try {
          await fsPromises.unlink(pendingPath);
        } catch (error) {
          console.error(`[tracks] Métadonnée supprimée mais fichier temporaire conservé pour ${track.id}`, error);
          return res.status(500).json({
            message: "La piste est retirée de la base, mais le fichier audio n’a pas pu être effacé du disque",
          });
        }
      }

      if (mongoose.connection.readyState === 1) {
        try {
          await Favorite.deleteMany({ trackId: track._id });
        } catch (favErr) {
          console.warn(`[tracks] Nettoyage favoris ignoré ou échoué pour ${track.id}`, favErr?.message);
        }
      }
      console.log(`[tracks] Piste et fichier audio supprimés : ${track.id}`);
      res.status(204).end();
    } catch (error) {
      console.error("[tracks] Erreur de suppression", error);
      next(error);
    }
  });

  // Studio multipiste : projets privés et imports MP3 (voir studio-routes.js).
  registerStudioRoutes(app, { auth, storage });
  // Page Découvrir et favoris des créations publiques (voir discover-routes.js).
  registerDiscoverRoutes(app, { auth });

  /** Gestionnaire central des erreurs connues de l'application. */
  app.use((error, _req, res, next) => {
    console.error("[error] Erreur reçue par le gestionnaire central", error);

    if (
      error instanceof multer.MulterError ||
      error?.message === "Format audio non accepté"
      || error?.message === "Format d’image non accepté"
    ) {
      return res.status(400).json({ message: error.message });
    }
    if (error?.name === "ValidationError") {
      return res.status(400).json({ message: error.message });
    }
    if (error?.status === 400) {
      return res.status(400).json({ message: error.message });
    }
    if (error?.name === "CastError") {
      return res.status(404).json({ message: "Ressource inconnue" });
    }

    next(error);
  });

  return app;
}
