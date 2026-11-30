import mongoose from "mongoose";
import { Track } from "./models/Track.js";
import { User } from "./models/User.js";
import { Favorite } from "./models/Favorite.js";
import { StudioProject } from "./models/StudioProject.js";
import { StudioUpload } from "./models/StudioUpload.js";
import { StudioFavorite } from "./models/StudioFavorite.js";
import { Playlist } from "./models/Playlist.js";
import { getAudioBucket } from "./audio-storage.js";

/*
 * Page Découvrir : pistes et créations du studio publiques.
 *
 * Flux : route -> auth -> validation des paramètres -> requêtes Mongoose
 *   filtrées sur `visibility: "public"` -> comptage des favoris -> tri -> JSON.
 *
 * Les contenus privés sont exclus dans la requête MongoDB elle-même : ils ne
 * sont jamais chargés, quel que soit leur nombre de favoris.
 */

const DEFAULT_LIMIT = 12;
const MAX_LIMIT = 50;
const MAX_PAGE = 1000000;

function badRequest(message) {
  const error = new Error(message);
  error.status = 400;
  return error;
}

/** Échappe une saisie utilisateur avant de l'utiliser dans une expression régulière MongoDB. */
export function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const ACCENT_GROUPS = {
  a: "aàáâãäå",
  c: "cç",
  e: "eèéêë",
  i: "iìíîï",
  n: "nñ",
  o: "oòóôõö",
  u: "uùúûü",
  y: "yýÿ",
};

/** Produit une expression régulière sûre qui considère les lettres accentuées comme leur base. */
export function accentInsensitivePattern(value) {
  return [...value].map((character) => {
    const base = character.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    const group = ACCENT_GROUPS[base];
    return group ? `[${group}]` : escapeRegex(base);
  }).join("");
}

/** Valide `type`, `sort`, `q`, `page` et `limit` de GET /api/discover. */
export function parseDiscoverQuery(query = {}) {
  const type = query.type ?? "all";
  const sort = query.sort ?? "recent";
  if (!["all", "mp3", "studio", "playlist", "collaborative"].includes(type)) throw badRequest("Filtre invalide : all, mp3, studio, playlist ou collaborative");
  if (!["popular", "recent"].includes(sort)) throw badRequest("Tri invalide : popular ou recent");
  if (query.q !== undefined && typeof query.q !== "string") throw badRequest("Recherche invalide");
  const q = (query.q ?? "").trim();
  if (q.length > 80) throw badRequest("La recherche est limitée à 80 caractères");
  const limit = query.limit === undefined ? DEFAULT_LIMIT : Number(query.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
    throw badRequest(`La limite doit être un entier entre 1 et ${MAX_LIMIT}`);
  }
  const page = query.page === undefined ? 1 : Number(query.page);
  if (!Number.isInteger(page) || page < 1 || page > MAX_PAGE) {
    throw badRequest(`La page doit être un entier entre 1 et ${MAX_PAGE}`);
  }
  return { type, sort, q, page, limit };
}

function publishedTime(item) {
  return new Date(item.publishedAt ?? item.createdAt ?? 0).getTime();
}

/**
 * Classe les contenus.
 * - popular : nombre de favoris décroissant, puis publication la plus récente ;
 * - recent : publication la plus récente d'abord.
 * Le titre départage les égalités pour un ordre stable.
 */
export function sortDiscoverItems(items, sort) {
  return [...items].sort((a, b) => {
    if (sort === "popular" && b.favoriteCount !== a.favoriteCount) return b.favoriteCount - a.favoriteCount;
    const byDate = publishedTime(b) - publishedTime(a);
    if (byDate !== 0) return byDate;
    return a.title.localeCompare(b.title, "fr");
  });
}

export function formatLabel(mimeType = "") {
  if (mimeType.includes("mpeg")) return "MP3";
  if (mimeType.includes("wav")) return "WAV";
  if (mimeType.includes("ogg")) return "OGG";
  if (mimeType.includes("mp4") || mimeType.includes("m4a")) return "M4A";
  return mimeType.replace("audio/", "").toUpperCase();
}

/** Compte les favoris par identifiant (une seule requête d'agrégation). */
async function countFavorites(Model, field, ids) {
  if (!ids.length) return new Map();
  const rows = await Model.aggregate([
    { $match: { [field]: { $in: ids } } },
    { $group: { _id: `$${field}`, count: { $sum: 1 } } },
  ]);
  return new Map(rows.map((row) => [String(row._id), row.count]));
}

async function favoritesOf(Model, field, userId, ids) {
  if (!ids.length) return new Set();
  const rows = await Model.find({ userId, [field]: { $in: ids } }).select(field).lean();
  return new Set(rows.map((row) => String(row[field])));
}

async function creatorNames(ownerIds) {
  const unique = [...new Set(ownerIds.map(String))];
  if (!unique.length) return new Map();
  const users = await User.find({ _id: { $in: unique } }).select("name").lean();
  return new Map(users.map((user) => [String(user._id), user.name]));
}

/** Transforme pistes et projets publics en éléments homogènes pour l'interface. */
async function buildItems({ tracks, projects, playlists = [] }, userId) {
  const trackIds = tracks.map((track) => track._id);
  const projectIds = projects.map((project) => project._id);
  const [trackCounts, projectCounts, trackFavorites, projectFavorites, names] = await Promise.all([
    countFavorites(Favorite, "trackId", trackIds),
    countFavorites(StudioFavorite, "projectId", projectIds),
    favoritesOf(Favorite, "trackId", userId, trackIds),
    favoritesOf(StudioFavorite, "projectId", userId, projectIds),
    creatorNames([...tracks, ...projects, ...playlists].map((item) => item.ownerId)),
  ]);

  const creator = (ownerId) => ({
    id: String(ownerId),
    name: names.get(String(ownerId)) ?? "Utilisateur",
  });

  return [
    ...playlists.map((playlist) => {
      const collaborative = (playlist.collaboration ?? "none") !== "none";
      return {
        kind: "playlist",
        id: String(playlist._id),
        title: playlist.name,
        creator: creator(playlist.ownerId),
        format: collaborative ? "Collaborative" : "Playlist",
        mimeType: null,
        hasCover: Boolean(playlist.hasCover),
        trackCount: playlist.trackIds?.length ?? 0,
        favoriteCount: 0,
        isFavorite: false,
        isOwn: String(playlist.ownerId) === String(userId),
        publishedAt: playlist.createdAt,
        createdAt: playlist.createdAt,
        description: playlist.description ?? "",
        collaborative,
        memberCount: collaborative ? 1 + (playlist.collaborators?.length ?? 0) : 1,
        isMember: (playlist.collaborators ?? []).some((id) => String(id) === String(userId)),
      };
    }),
    ...tracks.map((track) => ({
      kind: "track",
      id: String(track._id),
      title: track.title,
      creator: creator(track.ownerId),
      format: formatLabel(track.mimeType),
      mimeType: track.mimeType,
      hasCover: Boolean(track.hasCover),
      trackCount: null,
      favoriteCount: trackCounts.get(String(track._id)) ?? 0,
      isFavorite: trackFavorites.has(String(track._id)),
      isOwn: String(track.ownerId) === String(userId),
      publishedAt: track.publishedAt ?? track.createdAt,
      createdAt: track.createdAt,
    })),
    ...projects.map((project) => ({
      kind: "studio",
      id: String(project._id),
      title: project.name,
      creator: creator(project.ownerId),
      format: "Studio",
      mimeType: null,
      hasCover: false,
      trackCount: project.tracks?.length ?? 0,
      favoriteCount: projectCounts.get(String(project._id)) ?? 0,
      isFavorite: projectFavorites.has(String(project._id)),
      isOwn: String(project.ownerId) === String(userId),
      publishedAt: project.publishedAt ?? project.updatedAt,
      createdAt: project.createdAt,
    })),
  ];
}

function hideSmallFavoriteCounts(items) {
  return items.map((item) => ({
    ...item,
    favoriteCount: item.favoriteCount >= 5 ? item.favoriteCount : null,
  }));
}

/** Filtre MongoDB des projets publics réellement écoutables (au moins une piste). */
const PUBLIC_PROJECT = { visibility: "public", "tracks.0": { $exists: true } };

/** Projet lisible par l'utilisateur : le sien, ou un projet public non vide. */
async function findReadableProject(projectId, userId) {
  if (!mongoose.isValidObjectId(projectId)) return null;
  return StudioProject.findOne({
    _id: projectId,
    $or: [{ ownerId: userId }, PUBLIC_PROJECT],
  });
}

export function registerDiscoverRoutes(app, { auth }) {
  /**
   * Contenus publics de tous les utilisateurs.
   * Paramètres : type=all|mp3|studio, sort=popular|recent, q (titre ou artiste), limit (1–50).
   */
  app.get("/api/discover", auth, async (req, res, next) => {
    try {
      const { type, sort, q, page, limit } = parseDiscoverQuery(req.query);
      console.log(`[discover] type=${type} sort=${sort} q="${q}" page=${page} limit=${limit} user=${req.auth.sub}`);

      let textFilter = {};
      let projectTextFilter = {};
      let playlistTextFilter = {};
      if (q) {
        const pattern = new RegExp(accentInsensitivePattern(q), "i");
        const creators = await User.find({ name: pattern }).select("_id").lean();
        const creatorIds = creators.map((user) => user._id);
        textFilter = { $or: [{ title: pattern }, { ownerId: { $in: creatorIds } }] };
        projectTextFilter = { $or: [{ name: pattern }, { ownerId: { $in: creatorIds } }] };
        playlistTextFilter = projectTextFilter;
      }

      const [tracks, projects, playlists] = await Promise.all([
        type === "studio" || type === "playlist" || type === "collaborative"
          ? []
          : Track.find({ visibility: "public", ...textFilter })
            .select("title ownerId mimeType hasCover publishedAt createdAt")
            .sort({ publishedAt: -1, createdAt: -1 })
            .lean(),
        type === "mp3" || type === "playlist" || type === "collaborative"
          ? []
          : StudioProject.find({ ...PUBLIC_PROJECT, ...projectTextFilter })
            .select("name ownerId tracks.clipId publishedAt createdAt updatedAt")
            .sort({ publishedAt: -1, createdAt: -1 })
            .lean(),
        type === "mp3" || type === "studio"
          ? []
          : Playlist.find({
            visibility: "public",
            // Les playlists collaboratives ont leur propre section et ne sont pas mélangées aux autres contenus.
            collaboration: type === "collaborative" ? { $nin: ["none", null] } : { $in: ["none", null] },
            ...playlistTextFilter,
          })
            .select("name description hasCover ownerId trackIds collaboration collaborators createdAt")
            .sort({ createdAt: -1 })
            .lean(),
      ]);

      const items = sortDiscoverItems(await buildItems({ tracks, projects, playlists }, req.auth.sub), sort);
      console.log(`[discover] ${Math.min(limit, items.length)} élément(s) envoyé(s) sur ${items.length}`);
      return res.json({
        items: hideSmallFavoriteCounts(items.slice((page - 1) * limit, page * limit)),
        page,
        limit,
        total: items.length,
        pages: Math.max(1, Math.ceil(items.length / limit)),
      });
    } catch (error) {
      console.error("[discover] Erreur de lecture des contenus publics", error);
      return next(error);
    }
  });

  /** Réglages d'une création publique (ou de la sienne) pour calculer son mix dans le navigateur. */
  app.get("/api/discover/studio/:id", auth, async (req, res, next) => {
    try {
      const project = await findReadableProject(req.params.id, req.auth.sub);
      if (!project) return res.status(404).json({ message: "Création inconnue" });
      const full = project.toFull();
      // Les identifiants internes des sources ne sont pas nécessaires pour écouter.
      full.tracks = full.tracks.map(({ libraryTrackId: _l, uploadId: _u, ...clip }) => clip);
      return res.json(full);
    } catch (error) {
      console.error(`[discover] Erreur de lecture de la création ${req.params.id}`, error);
      return next(error);
    }
  });

  /**
   * Son d'une piste d'une création publique. La source doit appartenir au
   * créateur (bibliothèque ou import studio) ou être une piste publique : une
   * piste privée d'un autre utilisateur n'est jamais diffusée.
   */
  app.get("/api/discover/studio/:id/clips/:clipId/audio", auth, async (req, res, next) => {
    try {
      const project = await findReadableProject(req.params.id, req.auth.sub);
      const clip = project?.tracks.find((item) => item.clipId === req.params.clipId);
      if (!project || !clip) return res.status(404).json({ message: "Son inconnu" });

      let source = null;
      if (clip.source === "upload") {
        source = await StudioUpload.findOne({ _id: clip.uploadId, ownerId: project.ownerId }).select("+audioFileId");
      } else {
        source = await Track.findOne({
          _id: clip.libraryTrackId,
          $or: [{ ownerId: project.ownerId }, { visibility: "public" }],
        }).select("+audioFileId");
      }
      if (!source?.audioFileId) {
        console.warn(`[discover] Source indisponible pour ${req.params.id}/${req.params.clipId}`);
        return res.status(404).json({ message: "Son indisponible" });
      }

      res.type(source.mimeType);
      const stream = getAudioBucket().openDownloadStream(source.audioFileId);
      stream.on("error", (error) => {
        console.error(`[discover] Erreur de lecture GridFS ${req.params.id}/${req.params.clipId}`, error);
        if (!res.headersSent) next(error);
        else res.destroy(error);
      });
      stream.pipe(res);
    } catch (error) {
      console.error(`[discover] Erreur de préparation du son ${req.params.id}`, error);
      return next(error);
    }
  });

  /** Créations du studio mises en favori par l'utilisateur (encore visibles). */
  app.get("/api/favorites/studio", auth, async (req, res, next) => {
    try {
      const favorites = await StudioFavorite.find({ userId: req.auth.sub }).sort({ createdAt: -1 }).lean();
      const ids = favorites.map((favorite) => favorite.projectId);
      const projects = await StudioProject.find({
        _id: { $in: ids },
        $or: [{ ownerId: req.auth.sub }, PUBLIC_PROJECT],
      }).select("name ownerId tracks.clipId publishedAt createdAt updatedAt").lean();
      const items = await buildItems({ tracks: [], projects }, req.auth.sub);
      const order = new Map(ids.map((id, index) => [String(id), index]));
      items.sort((a, b) => order.get(a.id) - order.get(b.id));
      return res.json(hideSmallFavoriteCounts(items));
    } catch (error) {
      console.error("[favorites] Erreur de lecture des créations favorites", error);
      return next(error);
    }
  });

  /** Ajoute une création publique (ou la sienne) aux favoris, sans doublon. */
  app.post("/api/favorites/studio/:projectId", auth, async (req, res, next) => {
    try {
      const project = await findReadableProject(req.params.projectId, req.auth.sub);
      if (!project) return res.status(404).json({ message: "Création inconnue" });
      const favorite = await StudioFavorite.findOneAndUpdate(
        { userId: req.auth.sub, projectId: project._id },
        { $setOnInsert: { userId: req.auth.sub, projectId: project._id } },
        { upsert: true, new: true, setDefaultsOnInsert: true },
      );
      console.log(`[favorites] Création ${project.id} ajoutée aux favoris de ${req.auth.sub}`);
      return res.status(201).json(favorite.toPublic());
    } catch (error) {
      console.error("[favorites] Erreur d'ajout d'une création en favori", error);
      return next(error);
    }
  });

  app.delete("/api/favorites/studio/:projectId", auth, async (req, res, next) => {
    try {
      if (!mongoose.isValidObjectId(req.params.projectId)) return res.status(404).json({ message: "Favori introuvable" });
      const result = await StudioFavorite.deleteOne({ userId: req.auth.sub, projectId: req.params.projectId });
      if (!result.deletedCount) return res.status(404).json({ message: "Favori introuvable" });
      console.log(`[favorites] Création ${req.params.projectId} retirée des favoris de ${req.auth.sub}`);
      return res.status(204).end();
    } catch (error) {
      console.error("[favorites] Erreur de retrait d'une création des favoris", error);
      return next(error);
    }
  });
}
