import fsPromises from "node:fs/promises";

/*
 * Pochettes des morceaux : image JPEG, PNG ou WebP de 2 Mo maximum, stockée
 * comme donnée binaire dans le document MongoDB de la piste (même principe
 * que la photo de profil).
 */
export const MAX_COVER_SIZE = 2 * 1024 * 1024;
export const COVER_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

function badRequest(message) {
  const error = new Error(message);
  error.status = 400;
  return error;
}

/**
 * Détermine le type réel d'une image à partir de ses premiers octets.
 * Le type MIME annoncé par le navigateur ne suffit pas : il est contrôlable par le client.
 */
export function detectImageType(buffer) {
  if (!buffer || buffer.length < 12) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "image/jpeg";
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  return null;
}

/** Vérifie une pochette déjà lue en mémoire et renvoie ses octets et son type réel. */
export function validateCover(buffer, declaredType) {
  if (buffer.length > MAX_COVER_SIZE) throw badRequest("La pochette ne doit pas dépasser 2 Mo");
  const type = detectImageType(buffer);
  if (!type || !COVER_TYPES.has(declaredType)) throw badRequest("Pochette invalide : JPEG, PNG ou WebP attendu");
  return { buffer, mimeType: type };
}

/**
 * Lit une pochette reçue par Multer sur disque (import d'un morceau), la valide
 * puis supprime le fichier temporaire dans tous les cas.
 */
export async function readCoverUpload(file) {
  try {
    if (file.size > MAX_COVER_SIZE) throw badRequest("La pochette ne doit pas dépasser 2 Mo");
    return validateCover(await fsPromises.readFile(file.path), file.mimetype);
  } finally {
    try {
      await fsPromises.unlink(file.path);
    } catch (error) {
      if (error?.code !== "ENOENT") console.error(`[cover] Fichier temporaire conservé : ${file.path}`, error);
    }
  }
}
