import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import jwt from "jsonwebtoken";
import fsPromises from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { createApp } from "../src/app.js";
import { Track } from "../src/models/Track.js";
import { Favorite } from "../src/models/Favorite.js";
import { RevokedToken } from "../src/models/RevokedToken.js";

let server, base;
const secret = process.env.JWT_SECRET || "development-only-secret";

function createToken(userId) {
  return jwt.sign({ sub: String(userId) }, secret, { expiresIn: "2h" });
}

test.before(async () => {
  server = createApp().listen(0);
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${server.address().port}`;
});

test.after(() => server.close());

test("Schéma Favorite : validation, unicité et toPublic", () => {
  const userId = new mongoose.Types.ObjectId();
  const trackId = new mongoose.Types.ObjectId();
  const now = new Date();
  const fav = new Favorite({ userId, trackId, createdAt: now });

  assert.equal(String(fav.userId), String(userId));
  assert.equal(String(fav.trackId), String(trackId));
  const pub = fav.toPublic();
  assert.equal(pub.userId, String(userId));
  assert.equal(pub.trackId, String(trackId));
  assert.ok(pub.createdAt);

  const indexes = Favorite.schema.indexes();
  const uniqueIndex = indexes.find(
    ([fields, opts]) => fields.userId === 1 && fields.trackId === 1 && opts.unique === true,
  );
  assert.ok(uniqueIndex, "Un index unique composé sur userId et trackId doit exister");
});

test("POST /api/favorites/:trackId ajoute une musique aux favoris", async () => {
  const userId = new mongoose.Types.ObjectId();
  const trackId = new mongoose.Types.ObjectId();
  const originalFindById = Track.findById;
  const originalFindOneAndUpdate = Favorite.findOneAndUpdate;
  const originalExists = RevokedToken.exists;

  RevokedToken.exists = async () => null;
  Track.findById = async (id) => {
    if (String(id) === String(trackId)) {
      return { _id: trackId, title: "Test Track", ownerId: new mongoose.Types.ObjectId(), visibility: "public" };
    }
    return null;
  };

  Favorite.findOneAndUpdate = async (filter, update) => {
    assert.equal(filter.userId, String(userId));
    assert.equal(filter.trackId, String(trackId));
    return {
      id: "fav-1",
      userId: String(userId),
      trackId: String(trackId),
      createdAt: new Date().toISOString(),
      toPublic() {
        return {
          id: this.id,
          userId: this.userId,
          trackId: this.trackId,
          createdAt: this.createdAt,
        };
      },
    };
  };

  try {
    const res = await fetch(`${base}/api/favorites/${trackId}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${createToken(userId)}`,
      },
    });
    assert.equal(res.status, 201);
    const body = await res.json();
    assert.equal(body.trackId, String(trackId));
    assert.equal(body.userId, String(userId));
  } finally {
    Track.findById = originalFindById;
    Favorite.findOneAndUpdate = originalFindOneAndUpdate;
    RevokedToken.exists = originalExists;
  }
});

test("POST /api/favorites refuse une piste inconnue ou un id invalide", async () => {
  const userId = new mongoose.Types.ObjectId();
  const originalFindById = Track.findById;
  const originalExists = RevokedToken.exists;
  RevokedToken.exists = async () => null;

  Track.findById = async () => null;

  try {
    // ID invalide
    const resInvalid = await fetch(`${base}/api/favorites/not-a-valid-id`, {
      method: "POST",
      headers: { Authorization: `Bearer ${createToken(userId)}` },
    });
    assert.equal(resInvalid.status, 400);

    // Piste inexistante
    const randomId = new mongoose.Types.ObjectId();
    const resNotFound = await fetch(`${base}/api/favorites/${randomId}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${createToken(userId)}` },
    });
    assert.equal(resNotFound.status, 404);
  } finally {
    Track.findById = originalFindById;
    RevokedToken.exists = originalExists;
  }
});

test("DELETE /api/favorites/:trackId retire une musique des favoris", async () => {
  const userId = new mongoose.Types.ObjectId();
  const trackId = new mongoose.Types.ObjectId();
  const originalDeleteOne = Favorite.deleteOne;
  const originalExists = RevokedToken.exists;
  RevokedToken.exists = async () => null;

  Favorite.deleteOne = async (filter) => {
    assert.equal(filter.userId, String(userId));
    assert.equal(filter.trackId, String(trackId));
    return { deletedCount: 1 };
  };

  try {
    const res = await fetch(`${base}/api/favorites/${trackId}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${createToken(userId)}` },
    });
    assert.equal(res.status, 204);
  } finally {
    Favorite.deleteOne = originalDeleteOne;
    RevokedToken.exists = originalExists;
  }
});

test("DELETE /api/favorites/:trackId retourne 404 si le favori n'existe pas", async () => {
  const userId = new mongoose.Types.ObjectId();
  const trackId = new mongoose.Types.ObjectId();
  const originalDeleteOne = Favorite.deleteOne;
  const originalExists = RevokedToken.exists;
  RevokedToken.exists = async () => null;

  Favorite.deleteOne = async () => ({ deletedCount: 0 });

  try {
    const res = await fetch(`${base}/api/favorites/${trackId}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${createToken(userId)}` },
    });
    assert.equal(res.status, 404);
  } finally {
    Favorite.deleteOne = originalDeleteOne;
    RevokedToken.exists = originalExists;
  }
});

test("GET /api/favorites retourne les pistes et assure l'isolation entre utilisateurs", async () => {
  const user1 = new mongoose.Types.ObjectId();
  const user2 = new mongoose.Types.ObjectId();
  const trackUser1 = {
    _id: new mongoose.Types.ObjectId(),
    ownerId: new mongoose.Types.ObjectId(),
    visibility: "public",
    title: "Chanson de User 1",
    originalName: "u1.mp3",
    mimeType: "audio/mpeg",
    size: 1000,
    bpm: 120,
    key: "Do",
    tuning: "Standard",
    genre: "Rock",
    level: "debutant",
    waveform: [],
    createdAt: new Date().toISOString(),
  };

  const originalFind = Favorite.find;
  const originalExists = RevokedToken.exists;
  RevokedToken.exists = async () => null;

  Favorite.find = (filter) => {
    return {
      sort() {
        return {
          populate() {
            return {
              async lean() {
                if (String(filter.userId) === String(user1)) {
                  return [{
                    _id: new mongoose.Types.ObjectId(),
                    userId: user1,
                    trackId: trackUser1,
                    createdAt: "2026-11-29T10:00:00.000Z",
                  }];
                }
                return []; // user2 n'a aucun favori
              },
            };
          },
        };
      },
    };
  };

  try {
    // Requête pour User 1
    const res1 = await fetch(`${base}/api/favorites`, {
      headers: { Authorization: `Bearer ${createToken(user1)}` },
    });
    assert.equal(res1.status, 200);
    const body1 = await res1.json();
    assert.equal(body1.length, 1);
    assert.equal(body1[0].title, "Chanson de User 1");
    assert.equal(body1[0].favoritedAt, "2026-11-29T10:00:00.000Z");

    // Requête pour User 2 : doit être vide (isolation)
    const res2 = await fetch(`${base}/api/favorites`, {
      headers: { Authorization: `Bearer ${createToken(user2)}` },
    });
    assert.equal(res2.status, 200);
    const body2 = await res2.json();
    assert.equal(body2.length, 0);
  } finally {
    Favorite.find = originalFind;
    RevokedToken.exists = originalExists;
  }
});

test("GET /api/favorites/ids retourne uniquement la liste des trackIds de l'utilisateur", async () => {
  const userId = new mongoose.Types.ObjectId();
  const trackId1 = new mongoose.Types.ObjectId();
  const trackId2 = new mongoose.Types.ObjectId();

  const originalFind = Favorite.find;
  const originalExists = RevokedToken.exists;
  RevokedToken.exists = async () => null;

  Favorite.find = (filter) => {
    assert.equal(filter.userId, String(userId));
    return {
      select() {
        return {
          async lean() {
            return [{ trackId: trackId1 }, { trackId: trackId2 }];
          },
        };
      },
    };
  };

  try {
    const res = await fetch(`${base}/api/favorites/ids`, {
      headers: { Authorization: `Bearer ${createToken(userId)}` },
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(body, [String(trackId1), String(trackId2)]);
  } finally {
    Favorite.find = originalFind;
    RevokedToken.exists = originalExists;
  }
});

function withFakeAudio(t, audioFileId) {
  const originalGridFSBucket = Object.getOwnPropertyDescriptor(mongoose.mongo, "GridFSBucket");
  const originalDatabase = mongoose.connection.db;
  class FakeGridFSBucket {
    openDownloadStream(id) {
      assert.equal(String(id), String(audioFileId));
      return Readable.from([Buffer.from("fake audio stream")]);
    }
  }
  Object.defineProperty(mongoose.mongo, "GridFSBucket", { configurable: true, writable: true, value: FakeGridFSBucket });
  mongoose.connection.db = {};
  t.after(() => {
    mongoose.connection.db = originalDatabase;
    Object.defineProperty(mongoose.mongo, "GridFSBucket", originalGridFSBucket);
  });
}

test("GET /api/tracks/:id/audio autorise la lecture d'un morceau public d'un autre utilisateur", async (t) => {
  const viewerUserId = new mongoose.Types.ObjectId();
  const trackId = new mongoose.Types.ObjectId();
  const audioFileId = new mongoose.Types.ObjectId();
  const originalFindOne = Track.findOne;
  const originalRevokedExists = RevokedToken.exists;
  withFakeAudio(t, audioFileId);
  RevokedToken.exists = async () => null;

  const filters = [];
  Track.findOne = (filter) => {
    filters.push(filter);
    return {
      select: async () => (filter.visibility === "public"
        ? { id: String(trackId), mimeType: "audio/mpeg", audioFileId }
        : null),
    };
  };

  try {
    const res = await fetch(`${base}/api/tracks/${trackId}/audio`, {
      headers: { Authorization: `Bearer ${createToken(viewerUserId)}` },
    });
    assert.equal(res.status, 200);
    assert.equal(await res.text(), "fake audio stream");
    assert.deepEqual(filters[0], { _id: String(trackId), ownerId: String(viewerUserId) });
    assert.deepEqual(filters[1], { _id: String(trackId), visibility: "public" });
  } finally {
    Track.findOne = originalFindOne;
    RevokedToken.exists = originalRevokedExists;
  }
});

test("GET /api/tracks/:id/audio refuse un morceau privé d'un autre utilisateur, même en favori", async (t) => {
  const viewerUserId = new mongoose.Types.ObjectId();
  const trackId = new mongoose.Types.ObjectId();
  const originalFindOne = Track.findOne;
  const originalFavExists = Favorite.exists;
  const originalRevokedExists = RevokedToken.exists;
  withFakeAudio(t, new mongoose.Types.ObjectId());
  RevokedToken.exists = async () => null;
  Favorite.exists = async () => true;
  // Ni propriétaire, ni piste publique : aucune des deux requêtes ne trouve la piste.
  Track.findOne = () => ({ select: async () => null });

  try {
    const res = await fetch(`${base}/api/tracks/${trackId}/audio`, {
      headers: { Authorization: `Bearer ${createToken(viewerUserId)}` },
    });
    assert.equal(res.status, 404);
  } finally {
    Track.findOne = originalFindOne;
    Favorite.exists = originalFavExists;
    RevokedToken.exists = originalRevokedExists;
  }
});

test("POST /api/favorites refuse une piste privée d'un autre utilisateur", async () => {
  const userId = new mongoose.Types.ObjectId();
  const trackId = new mongoose.Types.ObjectId();
  const originalFindById = Track.findById;
  const originalExists = RevokedToken.exists;
  RevokedToken.exists = async () => null;
  Track.findById = async () => ({ _id: trackId, ownerId: new mongoose.Types.ObjectId(), visibility: "private" });
  try {
    const res = await fetch(`${base}/api/favorites/${trackId}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${createToken(userId)}` },
    });
    assert.equal(res.status, 404);
  } finally {
    Track.findById = originalFindById;
    RevokedToken.exists = originalExists;
  }
});

test("GET /api/favorites masque une piste devenue privée", async () => {
  const userId = new mongoose.Types.ObjectId();
  const originalFind = Favorite.find;
  const originalExists = RevokedToken.exists;
  RevokedToken.exists = async () => null;
  const track = (title, visibility, ownerId = new mongoose.Types.ObjectId()) => ({
    _id: new mongoose.Types.ObjectId(), ownerId, title, visibility, originalName: "a.mp3", mimeType: "audio/mpeg", size: 1,
  });
  const rows = [
    { trackId: track("Publique", "public"), createdAt: new Date() },
    { trackId: track("Privée d'un autre", "private"), createdAt: new Date() },
    { trackId: track("Ma privée", "private", userId), createdAt: new Date() },
  ];
  Favorite.find = () => ({ sort: () => ({ populate: () => ({ lean: async () => rows }) }) });
  try {
    const res = await fetch(`${base}/api/favorites`, { headers: { Authorization: `Bearer ${createToken(userId)}` } });
    const body = await res.json();
    assert.deepEqual(body.map((item) => item.title), ["Publique", "Ma privée"]);
  } finally {
    Favorite.find = originalFind;
    RevokedToken.exists = originalExists;
  }
});
