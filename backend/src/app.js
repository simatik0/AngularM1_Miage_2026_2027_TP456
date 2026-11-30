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
import { LibraryEntry } from "./models/LibraryEntry.js";
import { RevokedToken } from "./models/RevokedToken.js";
import { Friendship } from "./models/Friendship.js";
import { Block } from "./models/Block.js";
import { Notification } from "./models/Notification.js";
import { SocialEvent } from "./models/SocialEvent.js";
import { ListeningHistory } from "./models/ListeningHistory.js";
import { ListeningEvent } from "./models/ListeningEvent.js";
import { StudioProject } from "./models/StudioProject.js";
import { StudioUpload } from "./models/StudioUpload.js";
import { StudioFavorite } from "./models/StudioFavorite.js";
import { RefreshSession } from "./models/RefreshSession.js";
import { AuthActionToken } from "./models/AuthActionToken.js";
import { getAudioBucket, storeAudioFile } from "./audio-storage.js";
import { registerStudioRoutes } from "./studio-routes.js";
import { registerDiscoverRoutes } from "./discover-routes.js";
import { COVER_TYPES, MAX_COVER_SIZE, readCoverUpload, validateCover } from "./cover-image.js";
import { isEmailConfigured, sendAccountEmail } from "./email-service.js";
import { scanAudioFile } from "./clamav-service.js";
import {
  createResumableUploadService,
  registerResumableUploadRoutes,
} from "./resumable-upload-service.js";

async function recordSocialEvent(event) {
  if (mongoose.connection.readyState !== 1) return;
  try {
    await SocialEvent.create(event);
  } catch (error) {
    console.error("[activity] Impossible d’enregistrer l’événement social", error);
  }
}

// Le disque sert uniquement de zone temporaire avant le stockage audio dans GridFS.
const UPLOADS = path.resolve("data/uploads");
const resumableUploads = createResumableUploadService(path.join(UPLOADS, "resumable"));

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
const REFRESH_COOKIE = "gpc_refresh";
const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const ACTION_TTL_MS = 60 * 60 * 1000;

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

function hashToken(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function normalizeSearchText(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("fr");
}

function trackFormat(mimeType = "") {
  if (mimeType.includes("mpeg")) return "MP3";
  if (mimeType.includes("wav")) return "WAV";
  if (mimeType.includes("ogg")) return "OGG";
  if (mimeType.includes("mp4") || mimeType.includes("m4a")) return "M4A";
  return mimeType.replace("audio/", "").toUpperCase();
}

function refreshCookieOptions() {
  return `Path=/api/auth; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(REFRESH_TTL_MS / 1000)}${process.env.COOKIE_SECURE === "true" || process.env.NODE_ENV === "production" ? "; Secure" : ""}`;
}

function setRefreshCookie(res, value) {
  res.append("Set-Cookie", `${REFRESH_COOKIE}=${encodeURIComponent(value)}; ${refreshCookieOptions()}`);
}

function clearRefreshCookie(res) {
  const secure = process.env.COOKIE_SECURE === "true" || process.env.NODE_ENV === "production";
  res.append("Set-Cookie", `${REFRESH_COOKIE}=; Path=/api/auth; HttpOnly; SameSite=Lax; Max-Age=0${secure ? "; Secure" : ""}`);
}

function readCookie(request, name) {
  const prefix = `${name}=`;
  const entry = (request.headers.cookie || "").split(";").map((part) => part.trim())
    .find((part) => part.startsWith(prefix));
  if (!entry) return null;
  try {
    return decodeURIComponent(entry.slice(prefix.length));
  } catch {
    return null;
  }
}

async function createRefreshSession(user, res) {
  const rawToken = crypto.randomBytes(48).toString("base64url");
  await RefreshSession.create({
    userId: user._id,
    tokenHash: hashToken(rawToken),
    expiresAt: new Date(Date.now() + REFRESH_TTL_MS),
  });
  setRefreshCookie(res, rawToken);
  return token(user);
}

async function createActionToken(user, purpose, subject, text) {
  if (!isEmailConfigured()) return false;
  const rawToken = crypto.randomBytes(32).toString("base64url");
  await AuthActionToken.deleteMany({ userId: user._id, purpose });
  await AuthActionToken.create({
    userId: user._id,
    purpose,
    tokenHash: hashToken(rawToken),
    expiresAt: new Date(Date.now() + ACTION_TTL_MS),
  });
  const frontend = process.env.FRONTEND_BASE_URL || "http://localhost:4200";
  const route = purpose === "verify_email" ? "/verify-email" : "/reset-password";
  const link = new URL(route, frontend);
  link.searchParams.set("token", rawToken);
  try {
    await sendAccountEmail({ to: user.email, subject, text: `${text}\n\n${link.toString()}\n\nCe lien expire dans une heure.` });
    return true;
  } catch (error) {
    await AuthActionToken.deleteOne({ tokenHash: hashToken(rawToken) });
    throw error;
  }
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
    if (
      await RevokedToken.exists({ tokenHash }) ||
      await RevokedToken.exists({ userId: payload.sub, expiresAt: { $gt: new Date() } })
    ) {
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
  app.use(cors({ origin: true, credentials: true }));

  // Express ne gère pas nativement le JSON : ce middleware transforme le corps JSON en objet JavaScript 
  // accessible via req.body.
  // Il est placé avant les routes pour que toutes les requêtes JSON soient traitées.
  app.use(express.json());

  async function isFollowing(followerId, followeeId) {
    if (!followerId || !followeeId || String(followerId) === String(followeeId)) return false;
    return Boolean(await Friendship.exists({
      requesterId: followerId,
      recipientId: followeeId,
      status: "accepted",
    }));
  }

  async function isBlockedByAnyone(firstId, secondId) {
    if (!firstId || !secondId) return false;
    return Boolean(await Block.exists({
      $or: [
        { blockerId: firstId, blockedId: secondId },
        { blockerId: secondId, blockedId: firstId },
      ],
    }));
  }

  async function canReadTrack(track, userId) {
    if (!track) return false;
    if (String(track.ownerId) === String(userId)) return true;
    if (await isBlockedByAnyone(track.ownerId, userId)) return false;
    const owner = await User.findById(track.ownerId).select("profileVisibility");
    const ownerIsPrivate = owner?.profileVisibility !== "public";
    const followsOwner = await isFollowing(userId, track.ownerId);
    if (ownerIsPrivate && !followsOwner) return false;
    if (track.visibility === "public") return true;
    if (track.visibility === "friends") return followsOwner;
    return (track.sharedWith || []).some((id) => String(id) === String(userId));
  }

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
      const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
      const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
      const password = typeof req.body?.password === "string" ? req.body.password : "";
      console.log(`[auth] Tentative d'inscription pour ${email || "email absent"}`);
      if (name.length < 2 || !email || password.length < 8) {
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
      const emailVerificationRequired = isEmailConfigured();
      const user = await User.create({
        name,
        email,
        password,
        emailVerified: !emailVerificationRequired,
      });
      console.log(`[auth] Utilisateur créé : ${user.id}`);
      if (emailVerificationRequired) {
        try {
          await createActionToken(
            user,
            "verify_email",
            "Confirmez votre adresse email",
            "Confirmez votre adresse email RetroSound Records.",
          );
        } catch (error) {
          console.error(`[auth] Envoi de confirmation impossible pour ${user.id}`, error);
          return res.status(503).json({ message: "Compte créé, mais le courriel de confirmation n’a pas pu être envoyé. Réessayez plus tard." });
        }
        return res.status(201).json({
          requiresEmailVerification: true,
          message: "Consultez votre messagerie pour confirmer votre adresse email.",
        });
      }
      console.warn("[auth] SMTP non configuré : confirmation email désactivée pour ce compte");
      return res.status(201).json({
        token: await createRefreshSession(user, res),
        user: user.toPublic(),
      });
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

      const password = typeof req.body?.password === "string" ? req.body.password : "";
      if (!user || !(await user.verifyPassword(password))) {
        console.warn(`[auth] Identifiants incorrects pour ${email}`);
        return res.status(401).json({ message: "Identifiants incorrects" });
      }
      if (!user.emailVerified) {
        return res.status(403).json({ message: "Confirmez votre adresse email avant de vous connecter." });
      }

      console.log(`[auth] Connexion réussie : ${user.id}`);
      return res.json({
        token: await createRefreshSession(user, res),
        user: user.toPublic(),
      });
    } catch (error) {
      console.error("[auth] Erreur pendant la connexion", error);
      next(error);
    }
  });

  app.post("/api/auth/refresh", async (req, res, next) => {
    try {
      const rawToken = readCookie(req, REFRESH_COOKIE);
      if (!rawToken) return res.status(401).json({ message: "Session de renouvellement absente" });
      const session = await RefreshSession.findOneAndDelete({
        tokenHash: hashToken(rawToken),
        expiresAt: { $gt: new Date() },
      });
      if (!session) {
        clearRefreshCookie(res);
        return res.status(401).json({ message: "Session de renouvellement invalide ou expirée" });
      }
      const user = await User.findById(session.userId);
      if (!user || !user.emailVerified) {
        clearRefreshCookie(res);
        return res.status(401).json({ message: "Compte indisponible" });
      }
      const accessToken = await createRefreshSession(user, res);
      return res.json({ token: accessToken, user: user.toPublic() });
    } catch (error) {
      console.error("[auth] Erreur pendant le renouvellement de session", error);
      return next(error);
    }
  });

  app.post("/api/auth/logout", async (req, res, next) => {
    try {
      const rawRefresh = readCookie(req, REFRESH_COOKIE);
      if (rawRefresh) {
        await RefreshSession.deleteOne({ tokenHash: hashToken(rawRefresh) });
      }
      const authorization = req.headers.authorization;
      if (authorization?.startsWith("Bearer ")) {
        try {
          const payload = jwt.verify(authorization.slice(7), SECRET);
          if (typeof payload === "object" && payload !== null && typeof payload.exp === "number") {
            await RevokedToken.updateOne(
              { tokenHash: hashToken(authorization.slice(7)) },
              { $setOnInsert: { userId: payload.sub, expiresAt: new Date(payload.exp * 1000) } },
              { upsert: true },
            );
          }
        } catch (error) {
          if (error?.name !== "TokenExpiredError" && error?.name !== "JsonWebTokenError") throw error;
        }
      }
      clearRefreshCookie(res);
      return res.status(204).end();
    } catch (error) {
      console.error("[auth] Erreur pendant la révocation de session", error);
      return next(error);
    }
  });

  app.post("/api/auth/email-confirmation", async (req, res, next) => {
    try {
      const rawToken = typeof req.body?.token === "string" ? req.body.token : "";
      if (!rawToken) return res.status(400).json({ message: "Jeton de confirmation invalide" });
      const action = await AuthActionToken.findOneAndDelete({
        tokenHash: hashToken(rawToken),
        purpose: "verify_email",
        expiresAt: { $gt: new Date() },
      });
      if (!action) return res.status(400).json({ message: "Lien de confirmation invalide ou expiré" });
      const user = await User.findByIdAndUpdate(
        action.userId,
        { $set: { emailVerified: true } },
        { new: true },
      );
      if (!user) return res.status(404).json({ message: "Compte introuvable" });
      return res.json({ message: "Adresse email confirmée. Vous pouvez vous connecter." });
    } catch (error) {
      console.error("[auth] Erreur de confirmation email", error);
      return next(error);
    }
  });

  app.post("/api/auth/email-confirmation/resend", async (req, res, next) => {
    try {
      if (!isEmailConfigured()) {
        return res.status(503).json({ message: "Le service email n’est pas configuré." });
      }
      const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
      const user = email ? await User.findOne({ email }) : null;
      if (user && !user.emailVerified) {
        await createActionToken(
          user,
          "verify_email",
          "Confirmez votre adresse email",
          "Confirmez votre adresse email RetroSound Records.",
        );
      }
      return res.json({ message: "Si le compte existe et attend une confirmation, un nouveau courriel a été envoyé." });
    } catch (error) {
      console.error("[auth] Erreur de renvoi de confirmation email", error);
      return next(error);
    }
  });

  app.post("/api/auth/password-reset", async (req, res, next) => {
    try {
      if (!isEmailConfigured()) {
        return res.status(503).json({ message: "Le service email n’est pas configuré." });
      }
      const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
      const user = email ? await User.findOne({ email }) : null;
      if (user) {
        await createActionToken(
          user,
          "reset_password",
          "Réinitialisez votre mot de passe",
          "Une demande de réinitialisation a été faite pour votre compte RetroSound Records.",
        );
      }
      return res.json({ message: "Si un compte correspond à cette adresse, un lien de réinitialisation a été envoyé." });
    } catch (error) {
      console.error("[auth] Erreur de demande de réinitialisation", error);
      return next(error);
    }
  });

  app.post("/api/auth/password-reset/confirm", async (req, res, next) => {
    try {
      const rawToken = typeof req.body?.token === "string" ? req.body.token : "";
      const password = typeof req.body?.password === "string" ? req.body.password : "";
      if (!rawToken || password.length < 8) {
        return res.status(400).json({ message: "Lien invalide ou mot de passe trop court (8 caractères minimum)." });
      }
      const action = await AuthActionToken.findOneAndDelete({
        tokenHash: hashToken(rawToken),
        purpose: "reset_password",
        expiresAt: { $gt: new Date() },
      });
      if (!action) return res.status(400).json({ message: "Lien de réinitialisation invalide ou expiré" });
      const user = await User.findById(action.userId).select("+passwordHash");
      if (!user) return res.status(404).json({ message: "Compte introuvable" });
      const bcrypt = await import("bcryptjs");
      user.passwordHash = await bcrypt.hash(password, 10);
      await user.save();
      await RefreshSession.deleteMany({ userId: user._id });
      await AuthActionToken.deleteMany({ userId: user._id, purpose: "reset_password" });
      return res.json({ message: "Mot de passe modifié. Vous pouvez vous connecter." });
    } catch (error) {
      console.error("[auth] Erreur de réinitialisation du mot de passe", error);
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

  app.delete("/api/users/me", auth, async (req, res, next) => {
    let deletionMarkerHash;
    try {
      const password = typeof req.body?.password === "string" ? req.body.password : "";
      const confirmation = typeof req.body?.confirmation === "string" ? req.body.confirmation : "";
      if (confirmation !== "SUPPRIMER") {
        return res.status(400).json({ message: "Saisissez SUPPRIMER pour confirmer la suppression." });
      }

      const user = await User.findById(req.auth.sub).select("+passwordHash");
      if (!user || !(await user.verifyPassword(password))) {
        return res.status(401).json({ message: "Mot de passe incorrect." });
      }

      deletionMarkerHash = hashToken(`deleted-account:${req.auth.sub}`);
      await RevokedToken.updateOne(
        { tokenHash: deletionMarkerHash },
        {
          $set: { userId: req.auth.sub, expiresAt: new Date(Date.now() + 2 * 60 * 60 * 1000) },
        },
        { upsert: true },
      );
      await resumableUploads.removeUser(req.auth.sub);

      const [tracks, projects, studioUploads] = await Promise.all([
        Track.find({ ownerId: req.auth.sub }).select("+audioFileId +storedName"),
        StudioProject.find({ ownerId: req.auth.sub }).select("_id"),
        StudioUpload.find({ ownerId: req.auth.sub }).select("+audioFileId"),
      ]);
      const trackIds = tracks.map((track) => track._id);
      const projectIds = projects.map((project) => project._id);
      const audioBucket = getAudioBucket();

      for (const track of tracks) {
        if (track.audioFileId && await audioBucket.find({ _id: track.audioFileId }).hasNext()) {
          await audioBucket.delete(track.audioFileId);
        }
        if (track.storedName) {
          if (path.basename(track.storedName) !== track.storedName) {
            throw new Error(`Nom de fichier audio historique invalide pour la piste ${track.id}`);
          }
          await fsPromises.unlink(path.join(UPLOADS, track.storedName)).catch((error) => {
            if (error.code !== "ENOENT") throw error;
          });
        }
      }
      for (const upload of studioUploads) {
        if (upload.audioFileId && await audioBucket.find({ _id: upload.audioFileId }).hasNext()) {
          await audioBucket.delete(upload.audioFileId);
        }
      }

      await Promise.all([
        Favorite.deleteMany({ $or: [{ userId: req.auth.sub }, { trackId: { $in: trackIds } }] }),
        LibraryEntry.deleteMany({ $or: [{ userId: req.auth.sub }, { trackId: { $in: trackIds } }] }),
        StudioFavorite.deleteMany({ $or: [{ userId: req.auth.sub }, { projectId: { $in: projectIds } }] }),
        Playlist.deleteMany({ ownerId: req.auth.sub }),
        Playlist.updateMany({ trackIds: { $in: trackIds } }, { $pull: { trackIds: { $in: trackIds } } }),
        Playlist.updateMany(
          { $or: [{ collaborators: req.auth.sub }, { invitations: req.auth.sub }] },
          { $pull: { collaborators: req.auth.sub, invitations: req.auth.sub } },
        ),
        StudioProject.deleteMany({ ownerId: req.auth.sub }),
        StudioProject.updateMany(
          { "tracks.libraryTrackId": { $in: trackIds } },
          { $pull: { tracks: { libraryTrackId: { $in: trackIds } } } },
        ),
        StudioUpload.deleteMany({ ownerId: req.auth.sub }),
        Track.deleteMany({ ownerId: req.auth.sub }),
        Track.updateMany({ sharedWith: req.auth.sub }, { $pull: { sharedWith: req.auth.sub } }),
        ListeningHistory.deleteMany({ $or: [{ userId: req.auth.sub }, { trackId: { $in: trackIds } }] }),
        ListeningEvent.deleteMany({ $or: [{ userId: req.auth.sub }, { trackId: { $in: trackIds } }] }),
        Notification.deleteMany({
          $or: [
            { recipientId: req.auth.sub },
            { actorId: req.auth.sub },
            { resourceId: { $in: [...trackIds, ...projectIds].map(String) } },
          ],
        }),
        Friendship.deleteMany({ $or: [{ requesterId: req.auth.sub }, { recipientId: req.auth.sub }] }),
        Block.deleteMany({ $or: [{ blockerId: req.auth.sub }, { blockedId: req.auth.sub }] }),
        SocialEvent.deleteMany({
          $or: [
            { actorId: req.auth.sub },
            { resourceId: { $in: [...trackIds, ...projectIds].map(String) } },
          ],
        }),
        SocialEvent.updateMany({ hiddenBy: req.auth.sub }, { $pull: { hiddenBy: req.auth.sub } }),
        RefreshSession.deleteMany({ userId: req.auth.sub }),
        AuthActionToken.deleteMany({ userId: req.auth.sub }),
        RevokedToken.deleteMany({ userId: req.auth.sub, tokenHash: { $ne: deletionMarkerHash } }),
      ]);
      await user.deleteOne();
      clearRefreshCookie(res);
      console.info(`[account] Compte supprimé en cascade : ${req.auth.sub}`);
      return res.status(204).end();
    } catch (error) {
      if (deletionMarkerHash) {
        try {
          await RevokedToken.deleteOne({ tokenHash: deletionMarkerHash });
        } catch (cleanupError) {
          console.error(`[account] Impossible de retirer le marqueur de suppression ${req.auth.sub}`, cleanupError);
        }
      }
      console.error(`[account] Échec de suppression du compte ${req.auth.sub}`, error);
      return next(error);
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
      const { name, bio, profileVisibility } = req.body || {};
      if (
        typeof name !== "string" || name.trim().length < 2 ||
        typeof bio !== "string" || bio.trim().length > 500 ||
        (profileVisibility !== undefined && !["public", "private"].includes(profileVisibility))
      ) {
        return res.status(400).json({ message: "Profil invalide" });
      }

      const updates = { name: name.trim(), bio: bio.trim() };
      if (profileVisibility !== undefined) updates.profileVisibility = profileVisibility;
      const user = await User.findByIdAndUpdate(
        req.auth.sub,
        { $set: updates },
        { new: true, runValidators: true },
      );
      if (!user) return res.status(404).json({ message: "Utilisateur inconnu" });
      if (profileVisibility !== undefined) {
        const defaultVisibility = profileVisibility === "public" ? "public" : "private";
        await Track.updateMany(
          { ownerId: req.auth.sub },
          {
            $set: {
              visibility: defaultVisibility,
              publishedAt: defaultVisibility === "public" ? new Date() : null,
            },
          },
        );
      }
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
      res.type(user.profileImageMimeType).set("Cache-Control", "no-store");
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

  app.get("/api/users/:id/avatar", auth, async (req, res, next) => {
    try {
      if (!mongoose.isValidObjectId(req.params.id)) {
        return res.status(404).json({ message: "Utilisateur inconnu" });
      }
      if (await isBlockedByAnyone(req.auth.sub, req.params.id)) {
        return res.status(404).json({ message: "Utilisateur inconnu" });
      }
      const user = await User.findById(req.params.id).select("+profileImage +profileImageMimeType");
      if (!user?.profileImage || !user.profileImageMimeType) {
        return res.status(404).json({ message: "Aucune photo de profil" });
      }
      res.type(user.profileImageMimeType).set("Cache-Control", "no-store");
      return res.send(user.profileImage);
    } catch (error) {
      console.error("[user] Erreur de lecture de la photo publique", error);
      next(error);
    }
  });

  app.get("/api/users/search", auth, async (req, res, next) => {
    try {
      const query = String(req.query.q || "").trim();
      if (!query) return res.json([]);
      if (query.length > 80) return res.status(400).json({ message: "Recherche invalide" });

      const blockedIds = await Block.find({
        $or: [{ blockerId: req.auth.sub }, { blockedId: req.auth.sub }],
      }).lean();
      const excluded = new Set([String(req.auth.sub)]);
      for (const relation of blockedIds) {
        excluded.add(String(relation.blockerId));
        excluded.add(String(relation.blockedId));
      }

      const users = await User.find({
        $and: [
          { _id: { $nin: [...excluded].map((id) => new mongoose.Types.ObjectId(id)) } },
          { $or: [
            { name: { $regex: query, $options: "i" } },
            { email: { $regex: query, $options: "i" } },
          ] },
        ],
      }).limit(20).lean();

      const relationships = await Friendship.find({
        requesterId: req.auth.sub,
        recipientId: { $in: users.map((user) => user._id) },
      }).lean();
      const relationshipByUser = new Map(relationships.map((relation) => [
        String(relation.recipientId),
        relation.status,
      ]));

      res.json(users.map((user) => {
        return {
          id: String(user._id),
          name: user.name,
          bio: user.bio || "",
          hasProfileImage: Boolean(user.hasProfileImage),
          profileVisibility: user.profileVisibility || "private",
          createdAt: user.createdAt,
          followStatus: relationshipByUser.get(String(user._id)) || "none",
        };
      }));
    } catch (error) {
      console.error("[users] Erreur de recherche", error);
      next(error);
    }
  });

  app.get("/api/users/:id", auth, async (req, res, next) => {
    try {
      if (!mongoose.isValidObjectId(req.params.id)) {
        return res.status(404).json({ message: "Utilisateur inconnu" });
      }
      if (await isBlockedByAnyone(req.auth.sub, req.params.id)) {
        return res.status(404).json({ message: "Utilisateur inconnu" });
      }
      const user = await User.findById(req.params.id);
      if (!user) return res.status(404).json({ message: "Utilisateur inconnu" });

      const ownProfile = String(req.auth.sub) === String(req.params.id);
      const following = ownProfile ? false : await isFollowing(req.auth.sub, req.params.id);
      const outgoingRelationship = ownProfile ? null : await Friendship.findOne({
        requesterId: req.auth.sub,
        recipientId: req.params.id,
      }).lean();
      const publicData = user.toPublic();
      delete publicData.email;
      const visibilityFilter = ownProfile
        ? {}
        : user.profileVisibility === "private" && !following
          ? { _id: { $exists: false } }
          : {
            $or: [
              { visibility: "public" },
              ...(following ? [{ visibility: "friends" }] : []),
              { sharedWith: req.auth.sub },
            ],
          };
      const profileTracks = await Track.find({
        ownerId: user._id,
        ...visibilityFilter,
      }).sort({ createdAt: -1 }).select("-storedName").lean();
      const tracks = [];
      for (const track of profileTracks) {
        if (ownProfile || await canReadTrack(track, req.auth.sub)) tracks.push(track);
      }
      const favorites = await Favorite.find({
        userId: user._id,
        ...(ownProfile
          ? {}
          : user.profileVisibility === "private" && !following
            ? { _id: { $exists: false } }
            : { visibility: "public" }),
      }).populate("trackId").lean();
      const visibleFavorites = [];
      for (const favorite of favorites) {
        const track = favorite.trackId;
        if (!track || (!ownProfile && !(await canReadTrack(track, req.auth.sub)))) continue;
        visibleFavorites.push({
          id: String(track._id),
          ownerId: String(track.ownerId),
          isOwnedByViewer: String(track.ownerId) === String(req.auth.sub),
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
          favoriteVisibility: favorite.visibility || "private",
          inLibrary: false,
          createdAt: track.createdAt,
          favoritedAt: favorite.createdAt,
        });
      }
      const studioProjects = await StudioProject.find({
        ownerId: user._id,
        ...(ownProfile
          ? { visibility: "public" }
          : user.profileVisibility === "private" && !following
            ? { _id: { $exists: false } }
            : { visibility: "public" }),
      }).sort({ updatedAt: -1 }).select("name bpm visibility publishedAt tracks createdAt updatedAt").lean();
      const playlists = await Playlist.find({
        ownerId: user._id,
        ...(ownProfile ? {} : { visibility: "public" }),
        ...(user.profileVisibility === "private" && !following && !ownProfile
          ? { _id: { $exists: false } }
          : {}),
      }).sort({ createdAt: -1 }).limit(20)
        .select("name description hasCover trackIds visibility collaboration collaborators createdAt").lean();
      const playlistTrackIds = [...new Set(playlists.flatMap((playlist) => playlist.trackIds.map(String)))];
      const playlistTracks = playlistTrackIds.length
        ? await Track.find({ _id: { $in: playlistTrackIds } }).lean()
        : [];
      const readablePlaylistTrackIds = new Set();
      for (const track of playlistTracks) {
        if (await canReadTrack(track, req.auth.sub)) readablePlaylistTrackIds.add(String(track._id));
      }
      const visibleTrackIds = [...new Set([
        ...tracks.map((track) => String(track._id)),
        ...visibleFavorites.map((track) => track.id),
      ])];
      const libraryEntries = visibleTrackIds.length
        ? await LibraryEntry.find({
          userId: req.auth.sub,
          trackId: { $in: visibleTrackIds },
        }).select("trackId -_id").lean()
        : [];
      const libraryTrackIds = new Set(libraryEntries.map((entry) => String(entry.trackId)));
      const [followersCount, followingCount] = await Promise.all([
        Friendship.countDocuments({ recipientId: user._id, status: "accepted" }),
        Friendship.countDocuments({ requesterId: user._id, status: "accepted" }),
      ]);
      publicData.favorites = visibleFavorites.map((track) => ({
        ...track,
        inLibrary: track.isOwnedByViewer || libraryTrackIds.has(track.id),
      }));
      publicData.studioProjects = studioProjects.map((project) => ({
        id: String(project._id),
        name: project.name,
        bpm: project.bpm ?? null,
        visibility: project.visibility || "private",
        publishedAt: project.publishedAt ?? null,
        trackCount: project.tracks?.length || 0,
        createdAt: project.createdAt,
        updatedAt: project.updatedAt,
      }));
      publicData.playlists = playlists.map((playlist) => ({
        id: String(playlist._id),
        name: playlist.name,
        trackIds: playlist.trackIds.map(String).filter((id) => readablePlaylistTrackIds.has(id)),
        createdAt: playlist.createdAt,
        visibility: playlist.visibility || "private",
        collaboration: playlist.collaboration || "none",
        type: (playlist.collaboration || "none") === "none" ? "personal" : "collaborative",
        description: playlist.description || "",
        hasCover: Boolean(playlist.hasCover),
        memberCount: (playlist.collaboration || "none") === "none" ? 1 : 1 + (playlist.collaborators?.length || 0),
        ownerId: String(user._id),
      }));
      publicData.followersCount = followersCount;
      publicData.followingCount = followingCount;
      publicData.followStatus = ownProfile
        ? "self"
        : outgoingRelationship?.status || "none";
      publicData.tracks = tracks.map((track) => ({
        ...track,
        id: String(track._id),
        ownerId: String(track.ownerId),
        isOwnedByViewer: ownProfile,
        inLibrary: ownProfile || libraryTrackIds.has(String(track._id)),
        bpm: track.bpm ?? null,
        key: track.key || "",
        tuning: track.tuning || "",
        genre: track.genre || "",
        level: track.level || "",
        waveform: track.waveform || [],
        visibility: track.visibility || "private",
        sharedWith: undefined,
        _id: undefined,
      }));
      return res.json(publicData);
    } catch (error) {
      console.error("[users] Erreur de profil public", error);
      next(error);
    }
  });

  app.get("/api/friends", auth, async (req, res, next) => {
    try {
      const friendships = await Friendship.find({
        requesterId: req.auth.sub,
        status: "accepted",
      }).lean();
      const ids = friendships.map((relation) => relation.recipientId);
      const users = await User.find({ _id: { $in: ids } }).lean();
      res.json(users.map((user) => ({
        id: String(user._id),
        name: user.name,
        bio: user.bio || "",
        hasProfileImage: Boolean(user.hasProfileImage),
        profileVisibility: user.profileVisibility || "private",
        createdAt: user.createdAt,
      })));
    } catch (error) {
      console.error("[friends] Erreur de liste", error);
      next(error);
    }
  });

  app.get("/api/followers", auth, async (req, res, next) => {
    try {
      const relations = await Friendship.find({
        recipientId: req.auth.sub,
        status: "accepted",
      }).lean();
      const users = await User.find({
        _id: { $in: relations.map((relation) => relation.requesterId) },
      }).lean();
      res.json(users.map((user) => ({
        id: String(user._id),
        name: user.name,
        bio: user.bio || "",
        hasProfileImage: Boolean(user.hasProfileImage),
        profileVisibility: user.profileVisibility || "private",
        createdAt: user.createdAt,
      })));
    } catch (error) {
      console.error("[followers] Erreur de liste", error);
      next(error);
    }
  });

  app.get("/api/users/:id/followers", auth, async (req, res, next) => {
    try {
      if (!mongoose.isValidObjectId(req.params.id)) {
        return res.status(404).json({ message: "Utilisateur inconnu" });
      }
      if (!(await User.exists({ _id: req.params.id })) || await isBlockedByAnyone(req.auth.sub, req.params.id)) {
        return res.status(404).json({ message: "Utilisateur inconnu" });
      }
      const relations = await Friendship.find({
        recipientId: req.params.id,
        status: "accepted",
      }).lean();
      const users = await User.find({
        _id: { $in: relations.map((relation) => relation.requesterId) },
      }).lean();
      const outgoing = await Friendship.find({
        requesterId: req.auth.sub,
        recipientId: { $in: users.map((user) => user._id) },
      }).lean();
      const statusById = new Map(outgoing.map((relation) => [
        String(relation.recipientId),
        relation.status,
      ]));
      res.json(users.map((user) => ({
        id: String(user._id),
        name: user.name,
        bio: user.bio || "",
        hasProfileImage: Boolean(user.hasProfileImage),
        profileVisibility: user.profileVisibility || "private",
        createdAt: user.createdAt,
        followStatus: String(user._id) === String(req.auth.sub)
          ? "self"
          : statusById.get(String(user._id)) || "none",
      })));
    } catch (error) {
      console.error("[followers] Erreur de liste du profil", error);
      next(error);
    }
  });

  app.get("/api/users/:id/following", auth, async (req, res, next) => {
    try {
      if (!mongoose.isValidObjectId(req.params.id)) {
        return res.status(404).json({ message: "Utilisateur inconnu" });
      }
      if (!(await User.exists({ _id: req.params.id })) || await isBlockedByAnyone(req.auth.sub, req.params.id)) {
        return res.status(404).json({ message: "Utilisateur inconnu" });
      }
      const relations = await Friendship.find({
        requesterId: req.params.id,
        status: "accepted",
      }).lean();
      const users = await User.find({
        _id: { $in: relations.map((relation) => relation.recipientId) },
      }).lean();
      const outgoing = await Friendship.find({
        requesterId: req.auth.sub,
        recipientId: { $in: users.map((user) => user._id) },
      }).lean();
      const statusById = new Map(outgoing.map((relation) => [
        String(relation.recipientId),
        relation.status,
      ]));
      res.json(users.map((user) => ({
        id: String(user._id),
        name: user.name,
        bio: user.bio || "",
        hasProfileImage: Boolean(user.hasProfileImage),
        profileVisibility: user.profileVisibility || "private",
        createdAt: user.createdAt,
        followStatus: String(user._id) === String(req.auth.sub)
          ? "self"
          : statusById.get(String(user._id)) || "none",
      })));
    } catch (error) {
      console.error("[following] Erreur de liste du profil", error);
      next(error);
    }
  });

  app.get("/api/friends/requests", auth, async (req, res, next) => {
    try {
      const requests = await Friendship.find({
        recipientId: req.auth.sub,
        status: "pending",
      }).sort({ createdAt: -1 }).lean();
      const users = await User.find({
        _id: { $in: requests.map((request) => request.requesterId) },
      }).lean();
      const byId = new Map(users.map((user) => [String(user._id), user]));
      res.json(requests.map((request) => {
        const user = byId.get(String(request.requesterId));
        return user ? {
          id: request._id,
          requester: {
            id: String(user._id),
            name: user.name,
            hasProfileImage: Boolean(user.hasProfileImage),
          },
          createdAt: request.createdAt,
        } : null;
      }).filter(Boolean));
    } catch (error) {
      console.error("[friends] Erreur des demandes", error);
      next(error);
    }
  });

  app.get("/api/notifications", auth, async (req, res, next) => {
    try {
      const notifications = await Notification.find({ recipientId: req.auth.sub })
        .sort({ createdAt: -1 })
        .limit(50)
        .lean();
      const actorIds = [...new Set(notifications.map((item) => String(item.actorId)))];
      const actors = await User.find({ _id: { $in: actorIds } }).lean();
      const actorById = new Map(actors.map((actor) => [String(actor._id), actor]));
      res.json(notifications.map((item) => {
        const actor = actorById.get(String(item.actorId));
        return {
          id: String(item._id),
          type: item.type,
          resourceId: item.resourceId,
          message: item.message,
          read: item.read,
          createdAt: item.createdAt,
          actor: actor ? {
            id: String(actor._id),
            name: actor.name,
            hasProfileImage: Boolean(actor.hasProfileImage),
          } : null,
        };
      }));
    } catch (error) {
      console.error("[notifications] Erreur de liste", error);
      next(error);
    }
  });

  app.get("/api/notifications/unread-count", auth, async (req, res, next) => {
    try {
      const count = await Notification.countDocuments({
        recipientId: req.auth.sub,
        read: false,
      });
      res.json({ count });
    } catch (error) {
      console.error("[notifications] Erreur du compteur", error);
      next(error);
    }
  });

  app.put("/api/notifications/:id/read", auth, async (req, res, next) => {
    try {
      const notification = await Notification.findOneAndUpdate(
        { _id: req.params.id, recipientId: req.auth.sub },
        { $set: { read: true } },
        { new: true },
      );
      if (!notification) return res.status(404).json({ message: "Notification inconnue" });
      res.json({ id: notification.id, read: true });
    } catch (error) {
      console.error("[notifications] Erreur de lecture", error);
      next(error);
    }
  });

  app.put("/api/notifications/read-all", auth, async (req, res, next) => {
    try {
      await Notification.updateMany(
        { recipientId: req.auth.sub, read: false },
        { $set: { read: true } },
      );
      res.status(204).end();
    } catch (error) {
      console.error("[notifications] Erreur lecture globale", error);
      next(error);
    }
  });

  app.get("/api/activity", auth, async (req, res, next) => {
    try {
      const page = Math.max(1, Number(req.query.page) || 1);
      const limit = Math.min(20, Math.max(1, Number(req.query.limit) || 10));
      const type = ["track_added", "track_favorited", "playlist_created", "playlist_track_added"].includes(req.query.type)
        ? req.query.type
        : null;
      const relationships = await Friendship.find({
        requesterId: req.auth.sub,
        status: "accepted",
      }).select("recipientId -_id").lean();
      const followedIds = relationships.map((relation) => String(relation.recipientId));
      if (!followedIds.length) {
        return res.json({ items: [], page, limit, total: 0, pages: 1 });
      }
      const filter = {
        actorId: { $in: followedIds },
        hiddenBy: { $ne: req.auth.sub },
        ...(type ? { type } : {}),
      };
      const [events, total] = await Promise.all([
        SocialEvent.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
        SocialEvent.countDocuments(filter),
      ]);
      const actorIds = [...new Set(events.map((event) => String(event.actorId)))];
      const actors = await User.find({ _id: { $in: actorIds } }).lean();
      const visibleEvents = [];
      for (const event of events) {
        if (await isBlockedByAnyone(event.actorId, req.auth.sub)) continue;
        visibleEvents.push(event);
      }
      const actorById = new Map(actors.map((actor) => [String(actor._id), actor]));
      res.json({
        items: visibleEvents.map((event) => {
          const actor = actorById.get(String(event.actorId));
          return {
            id: String(event._id),
            type: event.type,
            resourceId: event.resourceId,
            title: event.title,
            createdAt: event.createdAt,
            actor: actor ? {
              id: String(actor._id),
              name: actor.name,
              hasProfileImage: Boolean(actor.hasProfileImage),
            } : null,
          };
        }),
        page,
        limit,
        total,
        pages: Math.max(1, Math.ceil(total / limit)),
      });
    } catch (error) {
      console.error("[activity] Erreur de liste", error);
      next(error);
    }
  });

  app.put("/api/activity/:id/hide", auth, async (req, res, next) => {
    try {
      if (!mongoose.isValidObjectId(req.params.id)) {
        return res.status(404).json({ message: "Activité introuvable" });
      }
      const event = await SocialEvent.findByIdAndUpdate(
        req.params.id,
        { $addToSet: { hiddenBy: req.auth.sub } },
        { new: true },
      );
      if (!event) return res.status(404).json({ message: "Activité introuvable" });
      res.json({ id: event.id, hidden: true });
    } catch (error) {
      console.error("[activity] Erreur de masquage", error);
      next(error);
    }
  });

  app.post("/api/friends/:userId/request", auth, async (req, res, next) => {
    try {
      const targetId = req.params.userId;
      if (!mongoose.isValidObjectId(targetId)) {
        return res.status(404).json({ message: "Utilisateur inconnu" });
      }
      if (String(targetId) === String(req.auth.sub)) {
        return res.status(400).json({ message: "Vous ne pouvez pas vous ajouter vous-même" });
      }
      if (await isBlockedByAnyone(req.auth.sub, targetId)) {
        return res.status(404).json({ message: "Utilisateur inconnu" });
      }
      if (!(await User.exists({ _id: targetId }))) {
        return res.status(404).json({ message: "Utilisateur inconnu" });
      }

      const existing = await Friendship.findOne({
        requesterId: req.auth.sub,
        recipientId: targetId,
      });
      if (existing) {
        return res.status(409).json({
          message: existing.status === "accepted"
            ? "Vous suivez déjà ce profil"
            : "Votre demande est déjà en attente",
        });
      }

      const target = await User.findById(targetId).select("profileVisibility");
      if (!target) return res.status(404).json({ message: "Utilisateur inconnu" });
      const status = target.profileVisibility === "public" ? "accepted" : "pending";
      const relation = await Friendship.create({
        requesterId: req.auth.sub,
        recipientId: targetId,
        status,
      });
      await Notification.create({
        recipientId: targetId,
        actorId: req.auth.sub,
        type: status === "pending" ? "friend_request" : "new_follower",
        resourceId: relation.id,
        message: status === "pending"
          ? "a demandé à vous suivre"
          : "a commencé à vous suivre",
      });
      res.status(201).json({
        id: relation.id,
        status: relation.status,
        requesterId: String(relation.requesterId),
        recipientId: String(relation.recipientId),
      });
    } catch (error) {
      console.error("[friends] Erreur d’envoi", error);
      next(error);
    }
  });

  app.put("/api/friends/:userId/accept", auth, async (req, res, next) => {
    try {
      const relation = await Friendship.findOne({
        requesterId: req.params.userId,
        recipientId: req.auth.sub,
        status: "pending",
      });
      if (!relation) return res.status(404).json({ message: "Demande introuvable" });
      if (await isBlockedByAnyone(relation.requesterId, relation.recipientId)) {
        return res.status(404).json({ message: "Demande introuvable" });
      }
      relation.status = "accepted";
      await relation.save();
      await Notification.deleteMany({
        recipientId: req.auth.sub,
        actorId: req.params.userId,
        type: "friend_request",
        resourceId: relation.id,
      });
      res.json({ status: "accepted" });
    } catch (error) {
      console.error("[friends] Erreur d’acceptation", error);
      next(error);
    }
  });

  app.delete("/api/friends/requests/:requestId", auth, async (req, res, next) => {
    try {
      const relation = await Friendship.findOneAndDelete({
        _id: req.params.requestId,
        recipientId: req.auth.sub,
        status: "pending",
      });
      if (!relation) return res.status(404).json({ message: "Demande introuvable" });
      await Notification.deleteMany({
        recipientId: req.auth.sub,
        type: "friend_request",
        resourceId: relation.id,
      });
      res.status(204).end();
    } catch (error) {
      console.error("[friends] Erreur de refus", error);
      next(error);
    }
  });

  app.delete("/api/friends/:userId", auth, async (req, res, next) => {
    try {
      const result = await Friendship.deleteOne({
        requesterId: req.auth.sub,
        recipientId: req.params.userId,
      });
      if (result.deletedCount === 0) {
        return res.status(404).json({ message: "Abonnement introuvable" });
      }
      res.status(204).end();
    } catch (error) {
      console.error("[following] Erreur de désabonnement", error);
      next(error);
    }
  });

  app.post("/api/users/:id/block", auth, async (req, res, next) => {
    try {
      if (!mongoose.isValidObjectId(req.params.id)) {
        return res.status(404).json({ message: "Utilisateur inconnu" });
      }
      if (String(req.params.id) === String(req.auth.sub)) {
        return res.status(400).json({ message: "Vous ne pouvez pas vous bloquer vous-même" });
      }
      await Friendship.deleteMany({
        $or: [
          { requesterId: req.auth.sub, recipientId: req.params.id },
          { requesterId: req.params.id, recipientId: req.auth.sub },
        ],
      });
      await Block.findOneAndUpdate(
        { blockerId: req.auth.sub, blockedId: req.params.id },
        { $setOnInsert: { blockerId: req.auth.sub, blockedId: req.params.id } },
        { upsert: true, new: true },
      );
      res.status(201).json({ blocked: true });
    } catch (error) {
      console.error("[blocks] Erreur de blocage", error);
      next(error);
    }
  });

  app.get("/api/blocks", auth, async (req, res, next) => {
    try {
      const blocks = await Block.find({ blockerId: req.auth.sub }).sort({ createdAt: -1 }).lean();
      const users = await User.find({
        _id: { $in: blocks.map((block) => block.blockedId) },
      }).lean();
      res.json(users.map((user) => ({
        id: String(user._id),
        name: user.name,
        hasProfileImage: Boolean(user.hasProfileImage),
      })));
    } catch (error) {
      console.error("[blocks] Erreur de liste", error);
      next(error);
    }
  });

  app.delete("/api/users/:id/block", auth, async (req, res, next) => {
    try {
      const result = await Block.deleteOne({
        blockerId: req.auth.sub,
        blockedId: req.params.id,
      });
      if (result.deletedCount === 0) {
        return res.status(404).json({ message: "Blocage introuvable" });
      }
      res.status(204).end();
    } catch (error) {
      console.error("[blocks] Erreur de déblocage", error);
      next(error);
    }
  });

  /** Retourne les pistes importées par l'utilisateur et celles ajoutées à sa bibliothèque. */
  app.get("/api/tracks", auth, async (req, res, next) => {
    try {
      const page = Math.max(1, Number(req.query.page) || 1);
      const limit = Math.min(20, Math.max(1, Number(req.query.limit) || 5));
      const readFilter = (name, maxLength = 80) => {
        const value = req.query[name] ?? "";
        if (typeof value !== "string" || value.length > maxLength) {
          const error = new Error(`Filtre invalide : ${name}`);
          error.status = 400;
          throw error;
        }
        return value.trim();
      };
      const q = readFilter("q");
      const format = readFilter("format", 10).toUpperCase();
      const key = readFilter("key");
      const tuning = readFilter("tuning");
      const genre = readFilter("genre");
      const level = readFilter("level", 20);
      const sort = readFilter("sort", 20) || "newest";
      const dateDaysText = readFilter("dateDays", 4);
      const bpmMinText = readFilter("bpmMin", 3);
      const bpmMaxText = readFilter("bpmMax", 3);
      const favoritesOnlyText = readFilter("favoritesOnly", 5);
      const parseBoundedNumber = (value, name, minimum, maximum) => {
        if (!value) return null;
        const number = Number(value);
        if (!Number.isFinite(number) || number < minimum || number > maximum) {
          const error = new Error(`Filtre invalide : ${name}`);
          error.status = 400;
          throw error;
        }
        return number;
      };
      const bpmMin = parseBoundedNumber(bpmMinText, "bpmMin", 20, 300);
      const bpmMax = parseBoundedNumber(bpmMaxText, "bpmMax", 20, 300);
      const dateDays = parseBoundedNumber(dateDaysText, "dateDays", 1, 365);
      if (bpmMin !== null && bpmMax !== null && bpmMin > bpmMax) {
        const error = new Error("Le BPM minimum ne peut pas dépasser le maximum");
        error.status = 400;
        throw error;
      }
      if (format && !["MP3", "WAV", "OGG", "M4A"].includes(format)) {
        const error = new Error("Filtre de format invalide");
        error.status = 400;
        throw error;
      }
      if (level && !["debutant", "intermediaire", "avance"].includes(level)) {
        const error = new Error("Filtre de niveau invalide");
        error.status = 400;
        throw error;
      }
      if (!["newest", "oldest", "title", "bpm"].includes(sort)) {
        const error = new Error("Tri invalide");
        error.status = 400;
        throw error;
      }
      if (favoritesOnlyText && !["true", "false"].includes(favoritesOnlyText)) {
        const error = new Error("Filtre de favoris invalide");
        error.status = 400;
        throw error;
      }
      const favoritesOnly = favoritesOnlyText === "true";

      console.log(`[tracks] Lecture page=${page}, limit=${limit}, user=${req.auth.sub}`);

      const [ownedTracks, libraryEntries, favoriteEntries] = await Promise.all([
        Track.find({ ownerId: req.auth.sub }).select("-storedName").lean(),
        LibraryEntry.find({ userId: req.auth.sub }).select("trackId -_id").lean(),
        favoritesOnly
          ? Favorite.find({ userId: req.auth.sub }).select("trackId -_id").lean()
          : [],
      ]);
      const ownedIds = new Set(ownedTracks.map((track) => String(track._id)));
      const savedIds = libraryEntries
        .map((entry) => String(entry.trackId))
        .filter((trackId) => !ownedIds.has(trackId));
      const savedTracks = savedIds.length
        ? await Track.find({ _id: { $in: savedIds } }).select("-storedName").lean()
        : [];
      const readableSavedTracks = [];
      for (const track of savedTracks) {
        if (await canReadTrack(track, req.auth.sub)) readableSavedTracks.push(track);
      }
      const allTracks = [
        ...ownedTracks.map((track) => ({ ...track, isOwnedByViewer: true, inLibrary: true })),
        ...readableSavedTracks.map((track) => ({ ...track, isOwnedByViewer: false, inLibrary: true })),
      ].filter((track) => {
        if (favoritesOnly && !favoriteEntries.some((favorite) => String(favorite.trackId) === String(track._id))) {
          return false;
        }
        if (q) {
          const query = normalizeSearchText(q);
          if (![track.title, track.originalName].some((value) => normalizeSearchText(value).includes(query))) {
            return false;
          }
        }
        if (format && trackFormat(track.mimeType) !== format) return false;
        if (dateDays !== null && new Date(track.createdAt).getTime() < Date.now() - dateDays * 86400000) {
          return false;
        }
        if (bpmMin !== null && (track.bpm === null || track.bpm === undefined || track.bpm < bpmMin)) return false;
        if (bpmMax !== null && (track.bpm === null || track.bpm === undefined || track.bpm > bpmMax)) return false;
        if (key && !normalizeSearchText(track.key).includes(normalizeSearchText(key))) return false;
        if (tuning && !normalizeSearchText(track.tuning).includes(normalizeSearchText(tuning))) return false;
        if (genre && !normalizeSearchText(track.genre).includes(normalizeSearchText(genre))) return false;
        if (level && track.level !== level) return false;
        return true;
      }).sort((a, b) => {
        let comparison = 0;
        if (sort === "oldest") comparison = new Date(a.createdAt) - new Date(b.createdAt);
        else if (sort === "title") comparison = String(a.title).localeCompare(String(b.title), "fr");
        else if (sort === "bpm") comparison = (a.bpm ?? Number.MAX_SAFE_INTEGER) - (b.bpm ?? Number.MAX_SAFE_INTEGER);
        else comparison = new Date(b.createdAt) - new Date(a.createdAt);
        return comparison || String(a._id).localeCompare(String(b._id));
      });
      const total = allTracks.length;
      const items = allTracks.slice((page - 1) * limit, page * limit);
      const uniqueOwnerIds = [...new Set(items.map((track) => String(track.ownerId)))];
      const owners = await Promise.all(uniqueOwnerIds.map(async (ownerId) => {
        const owner = await User.findById(ownerId).select("name hasProfileImage");
        return [ownerId, owner];
      }));
      const ownerById = new Map(owners);
      const publicItems = items.map((track) => ({
        ...track,
        id: String(track._id),
        ownerId: String(track.ownerId),
        author: (() => {
          const owner = ownerById.get(String(track.ownerId));
          return {
            id: String(track.ownerId),
            name: owner?.name || "Utilisateur",
            hasProfileImage: Boolean(owner?.hasProfileImage),
          };
        })(),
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

  app.post("/api/library/:trackId", auth, async (req, res, next) => {
    try {
      if (!mongoose.isValidObjectId(req.params.trackId)) {
        return res.status(400).json({ message: "Identifiant de piste invalide" });
      }
      const track = await Track.findById(req.params.trackId);
      if (!track || !(await canReadTrack(track, req.auth.sub))) {
        return res.status(404).json({ message: "Piste inconnue" });
      }
      const isOwnedByViewer = String(track.ownerId) === String(req.auth.sub);
      if (!isOwnedByViewer) {
        try {
          await LibraryEntry.findOneAndUpdate(
            { userId: req.auth.sub, trackId: track._id },
            { $setOnInsert: { userId: req.auth.sub, trackId: track._id } },
            { upsert: true, new: true, setDefaultsOnInsert: true },
          );
        } catch (error) {
          if (error?.code !== 11000) throw error;
          const entry = await LibraryEntry.exists({ userId: req.auth.sub, trackId: track._id });
          if (!entry) throw error;
        }
      }
      return res.json({
        trackId: String(track._id),
        inLibrary: true,
        isOwnedByViewer,
      });
    } catch (error) {
      console.error(`[library] Erreur d’ajout de la piste ${req.params.trackId}`, error);
      return next(error);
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
      const resumableUploadId = req.body?.uploadId || null;
      try {
        if (!req.file && resumableUploadId) {
          req.file = await resumableUploads.assemble(req.auth.sub, resumableUploadId, "track");
        }
        if (!req.file) {
          console.warn(`[tracks] Upload sans fichier par ${req.auth.sub}`);
          return res.status(400).json({ message: "Fichier audio requis" });
        }

        await scanAudioFile(req.file.path);
        const analysis = parseAudioAnalysis(req.body);
        const metadata = parseTrackMetadata(req.body);
        const cover = coverFile ? await readCoverUpload(coverFile) : null;
        const audioFileId = await storeAudioFile(req.file, req.auth.sub);
        const owner = await User.findById(req.auth.sub).select("profileVisibility");
        const defaultVisibility = owner?.profileVisibility === "private" ? "private" : "public";
        const visibility = ["public", "friends", "private"].includes(req.body.visibility)
          ? req.body.visibility
          : defaultVisibility;
        let track;
        try {
          track = await Track.create({
            ownerId: req.auth.sub,
            title: req.body.title || req.file.originalname,
            originalName: req.file.originalname,
            audioFileId,
            mimeType: req.file.mimetype,
            size: req.file.size,
            visibility,
            publishedAt: visibility === "public" ? new Date() : null,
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

        if (resumableUploadId) {
          try {
            await resumableUploads.remove(req.auth.sub, resumableUploadId);
          } catch (cleanupError) {
            console.error(`[tracks] Session d'import terminée mais non nettoyée : ${resumableUploadId}`, cleanupError);
          }
        }
        if (["public", "friends"].includes(track.visibility)) {
          await recordSocialEvent({
            actorId: req.auth.sub,
            type: "track_added",
            resourceId: track.id,
            title: track.title,
            visibility: track.visibility,
          });
          const friendships = await Friendship.find({
            recipientId: req.auth.sub,
            status: "accepted",
          }).lean();
          const friendIds = friendships.map((relation) => relation.requesterId);
          if (friendIds.length) {
            await Notification.insertMany(friendIds.map((friendId) => ({
              recipientId: friendId,
              actorId: req.auth.sub,
              type: "track_published",
              resourceId: track.id,
              message: `a publié le morceau « ${track.title} »`,
            })));
          }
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
        if (resumableUploadId && error?.status === 422) {
          try {
            await resumableUploads.remove(req.auth.sub, resumableUploadId);
          } catch (cleanupError) {
            console.error(`[tracks] Session infectée non nettoyée : ${resumableUploadId}`, cleanupError);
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
        if (!["public", "friends", "private"].includes(req.body.visibility)) {
          return res.status(400).json({ message: "Visibilité invalide" });
        }
        updates.visibility = req.body.visibility;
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
        if (["public", "friends"].includes(track.visibility)) {
          await recordSocialEvent({
            actorId: req.auth.sub,
            type: "track_added",
            resourceId: track.id,
            title: track.title,
            visibility: track.visibility,
          });
        }
      }
      return res.json(track.toPublic());
    } catch (error) {
      console.error(`[tracks] Erreur de mise à jour des métadonnées ${req.params.id}`, error);
      return next(error);
    }
  });

  async function playlistForMember(id, userId) {
    if (!mongoose.isValidObjectId(id)) return null;
    const playlist = await Playlist.findOne({
      _id: id,
      $or: [{ ownerId: userId }, { collaborators: userId, collaboration: { $in: ["invite", "open"] } }],
    });
    if (!playlist) return null;
    if (String(playlist.ownerId) !== String(userId) && await isBlockedByAnyone(playlist.ownerId, userId)) {
      return null;
    }
    return playlist;
  }

  async function readablePlaylistTracks(playlist, userId) {
    const tracks = await Track.find({ _id: { $in: playlist.trackIds } });
    const readable = new Map();
    for (const track of tracks) {
      if (await canReadTrack(track, userId)) {
        const { sharedWith, ...safeTrack } = track.toPublic();
        readable.set(String(track._id), safeTrack);
      }
    }
    return playlist.trackIds.map((id) => readable.get(String(id))).filter(Boolean);
  }

  /** Playlist lisible : la sienne, celle d'une collaboration, ou toute playlist publique. */
  async function playlistForReader(id, userId, select = "") {
    if (!mongoose.isValidObjectId(id)) return null;
    const query = Playlist.findOne({
      _id: id,
      $or: [
        { ownerId: userId },
        { collaborators: userId, collaboration: { $ne: "none" } },
        { visibility: "public" },
      ],
    });
    const playlist = await (select ? query.select(select) : query);
    if (!playlist) return null;
    if (String(playlist.ownerId) !== String(userId) && await isBlockedByAnyone(playlist.ownerId, userId)) {
      return null;
    }
    return playlist;
  }

  async function playlistForViewer(playlist, userId) {
    const result = playlist.toPublic();
    result.isOwner = String(playlist.ownerId) === String(userId);
    if (!result.isOwner) {
      result.isMember = (playlist.collaborators || []).some((id) => String(id) === String(userId));
      result.trackIds = (await readablePlaylistTracks(playlist, userId)).map((track) => track.id);
    }
    return result;
  }

  function parsePlaylistFields(body, { partial = false } = {}) {
    const fields = {};
    if (!partial || body?.name !== undefined) {
      const name = typeof body?.name === "string" ? body.name.trim() : "";
      if (!name || name.length > 60) return { error: "Le nom de la playlist doit contenir de 1 à 60 caractères" };
      fields.name = name;
    }
    if (body?.description !== undefined) {
      if (typeof body.description !== "string" || body.description.trim().length > 300) {
        return { error: "La description est limitée à 300 caractères" };
      }
      fields.description = body.description.trim();
    }
    return { fields };
  }

  app.get("/api/playlists/open", auth, async (req, res, next) => {
    try {
      const page = req.query.page === undefined ? 1 : Number(req.query.page);
      if (!Number.isSafeInteger(page) || page < 1 || page > 10000) {
        return res.status(400).json({ message: "Page invalide" });
      }
      const playlists = await Playlist.find({
        visibility: "public", collaboration: { $ne: "none" }, ownerId: { $ne: req.auth.sub },
        collaborators: { $ne: req.auth.sub },
      }).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * 50).limit(51);
      const results = [];
      for (const playlist of playlists.slice(0, 50)) {
        if (await isBlockedByAnyone(playlist.ownerId, req.auth.sub)) continue;
        const owner = await User.findById(playlist.ownerId).select("name");
        if (!owner) continue;
        results.push({ id: playlist.id, name: playlist.name, owner: { id: String(owner._id), name: owner.name } });
      }
      return res.json({ items: results, page, hasMore: playlists.length > 50 });
    } catch (error) {
      console.error("[playlists] Erreur de lecture des playlists ouvertes", error);
      return next(error);
    }
  });

  app.get("/api/playlists/invitations", auth, async (req, res, next) => {
    try {
      const playlists = await Playlist.find({ invitations: req.auth.sub, collaboration: { $ne: "none" } }).sort({ createdAt: -1 });
      const results = [];
      for (const playlist of playlists) {
        if (await isBlockedByAnyone(playlist.ownerId, req.auth.sub)) continue;
        const owner = await User.findById(playlist.ownerId).select("name");
        if (owner) results.push({ id: playlist.id, name: playlist.name, owner: { id: String(owner._id), name: owner.name } });
      }
      return res.json(results);
    } catch (error) {
      console.error("[playlists] Erreur de lecture des invitations", error);
      return next(error);
    }
  });

  app.get("/api/playlists", auth, async (req, res, next) => {
    try {
      const playlists = await Playlist.find({
        $or: [{ ownerId: req.auth.sub }, { collaborators: req.auth.sub, collaboration: { $in: ["invite", "open"] } }],
      }).sort({ createdAt: -1 });
      const results = [];
      for (const playlist of playlists) {
        if (String(playlist.ownerId) !== String(req.auth.sub) && await isBlockedByAnyone(playlist.ownerId, req.auth.sub)) continue;
        results.push(await playlistForViewer(playlist, req.auth.sub));
      }
      return res.json(results);
    } catch (error) {
      console.error("[playlists] Erreur de lecture", error);
      return next(error);
    }
  });

  app.post("/api/playlists", auth, uploadCover.single("cover"), async (req, res, next) => {
    try {
      const parsed = parsePlaylistFields(req.body);
      if (parsed.error) return res.status(400).json({ message: parsed.error });
      const type = req.body?.type ?? "personal";
      if (!["personal", "collaborative"].includes(type)) {
        return res.status(400).json({ message: "Type de playlist invalide : personal ou collaborative" });
      }
      const visibility = req.body?.visibility === "public" ? "public" : "private";
      const collaboration = type === "personal" ? "none" : visibility === "public" ? "open" : "invite";
      const cover = req.file ? validateCover(req.file.buffer, req.file.mimetype) : null;
      const playlist = await Playlist.create({
        ownerId: req.auth.sub, ...parsed.fields, visibility, collaboration,
        ...(cover ? { hasCover: true, coverImage: cover.buffer, coverMimeType: cover.mimeType } : {}),
      });
      if (visibility === "public") {
        await recordSocialEvent({
          actorId: req.auth.sub,
          type: "playlist_created",
          resourceId: playlist.id,
          title: playlist.name,
          visibility: "public",
        });
      }
      return res.status(201).json({ ...playlist.toPublic(), isOwner: true });
    } catch (error) {
      console.error("[playlists] Erreur de création", error);
      return next(error);
    }
  });

  app.put("/api/playlists/:id/collaboration", auth, async (req, res, next) => {
    try {
      const mode = req.body?.mode;
      if (!mongoose.isValidObjectId(req.params.id) || !["none", "invite", "open"].includes(mode)) {
        return res.status(400).json({ message: "Mode de collaboration invalide" });
      }
      const filter = { _id: req.params.id, ownerId: req.auth.sub };
      if (mode === "open") filter.visibility = "public";
      const update = { $set: { collaboration: mode, invitations: [] } };
      if (mode === "none") update.$set.collaborators = [];
      const playlist = await Playlist.findOneAndUpdate(filter, update, { new: true, runValidators: true });
      if (!playlist) return res.status(404).json({ message: "Playlist inconnue ou non publique" });
      return res.json(await playlistForViewer(playlist, req.auth.sub));
    } catch (error) {
      console.error("[playlists] Erreur de configuration de collaboration", error);
      return next(error);
    }
  });

  app.get("/api/playlists/:id/members", auth, async (req, res, next) => {
    try {
      const playlist = await playlistForReader(req.params.id, req.auth.sub);
      if (!playlist || playlist.collaboration === "none") return res.status(404).json({ message: "Playlist inconnue" });
      const isOwner = String(playlist.ownerId) === String(req.auth.sub);
      const memberIds = playlist.collaborators.map(String);
      const ids = [String(playlist.ownerId), ...memberIds, ...(isOwner ? playlist.invitations.map(String) : [])];
      const users = await User.find({ _id: { $in: ids } }).select("name hasProfileImage");
      const byId = new Map(users.map((user) => [String(user._id), user]));
      return res.json(ids.filter((id) => byId.has(id)).map((id) => ({
        id, name: byId.get(id).name, hasProfileImage: Boolean(byId.get(id).hasProfileImage),
        role: id === String(playlist.ownerId) ? "owner" : "member",
        status: id === String(playlist.ownerId) || memberIds.includes(id) ? "member" : "invited",
      })));
    } catch (error) {
      console.error("[playlists] Erreur de lecture des collaborateurs", error);
      return next(error);
    }
  });

  app.post("/api/playlists/:id/invitations", auth, async (req, res, next) => {
    try {
      const userId = req.body?.userId;
      if (!mongoose.isValidObjectId(req.params.id) || typeof userId !== "string" || !mongoose.isValidObjectId(userId) || userId.toLowerCase() === String(req.auth.sub).toLowerCase()) {
        return res.status(400).json({ message: "Utilisateur ou playlist invalide" });
      }
      const user = await User.findById(userId).select("_id");
      if (!user || await isBlockedByAnyone(userId, req.auth.sub)) return res.status(404).json({ message: "Utilisateur inconnu" });
      const friendship = await Friendship.exists({
        status: "accepted",
        $or: [
          { requesterId: req.auth.sub, recipientId: userId },
          { requesterId: userId, recipientId: req.auth.sub },
        ],
      });
      if (!friendship) return res.status(403).json({ message: "Vous ne pouvez inviter que vos amis" });
      const playlist = await Playlist.findOneAndUpdate(
        { _id: req.params.id, ownerId: req.auth.sub, collaboration: { $ne: "none" }, collaborators: { $ne: userId } },
        { $addToSet: { invitations: userId } }, { new: true },
      );
      if (!playlist) return res.status(404).json({ message: "Playlist inconnue ou invitation impossible" });
      return res.status(201).json({ invited: true });
    } catch (error) {
      console.error("[playlists] Erreur d'invitation", error);
      return next(error);
    }
  });

  app.delete("/api/playlists/:id/members/:userId", auth, async (req, res, next) => {
    try {
      if (!mongoose.isValidObjectId(req.params.id) || !mongoose.isValidObjectId(req.params.userId)) {
        return res.status(400).json({ message: "Identifiant invalide" });
      }
      const playlist = await Playlist.findOneAndUpdate(
        { _id: req.params.id, ownerId: req.auth.sub },
        { $pull: { collaborators: req.params.userId, invitations: req.params.userId } }, { new: true },
      );
      if (!playlist) return res.status(404).json({ message: "Playlist inconnue" });
      return res.status(204).end();
    } catch (error) {
      console.error("[playlists] Erreur de retrait d'un collaborateur", error);
      return next(error);
    }
  });

  app.post("/api/playlists/:id/join", auth, async (req, res, next) => {
    try {
      if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: "Playlist inconnue" });
      const playlist = await Playlist.findById(req.params.id);
      if (!playlist || String(playlist.ownerId) === String(req.auth.sub) || await isBlockedByAnyone(playlist.ownerId, req.auth.sub)) {
        return res.status(404).json({ message: "Playlist inconnue" });
      }
      const invited = playlist.collaboration !== "none" && playlist.invitations.some((id) => String(id) === String(req.auth.sub));
      const open = playlist.collaboration !== "none" && playlist.visibility === "public";
      if (!invited && !open) return res.status(404).json({ message: "Invitation ou playlist ouverte introuvable" });
      const condition = invited
        ? { collaboration: { $ne: "none" }, invitations: req.auth.sub }
        : { collaboration: { $ne: "none" }, visibility: "public" };
      const updated = await Playlist.findOneAndUpdate(
        { _id: req.params.id, ...condition },
        { $addToSet: { collaborators: req.auth.sub }, $pull: { invitations: req.auth.sub } },
        { new: true },
      );
      if (!updated) return res.status(404).json({ message: "Invitation ou playlist ouverte introuvable" });
      return res.json(await playlistForViewer(updated, req.auth.sub));
    } catch (error) {
      console.error("[playlists] Erreur pour rejoindre la playlist", error);
      return next(error);
    }
  });

  app.delete("/api/playlists/:id/membership", auth, async (req, res, next) => {
    try {
      if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: "Playlist inconnue" });
      const playlist = await Playlist.findOneAndUpdate(
        { _id: req.params.id, $or: [{ collaborators: req.auth.sub }, { invitations: req.auth.sub }] },
        { $pull: { collaborators: req.auth.sub, invitations: req.auth.sub } }, { new: true },
      );
      if (!playlist) return res.status(404).json({ message: "Playlist ou invitation inconnue" });
      return res.status(204).end();
    } catch (error) {
      console.error("[playlists] Erreur pour quitter la playlist", error);
      return next(error);
    }
  });

  app.get("/api/playlists/:id/content", auth, async (req, res, next) => {
    try {
      const playlist = await playlistForReader(req.params.id, req.auth.sub);
      if (!playlist) return res.status(404).json({ message: "Playlist inconnue" });
      return res.json(await readablePlaylistTracks(playlist, req.auth.sub));
    } catch (error) {
      console.error("[playlists] Erreur de lecture des pistes", error);
      return next(error);
    }
  });

  app.get("/api/playlists/:id/cover", auth, async (req, res, next) => {
    try {
      const playlist = await playlistForReader(req.params.id, req.auth.sub, "+coverImage +coverMimeType");
      if (!playlist?.coverImage || !playlist.coverMimeType) return res.status(404).json({ message: "Couverture introuvable" });
      res.type(playlist.coverMimeType).set("Cache-Control", "private, no-cache");
      return res.send(playlist.coverImage);
    } catch (error) {
      console.error(`[playlists] Erreur de lecture de la couverture ${req.params.id}`, error);
      return next(error);
    }
  });

  app.put("/api/playlists/:id/cover", auth, uploadCover.single("cover"), async (req, res, next) => {
    try {
      if (!req.file) return res.status(400).json({ message: "Image de couverture requise" });
      if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: "Playlist inconnue" });
      const cover = validateCover(req.file.buffer, req.file.mimetype);
      const playlist = await Playlist.findOneAndUpdate(
        { _id: req.params.id, ownerId: req.auth.sub },
        { $set: { hasCover: true, coverImage: cover.buffer, coverMimeType: cover.mimeType } },
        { new: true },
      );
      if (!playlist) return res.status(404).json({ message: "Playlist inconnue" });
      return res.json(await playlistForViewer(playlist, req.auth.sub));
    } catch (error) {
      console.error(`[playlists] Erreur de mise à jour de la couverture ${req.params.id}`, error);
      return next(error);
    }
  });

  app.delete("/api/playlists/:id/cover", auth, async (req, res, next) => {
    try {
      if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: "Playlist inconnue" });
      const playlist = await Playlist.findOneAndUpdate(
        { _id: req.params.id, ownerId: req.auth.sub },
        { $set: { hasCover: false }, $unset: { coverImage: 1, coverMimeType: 1 } },
        { new: true },
      );
      if (!playlist) return res.status(404).json({ message: "Playlist inconnue" });
      return res.json(await playlistForViewer(playlist, req.auth.sub));
    } catch (error) {
      console.error(`[playlists] Erreur de suppression de la couverture ${req.params.id}`, error);
      return next(error);
    }
  });

  app.put("/api/playlists/:id", auth, async (req, res, next) => {
    try {
      if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: "Playlist inconnue" });
      const parsed = parsePlaylistFields(req.body, { partial: true });
      if (parsed.error) return res.status(400).json({ message: parsed.error });
      if (!Object.keys(parsed.fields).length) return res.status(400).json({ message: "Aucune modification" });
      const playlist = await Playlist.findOneAndUpdate(
        { _id: req.params.id, ownerId: req.auth.sub }, { $set: parsed.fields }, { new: true, runValidators: true },
      );
      if (!playlist) return res.status(404).json({ message: "Playlist inconnue" });
      return res.json(await playlistForViewer(playlist, req.auth.sub));
    } catch (error) {
      console.error(`[playlists] Erreur de modification des informations ${req.params.id}`, error);
      return next(error);
    }
  });

  app.get("/api/playlists/:id/suggestions", auth, async (req, res, next) => {
    try {
      const playlist = await playlistForMember(req.params.id, req.auth.sub);
      if (!playlist) return res.status(404).json({ message: "Playlist inconnue" });
      const current = await readablePlaylistTracks(playlist, req.auth.sub);
      const genres = new Set(current.map((track) => track.genre.toLocaleLowerCase()).filter(Boolean));
      const keys = new Set(current.map((track) => track.key.toLocaleLowerCase()).filter(Boolean));
      const candidates = await Track.find({
        _id: { $nin: playlist.trackIds },
        $or: [{ ownerId: req.auth.sub }, { visibility: "public" }, { visibility: "friends" }, { sharedWith: req.auth.sub }],
      }).sort({ createdAt: -1 }).limit(200);
      const suggestions = [];
      for (const track of candidates) {
        if (!(await canReadTrack(track, req.auth.sub))) continue;
        const { sharedWith, ...safeTrack } = track.toPublic();
        const score = (genres.has((track.genre || "").toLocaleLowerCase()) ? 2 : 0) +
          (keys.has((track.key || "").toLocaleLowerCase()) ? 1 : 0);
        suggestions.push({ track: safeTrack, score });
      }
      suggestions.sort((a, b) => b.score - a.score);
      return res.json(suggestions.slice(0, 10).map((item) => item.track));
    } catch (error) {
      console.error("[playlists] Erreur de suggestions", error);
      return next(error);
    }
  });

  app.put("/api/playlists/:id/tracks", auth, async (req, res, next) => {
    try {
      const { trackId, action } = req.body || {};
      if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: "Playlist inconnue" });
      if (typeof trackId !== "string" || !["add", "remove"].includes(action)) {
        return res.status(400).json({ message: "Piste ou action invalide" });
      }
      if (!mongoose.isValidObjectId(trackId)) {
        return res.status(400).json({ message: "Identifiant de piste invalide" });
      }
      if (action === "add") {
        const track = await Track.findById(trackId);
        if (!track || !(await canReadTrack(track, req.auth.sub))) {
          return res.status(404).json({ message: "Piste inconnue" });
        }
      }
      const update = action === "add"
        ? { $addToSet: { trackIds: trackId } }
        : { $pull: { trackIds: trackId } };
      let playlist = await Playlist.findOneAndUpdate(
        { _id: req.params.id, ownerId: req.auth.sub },
        update,
        { new: true, runValidators: true },
      );
      if (!playlist && action === "add") {
        const memberPlaylist = await playlistForMember(req.params.id, req.auth.sub);
        if (memberPlaylist && String(memberPlaylist.ownerId) !== String(req.auth.sub)) {
          playlist = await Playlist.findOneAndUpdate(
            { _id: req.params.id, collaborators: req.auth.sub, collaboration: { $in: ["invite", "open"] } },
            update,
            { new: true, runValidators: true },
          );
        }
      }
      if (!playlist) return res.status(404).json({ message: "Playlist inconnue" });
      if (action === "add" && playlist.visibility === "public") {
        const track = await Track.findById(trackId).select("title visibility");
        if (track?.visibility === "public") {
          await recordSocialEvent({
            actorId: req.auth.sub,
            type: "playlist_track_added",
            resourceId: playlist.id,
            title: `${playlist.name} · ${track.title}`,
            visibility: "public",
          });
        }
      }
      return res.json(await playlistForViewer(playlist, req.auth.sub));
    } catch (error) {
      console.error(`[playlists] Erreur de modification ${req.params.id}`, error);
      return next(error);
    }
  });

  app.put("/api/playlists/:id/visibility", auth, async (req, res, next) => {
    try {
      const visibility = req.body?.visibility;
      if (!["public", "private"].includes(visibility)) {
        return res.status(400).json({ message: "Visibilité de playlist invalide" });
      }
      if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: "Playlist inconnue" });
      let playlist;
      if (visibility === "private") {
        playlist = await Playlist.findOneAndUpdate(
          { _id: req.params.id, ownerId: req.auth.sub, collaboration: "open" },
          { $set: { visibility, collaboration: "invite" } },
          { new: true, runValidators: true },
        );
      }
      if (!playlist) {
        const filter = { _id: req.params.id, ownerId: req.auth.sub };
        if (visibility === "private") filter.collaboration = { $ne: "open" };
        playlist = await Playlist.findOneAndUpdate(filter, { $set: { visibility } }, { new: true, runValidators: true });
      }
      if (!playlist) return res.status(404).json({ message: "Playlist inconnue" });
      if (visibility === "public") {
        await recordSocialEvent({
          actorId: req.auth.sub,
          type: "playlist_created",
          resourceId: playlist.id,
          title: playlist.name,
          visibility: "public",
        });
      }
      return res.json(await playlistForViewer(playlist, req.auth.sub));
    } catch (error) {
      console.error(`[playlists] Erreur de visibilité ${req.params.id}`, error);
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

  app.post("/api/history/:trackId", auth, async (req, res, next) => {
    try {
      if (!mongoose.isValidObjectId(req.params.trackId)) {
        return res.status(404).json({ message: "Piste inconnue" });
      }
      const track = await Track.findById(req.params.trackId).select("ownerId visibility sharedWith");
      if (!track || !(await canReadTrack(track, req.auth.sub))) {
        return res.status(404).json({ message: "Piste inconnue" });
      }
      const history = await ListeningHistory.findOne({ userId: req.auth.sub, trackId: track._id });
      const event = await ListeningEvent.create({ userId: req.auth.sub, trackId: track._id });
      return res.json({
        id: String(event._id),
        trackId: String(track._id),
        positionMs: history?.positionMs ?? 0,
        lastPlayedAt: event.playedAt,
      });
    } catch (error) {
      console.error(`[history] Erreur de démarrage d'écoute ${req.params.trackId}`, error);
      return next(error);
    }
  });

  app.get("/api/history/:trackId/position", auth, async (req, res, next) => {
    try {
      if (!mongoose.isValidObjectId(req.params.trackId)) {
        return res.status(404).json({ message: "Piste inconnue" });
      }
      const track = await Track.findById(req.params.trackId).select("ownerId visibility sharedWith");
      if (!track || !(await canReadTrack(track, req.auth.sub))) {
        return res.status(404).json({ message: "Piste inconnue" });
      }
      const history = await ListeningHistory.findOne({ userId: req.auth.sub, trackId: track._id });
      return res.json({ positionMs: history?.positionMs ?? 0 });
    } catch (error) {
      console.error(`[history] Erreur de lecture de position ${req.params.trackId}`, error);
      return next(error);
    }
  });

  app.put("/api/history/:trackId/position", auth, async (req, res, next) => {
    try {
      if (!mongoose.isValidObjectId(req.params.trackId)) {
        return res.status(404).json({ message: "Piste inconnue" });
      }
      const positionMs = req.body?.positionMs;
      if (!Number.isInteger(positionMs) || positionMs < 0 || positionMs > 86400000) {
        return res.status(400).json({ message: "Position d'écoute invalide" });
      }
      const track = await Track.findById(req.params.trackId).select("ownerId visibility sharedWith");
      if (!track || !(await canReadTrack(track, req.auth.sub))) {
        return res.status(404).json({ message: "Piste inconnue" });
      }
      const filter = { userId: req.auth.sub, trackId: track._id };
      let history;
      try {
        history = await ListeningHistory.findOneAndUpdate(filter, {
          $set: { positionMs },
          $setOnInsert: {
            userId: req.auth.sub,
            trackId: track._id,
            playCount: 0,
            lastPlayedAt: new Date(),
          },
        }, {
          new: true,
          upsert: true,
          runValidators: true,
          setDefaultsOnInsert: false,
        });
      } catch (error) {
        if (error?.code !== 11000) throw error;
        history = await ListeningHistory.findOneAndUpdate(filter, {
          $set: { positionMs },
        }, { new: true, runValidators: true });
      }
      return res.json(history.toPublic());
    } catch (error) {
      console.error(`[history] Erreur d'enregistrement de position ${req.params.trackId}`, error);
      return next(error);
    }
  });

  app.get("/api/history", auth, async (req, res, next) => {
    try {
      const page = Number(req.query.page ?? 1);
      const limit = Number(req.query.limit ?? 20);
      if (!Number.isSafeInteger(page) || page < 1 || !Number.isInteger(limit) || limit < 1 || limit > 50) {
        return res.status(400).json({ message: "Pagination invalide" });
      }
      const [history, events] = await Promise.all([
        ListeningHistory.find({ userId: req.auth.sub }).lean(),
        ListeningEvent.find({ userId: req.auth.sub }).lean(),
      ]);
      const trackIds = [...new Set([...history, ...events].map((entry) => String(entry.trackId)))];
      const tracks = trackIds.length
        ? await Track.find({ _id: { $in: trackIds } })
          .select("-storedName")
          .lean()
        : [];
      const tracksById = new Map(tracks.map((track) => [String(track._id), track]));
      const accessibleIds = new Set();
      for (const track of tracks) {
        if (await canReadTrack(track, req.auth.sub)) accessibleIds.add(String(track._id));
      }
      const positions = new Map(history.map((entry) => [String(entry.trackId), entry.positionMs]));
      const groups = [
        ...events.filter((entry) => accessibleIds.has(String(entry.trackId))).map((entry) => ({
          trackId: String(entry.trackId), id: String(entry._id), count: 1,
          playedAt: entry.playedAt, legacy: false,
        })),
        ...history.filter((entry) => entry.playCount > 0 && accessibleIds.has(String(entry.trackId))).map((entry) => ({
          trackId: String(entry.trackId), id: String(entry._id), count: entry.playCount,
          playedAt: entry.lastPlayedAt, legacy: true,
        })),
      ].sort((a, b) => new Date(b.playedAt) - new Date(a.playedAt) || b.id.localeCompare(a.id));
      const total = groups.reduce((sum, group) => sum + group.count, 0);
      const offset = (page - 1) * limit;
      const items = [];
      let index = 0;
      for (const group of groups) {
        const start = Math.max(0, offset - index);
        const end = Math.min(group.count, offset + limit - index);
        for (let i = start; i < end; i++) {
          items.push({
            id: group.legacy ? `legacy:${group.trackId}:${i}` : group.id,
            legacy: group.legacy,
            playedAt: group.legacy ? null : group.playedAt,
            positionMs: positions.get(group.trackId) ?? 0,
            track: tracksById.get(group.trackId),
          });
        }
        index += group.count;
        if (index >= offset + limit) break;
      }
      const ownerIds = [...new Set(items.map(({ track }) => String(track.ownerId)))];
      const owners = ownerIds.length
        ? await User.find({ _id: { $in: ownerIds } }).select("name hasProfileImage").lean()
        : [];
      const ownersById = new Map(owners.map((owner) => [String(owner._id), owner]));
      return res.json({
        items: items.map(({ id, legacy, playedAt, positionMs, track }) => ({
          id,
          legacy,
          playedAt,
          track: {
            ...Track.hydrate(track).toPublic(),
            author: {
              id: String(track.ownerId),
              name: ownersById.get(String(track.ownerId))?.name || "Utilisateur",
              hasProfileImage: Boolean(ownersById.get(String(track.ownerId))?.hasProfileImage),
            },
          },
          positionMs,
        })),
        page,
        limit,
        total,
        pages: Math.max(1, Math.ceil(total / limit)),
      });
    } catch (error) {
      console.error("[history] Erreur de lecture de l'historique", error);
      return next(error);
    }
  });

  app.delete("/api/history", auth, async (req, res, next) => {
    try {
      await Promise.all([
        ListeningHistory.deleteMany({ userId: req.auth.sub }),
        ListeningEvent.deleteMany({ userId: req.auth.sub }),
      ]);
      return res.status(204).end();
    } catch (error) {
      console.error("[history] Erreur de suppression de l'historique", error);
      return next(error);
    }
  });

  app.delete("/api/history/entries/:id", auth, async (req, res, next) => {
    try {
      if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: "Écoute inconnue" });
      const result = await ListeningEvent.deleteOne({ _id: req.params.id, userId: req.auth.sub });
      if (!result.deletedCount) return res.status(404).json({ message: "Écoute inconnue" });
      return res.status(204).end();
    } catch (error) {
      console.error(`[history] Erreur de suppression de l'écoute ${req.params.id}`, error);
      return next(error);
    }
  });

  app.delete("/api/history/legacy/:trackId", auth, async (req, res, next) => {
    try {
      if (!mongoose.isValidObjectId(req.params.trackId)) return res.status(404).json({ message: "Écoute inconnue" });
      const result = await ListeningHistory.updateOne(
        { userId: req.auth.sub, trackId: req.params.trackId, playCount: { $gt: 0 } },
        { $inc: { playCount: -1 } },
      );
      if (!result.modifiedCount) return res.status(404).json({ message: "Écoute inconnue" });
      return res.status(204).end();
    } catch (error) {
      console.error(`[history] Erreur de suppression d'une ancienne écoute ${req.params.trackId}`, error);
      return next(error);
    }
  });

  app.delete("/api/history/:trackId", auth, async (req, res, next) => {
    try {
      if (!mongoose.isValidObjectId(req.params.trackId)) {
        return res.status(404).json({ message: "Piste inconnue" });
      }
      await Promise.all([
        ListeningHistory.deleteOne({ userId: req.auth.sub, trackId: req.params.trackId }),
        ListeningEvent.deleteMany({ userId: req.auth.sub, trackId: req.params.trackId }),
      ]);
      return res.status(204).end();
    } catch (error) {
      console.error(`[history] Erreur de suppression de l'entrée ${req.params.trackId}`, error);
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

      const items = [];
      for (const fav of favorites) {
        const track = fav.trackId;
        if (!track || !(await canReadTrack(track, req.auth.sub))) continue;
        items.push({
          id: String(track._id),
          ownerId: String(track.ownerId),
          isOwnedByViewer: String(track.ownerId) === String(req.auth.sub),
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
          createdAt: track.createdAt,
          favoritedAt: fav.createdAt,
          favoriteVisibility: fav.visibility || "private",
          visibility: track.visibility || "private",
          publishedAt: track.publishedAt ?? null,
          hasCover: Boolean(track.hasCover),
        });
      }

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
        .populate("trackId")
        .lean();
      const trackIds = [];
      for (const favorite of favorites) {
        if (favorite.trackId && await canReadTrack(favorite.trackId, req.auth.sub)) {
          trackIds.push(String(favorite.trackId._id));
        }
      }
      return res.json(trackIds);
    } catch (error) {
      console.error("[favorites] Erreur de lecture des IDs de favoris", error);
      return next(error);
    }
  });

  app.put("/api/favorites/:trackId/visibility", auth, async (req, res, next) => {
    try {
      const { visibility } = req.body || {};
      if (!mongoose.isValidObjectId(req.params.trackId)) {
        return res.status(404).json({ message: "Favori introuvable" });
      }
      if (!["public", "private"].includes(visibility)) {
        return res.status(400).json({ message: "Visibilité du favori invalide" });
      }
      const favorite = await Favorite.findOneAndUpdate(
        { userId: req.auth.sub, trackId: req.params.trackId },
        { $set: { visibility } },
        { new: true, runValidators: true },
      );
      if (!favorite) return res.status(404).json({ message: "Favori introuvable" });
      if (visibility === "public") {
        const track = await Track.findById(req.params.trackId).select("title");
        if (track) {
          await recordSocialEvent({
            actorId: req.auth.sub,
            type: "track_favorited",
            resourceId: req.params.trackId,
            title: track.title,
            visibility: "public",
          });
        }
      }
      res.json(favorite.toPublic());
    } catch (error) {
      console.error("[favorites] Erreur de visibilité", error);
      next(error);
    }
  });

  /** Ajoute une piste aux favoris de l'utilisateur connecté. */
  async function handleAddFavorite(req, res, next) {
    try {
      const trackId = req.params.trackId || req.body?.trackId;
      if (!trackId || !mongoose.isValidObjectId(trackId)) {
        return res.status(400).json({ message: "Identifiant de piste invalide" });
      }

      // Les favoris doivent respecter les mêmes droits que l'écoute.
      const track = await Track.findById(trackId);
      if (!(await canReadTrack(track, req.auth.sub))) {
        return res.status(404).json({ message: "Piste inconnue" });
      }

      const alreadyFavorited = await Favorite.exists({
        userId: req.auth.sub,
        trackId,
      });
      const favorite = await Favorite.findOneAndUpdate(
        { userId: req.auth.sub, trackId },
        { $setOnInsert: { userId: req.auth.sub, trackId } },
        { upsert: true, new: true, setDefaultsOnInsert: true },
      );

      if (!alreadyFavorited && String(track.ownerId) !== String(req.auth.sub)) {
        await Notification.create({
          recipientId: track.ownerId,
          actorId: req.auth.sub,
          type: "track_favorited",
          resourceId: String(trackId),
          message: `a ajouté votre piste « ${track.title} » à ses favoris`,
        });
      }
      if (!alreadyFavorited && favorite.visibility === "public") {
        await recordSocialEvent({
          actorId: req.auth.sub,
          type: "track_favorited",
          resourceId: String(trackId),
          title: track.title,
          visibility: "public",
        });
      }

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

  app.get("/api/tracks/search", auth, async (req, res, next) => {
    try {
      const query = String(req.query.q || "").trim();
      if (query.length > 80) return res.status(400).json({ message: "Recherche invalide" });
      const bpm = req.query.bpm === undefined ? null : Number(req.query.bpm);
      const key = String(req.query.key || "").trim();
      const genre = String(req.query.genre || "").trim();

      const friends = await Friendship.find({
        requesterId: req.auth.sub,
        status: "accepted",
      }).lean();
      const friendIds = friends.map((relation) => relation.recipientId);

      const blocked = await Block.find({
        $or: [{ blockerId: req.auth.sub }, { blockedId: req.auth.sub }],
      }).lean();
      const blockedIds = new Set(blocked.map((relation) =>
        String(relation.blockerId) === String(req.auth.sub)
          ? String(relation.blockedId)
          : String(relation.blockerId),
      ));

      const tracks = await Track.find({
        $and: [
          {
            $or: [
              { visibility: "public" },
              { visibility: "friends", ownerId: { $in: friendIds } },
              { visibility: "private", sharedWith: req.auth.sub },
            ],
          },
          query ? { $or: [
            { title: { $regex: query, $options: "i" } },
            { genre: { $regex: query, $options: "i" } },
            { key: { $regex: query, $options: "i" } },
          ] } : {},
          bpm !== null && Number.isFinite(bpm) ? { bpm } : {},
          key ? { key: { $regex: key, $options: "i" } } : {},
          genre ? { genre: { $regex: genre, $options: "i" } } : {},
        ],
      }).sort({ createdAt: -1 }).limit(50).select("-storedName").lean();

      res.json(tracks
        .filter((track) => !blockedIds.has(String(track.ownerId)))
        .map((track) => ({
          ...track,
          id: String(track._id),
          bpm: track.bpm ?? null,
          key: track.key || "",
          tuning: track.tuning || "",
          genre: track.genre || "",
          level: track.level || "",
          waveform: track.waveform || [],
          visibility: track.visibility || "private",
          sharedWith: undefined,
          _id: undefined,
        })));
    } catch (error) {
      console.error("[tracks] Erreur de recherche globale", error);
      next(error);
    }
  });

  app.post("/api/tracks/:id/share/:userId", auth, async (req, res, next) => {
    try {
      const track = await Track.findOne({ _id: req.params.id, ownerId: req.auth.sub });
      if (!track) return res.status(404).json({ message: "Piste inconnue" });
      if (String(req.params.userId) === String(req.auth.sub)) {
        return res.status(400).json({ message: "Vous ne pouvez pas partager avec vous-même" });
      }
      if (!mongoose.isValidObjectId(req.params.userId)) {
        return res.status(404).json({ message: "Utilisateur inconnu" });
      }
      if (!(await User.exists({ _id: req.params.userId }))) {
        return res.status(404).json({ message: "Utilisateur inconnu" });
      }
      if (await isBlockedByAnyone(req.auth.sub, req.params.userId)) {
        return res.status(404).json({ message: "Utilisateur inconnu" });
      }
      if (!(track.sharedWith || []).some((id) => String(id) === String(req.params.userId))) {
        track.sharedWith = [...(track.sharedWith || []), req.params.userId];
        await track.save();
      }
      res.status(201).json(track.toPublic());
    } catch (error) {
      console.error("[tracks] Erreur de partage", error);
      next(error);
    }
  });

  app.delete("/api/tracks/:id/share/:userId", auth, async (req, res, next) => {
    try {
      const track = await Track.findOne({ _id: req.params.id, ownerId: req.auth.sub });
      if (!track) return res.status(404).json({ message: "Piste inconnue" });
      const before = (track.sharedWith || []).length;
      track.sharedWith = (track.sharedWith || [])
        .filter((id) => String(id) !== String(req.params.userId));
      if (track.sharedWith.length === before) {
        return res.status(404).json({ message: "Partage introuvable" });
      }
      await track.save();
      res.status(204).end();
    } catch (error) {
      console.error("[tracks] Erreur de révocation", error);
      next(error);
    }
  });

  app.get("/api/tracks/:id/access", auth, async (req, res, next) => {
    try {
      const track = await Track.findOne({ _id: req.params.id, ownerId: req.auth.sub });
      if (!track) return res.status(404).json({ message: "Piste inconnue" });
      const users = await User.find({ _id: { $in: track.sharedWith || [] } }).lean();
      res.json(users.map((user) => ({
        id: String(user._id),
        name: user.name,
        hasProfileImage: Boolean(user.hasProfileImage),
      })));
    } catch (error) {
      console.error("[tracks] Erreur des personnes autorisées", error);
      next(error);
    }
  });

  /** Envoie le contenu binaire d'une piste après vérification des droits. */
  app.get("/api/tracks/:id/audio", auth, async (req, res, next) => {
    try {
      if (!mongoose.isValidObjectId(req.params.id)) {
        return res.status(404).json({ message: "Piste inconnue" });
      }
      let track = await Track.findOne({
        _id: req.params.id,
        ownerId: req.auth.sub,
      }).select("+storedName +audioFileId");
      if (track && !track.ownerId) track.ownerId = req.auth.sub;

      if (!track && mongoose.isValidObjectId(req.params.id)) {
        track = await Track.findById(req.params.id).select("+storedName +audioFileId");
      }

      if (!track || !(await canReadTrack(track, req.auth.sub))) {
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

  async function cleanupTrackReferences(trackId) {
    if (mongoose.connection.readyState !== 1) return;
    try {
      await Promise.all([
        Favorite.deleteMany({ trackId }),
        LibraryEntry.deleteMany({ trackId }),
        ListeningHistory.deleteMany({ trackId }),
        ListeningEvent.deleteMany({ trackId }),
        Playlist.updateMany({}, { $pull: { trackIds: trackId } }),
      ]);
    } catch (error) {
      console.warn(`[tracks] Références de la piste ${trackId} non entièrement nettoyées`, error);
    }
  }

  /** Pochette d'un morceau : visible aux personnes autorisées à lire la piste. */
  app.get("/api/tracks/:id/cover", auth, async (req, res, next) => {
    try {
      if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: "Pochette introuvable" });
      const track = await Track.findById(req.params.id).select("+coverImage +coverMimeType");
      if (!track || !(await canReadTrack(track, req.auth.sub)) || !track.coverImage || !track.coverMimeType) {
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
        await cleanupTrackReferences(track._id);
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

      await cleanupTrackReferences(track._id);
      console.log(`[tracks] Piste et fichier audio supprimés : ${track.id}`);
      res.status(204).end();
    } catch (error) {
      console.error("[tracks] Erreur de suppression", error);
      next(error);
    }
  });

  // Studio multipiste : projets privés et imports MP3 (voir studio-routes.js).
  registerStudioRoutes(app, { auth, storage, resumableUploads });
  registerResumableUploadRoutes(app, { auth, service: resumableUploads });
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
    if ([400, 404, 409, 413, 422, 503].includes(error?.status)) {
      return res.status(error.status).json({ message: error.message });
    }
    if (error?.name === "CastError") {
      return res.status(404).json({ message: "Ressource inconnue" });
    }

    next(error);
  });

  return app;
}
