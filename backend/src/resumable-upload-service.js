import crypto from "node:crypto";
import express from "express";
import fs from "node:fs/promises";
import path from "node:path";

export const UPLOAD_CHUNK_SIZE = 5 * 1024 * 1024;
export const UPLOAD_SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_FILE_SIZE = 25 * 1024 * 1024;
const TRACK_TYPES = new Set([
  "audio/mpeg",
  "audio/wav",
  "audio/x-wav",
  "audio/ogg",
  "audio/mp4",
  "audio/x-m4a",
]);
const STUDIO_TYPES = new Set(["audio/mpeg", "audio/mp3"]);
const OBJECT_ID_PATTERN = /^[a-f\d]{24}$/i;
const UPLOAD_ID_PATTERN = /^[a-f\d-]{36}$/i;

function uploadError(message, status) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function safeOriginalName(value) {
  if (typeof value !== "string" || !value.trim() || value.length > 255) {
    throw uploadError("Nom de fichier invalide", 400);
  }
  const name = value.replace(/\\/g, "/").split("/").pop();
  if (!name || name === "." || name === "..") throw uploadError("Nom de fichier invalide", 400);
  return name;
}

export function createResumableUploadService(
  rootDirectory,
  { chunkSize = UPLOAD_CHUNK_SIZE, ttlMs = UPLOAD_SESSION_TTL_MS } = {},
) {
  const root = path.resolve(rootDirectory);

  function sessionDirectory(userId, uploadId) {
    if (!OBJECT_ID_PATTERN.test(String(userId)) || !UPLOAD_ID_PATTERN.test(String(uploadId))) {
      throw uploadError("Session d'import introuvable", 404);
    }
    return path.join(root, String(userId), String(uploadId));
  }

  async function removeDirectory(directory) {
    await fs.rm(directory, { recursive: true, force: true });
  }

  async function readSession(userId, uploadId) {
    const directory = sessionDirectory(userId, uploadId);
    let stats;
    try {
      stats = await fs.stat(directory);
    } catch (error) {
      if (error?.code === "ENOENT") throw uploadError("Session d'import introuvable", 404);
      throw error;
    }
    if (Date.now() - stats.mtimeMs > ttlMs) {
      await removeDirectory(directory);
      throw uploadError("Session d'import expirée", 404);
    }
    let session;
    try {
      session = JSON.parse(await fs.readFile(path.join(directory, "manifest.json"), "utf8"));
    } catch (error) {
      if (error?.code === "ENOENT") throw uploadError("Session d'import introuvable", 404);
      throw error;
    }
    if (String(session.userId) !== String(userId) || String(session.uploadId) !== String(uploadId)) {
      throw uploadError("Session d'import introuvable", 404);
    }
    return { directory, session };
  }

  async function uploadedChunks(directory, totalChunks) {
    const names = await fs.readdir(directory);
    return names
      .map((name) => /^chunk-(\d+)$/.exec(name))
      .filter(Boolean)
      .map((match) => Number(match[1]))
      .filter((index) => index >= 0 && index < totalChunks)
      .sort((a, b) => a - b);
  }

  async function cleanupExpired() {
    let owners;
    try {
      owners = await fs.readdir(root, { withFileTypes: true });
    } catch (error) {
      if (error?.code === "ENOENT") return;
      throw error;
    }
    const expiration = Date.now() - ttlMs;
    for (const owner of owners) {
      if (!owner.isDirectory() || !OBJECT_ID_PATTERN.test(owner.name)) continue;
      const ownerDirectory = path.join(root, owner.name);
      const sessions = await fs.readdir(ownerDirectory, { withFileTypes: true });
      for (const entry of sessions) {
        if (!entry.isDirectory() || !UPLOAD_ID_PATTERN.test(entry.name)) continue;
        const directory = path.join(ownerDirectory, entry.name);
        const stats = await fs.stat(directory);
        if (stats.mtimeMs < expiration) await removeDirectory(directory);
      }
      if ((await fs.readdir(ownerDirectory)).length === 0) await fs.rmdir(ownerDirectory);
    }
  }

  const cleanupTimer = setInterval(() => {
    cleanupExpired().catch((error) => console.error("[uploads] Nettoyage des sessions expirées impossible", error));
  }, Math.min(ttlMs, 60 * 60 * 1000));
  cleanupTimer.unref();
  cleanupExpired().catch((error) => console.error("[uploads] Nettoyage initial des sessions impossible", error));

  return {
    chunkSize,
    async create({ userId, target, originalName, mimeType, size }) {
      const name = safeOriginalName(originalName);
      if (!OBJECT_ID_PATTERN.test(String(userId))) throw uploadError("Utilisateur invalide", 400);
      if (!["track", "studio"].includes(target)) throw uploadError("Type d'import invalide", 400);
      const acceptedTypes = target === "studio" ? STUDIO_TYPES : TRACK_TYPES;
      if (!acceptedTypes.has(mimeType)) throw uploadError("Format audio non accepté", 400);
      if (target === "studio" && path.extname(name).toLowerCase() !== ".mp3") {
        throw uploadError("Seuls les fichiers MP3 sont acceptés dans le studio", 400);
      }
      if (!Number.isInteger(size) || size < 1 || size > MAX_FILE_SIZE) {
        throw uploadError("La taille du fichier doit être comprise entre 1 octet et 25 Mo", 400);
      }
      const uploadId = crypto.randomUUID();
      const directory = sessionDirectory(userId, uploadId);
      await fs.mkdir(directory, { recursive: true });
      const session = {
        uploadId,
        userId: String(userId),
        target,
        originalName: name,
        mimeType,
        size,
        createdAt: new Date().toISOString(),
      };
      await fs.writeFile(path.join(directory, "manifest.json"), JSON.stringify(session), { flag: "wx" });
      const totalChunks = Math.ceil(size / chunkSize);
      return {
        uploadId,
        chunkSize,
        totalChunks,
        uploadedChunks: [],
        target,
        originalName: name,
        mimeType,
        size,
      };
    },
    async status(userId, uploadId) {
      const { directory, session } = await readSession(userId, uploadId);
      const totalChunks = Math.ceil(session.size / chunkSize);
      return {
        uploadId,
        chunkSize,
        totalChunks,
        uploadedChunks: await uploadedChunks(directory, totalChunks),
        target: session.target,
        originalName: session.originalName,
        mimeType: session.mimeType,
        size: session.size,
      };
    },
    async saveChunk(userId, uploadId, index, contents) {
      const { directory, session } = await readSession(userId, uploadId);
      const totalChunks = Math.ceil(session.size / chunkSize);
      if (!Number.isInteger(index) || index < 0 || index >= totalChunks) {
        throw uploadError("Numéro de bloc invalide", 400);
      }
      if (!Buffer.isBuffer(contents)) throw uploadError("Contenu du bloc requis", 400);
      const expectedSize = Math.min(chunkSize, session.size - index * chunkSize);
      if (contents.length !== expectedSize) throw uploadError("Taille de bloc invalide", 400);
      const target = path.join(directory, `chunk-${index}`);
      const temporary = path.join(directory, `chunk-${index}.${crypto.randomUUID()}.tmp`);
      try {
        await fs.writeFile(temporary, contents, { flag: "wx" });
        try {
          await fs.link(temporary, target);
        } catch (error) {
          if (error?.code !== "EEXIST") throw error;
          const existing = await fs.readFile(target);
          if (!existing.equals(contents)) {
            throw uploadError("Un bloc différent existe déjà à cet emplacement", 409);
          }
        }
      } finally {
        await fs.rm(temporary, { force: true });
      }
      const now = new Date();
      await fs.utimes(directory, now, now);
      return await this.status(userId, uploadId);
    },
    async assemble(userId, uploadId, target) {
      const { directory, session } = await readSession(userId, uploadId);
      if (session.target !== target) throw uploadError("Type d'import incompatible", 400);
      const totalChunks = Math.ceil(session.size / chunkSize);
      const received = await uploadedChunks(directory, totalChunks);
      if (received.length !== totalChunks) {
        const missing = Array.from({ length: totalChunks }, (_, index) => index)
          .filter((index) => !received.includes(index));
        throw uploadError(`Blocs manquants : ${missing.join(", ")}`, 409);
      }
      const assembledPath = path.join(directory, "assembled");
      const handle = await fs.open(assembledPath, "w");
      let assemblyError;
      try {
        let position = 0;
        for (let index = 0; index < totalChunks; index += 1) {
          const contents = await fs.readFile(path.join(directory, `chunk-${index}`));
          await handle.write(contents, 0, contents.length, position);
          position += contents.length;
        }
      } catch (error) {
        assemblyError = error;
      } finally {
        await handle.close();
      }
      if (assemblyError) {
        await fs.rm(assembledPath, { force: true });
        throw assemblyError;
      }
      return {
        path: assembledPath,
        filename: `${crypto.randomUUID()}${path.extname(session.originalName).toLowerCase()}`,
        originalname: session.originalName,
        mimetype: session.mimeType,
        size: session.size,
      };
    },
    async remove(userId, uploadId) {
      const directory = sessionDirectory(userId, uploadId);
      try {
        await fs.rm(directory, { recursive: true });
        const ownerDirectory = path.dirname(directory);
        if ((await fs.readdir(ownerDirectory)).length === 0) await fs.rmdir(ownerDirectory);
      } catch (error) {
        if (error?.code !== "ENOENT") throw error;
      }
    },
    async removeUser(userId) {
      if (!OBJECT_ID_PATTERN.test(String(userId))) throw uploadError("Utilisateur invalide", 400);
      await fs.rm(path.join(root, String(userId)), { recursive: true, force: true });
    },
  };
}

export function registerResumableUploadRoutes(app, { auth, service }) {
  app.post("/api/uploads/resumable", auth, async (req, res, next) => {
    try {
      const result = await service.create({
        userId: req.auth.sub,
        target: req.body?.target,
        originalName: req.body?.originalName,
        mimeType: req.body?.mimeType,
        size: Number(req.body?.size),
      });
      return res.status(201).json(result);
    } catch (error) {
      console.error("[uploads] Création de session impossible", error);
      return next(error);
    }
  });

  app.get("/api/uploads/resumable/:uploadId", auth, async (req, res, next) => {
    try {
      return res.json(await service.status(req.auth.sub, req.params.uploadId));
    } catch (error) {
      console.error(`[uploads] Lecture de session impossible : ${req.params.uploadId}`, error);
      return next(error);
    }
  });

  app.put(
    "/api/uploads/resumable/:uploadId/:index",
    auth,
    express.raw({ type: "application/octet-stream", limit: service.chunkSize }),
    async (req, res, next) => {
      try {
        const result = await service.saveChunk(
          req.auth.sub,
          req.params.uploadId,
          Number(req.params.index),
          req.body,
        );
        return res.json(result);
      } catch (error) {
        console.error(`[uploads] Enregistrement d'un bloc impossible : ${req.params.uploadId}`, error);
        return next(error);
      }
    },
  );

  app.delete("/api/uploads/resumable/:uploadId", auth, async (req, res, next) => {
    try {
      await service.remove(req.auth.sub, req.params.uploadId);
      return res.status(204).end();
    } catch (error) {
      console.error(`[uploads] Annulation de session impossible : ${req.params.uploadId}`, error);
      return next(error);
    }
  });
}
