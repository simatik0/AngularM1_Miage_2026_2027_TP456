import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import jwt from "jsonwebtoken";
import { createApp } from "../src/app.js";
import { Track } from "../src/models/Track.js";
import { LibraryEntry } from "../src/models/LibraryEntry.js";
import { User } from "../src/models/User.js";
import { Favorite } from "../src/models/Favorite.js";
import { Playlist } from "../src/models/Playlist.js";
import { Friendship } from "../src/models/Friendship.js";
import { Block } from "../src/models/Block.js";
import { RevokedToken } from "../src/models/RevokedToken.js";

let server;
let base;
const secret = process.env.JWT_SECRET || "development-only-secret";

function createToken(userId) {
  return jwt.sign({ sub: String(userId) }, secret, { expiresIn: "2h" });
}

function findChain(items) {
  return {
    sort() { return this; },
    skip() { return this; },
    limit() { return this; },
    select() { return this; },
    async lean() { return items; },
  };
}

test.before(async () => {
  server = createApp().listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

test.after(() => server.close());

test("LibraryEntry garantit une seule entrée par utilisateur et par piste", () => {
  const indexes = LibraryEntry.schema.indexes();
  assert.ok(indexes.some(
    ([fields, options]) =>
      fields.userId === 1 && fields.trackId === 1 && options.unique === true,
  ));
});

test("POST /api/library/:trackId est enregistré au démarrage et valide l'identifiant", async () => {
  const userId = new mongoose.Types.ObjectId();
  const originalRevokedExists = RevokedToken.exists;
  RevokedToken.exists = async () => null;
  try {
    const response = await fetch(`${base}/api/library/invalide`, {
      method: "POST",
      headers: { Authorization: `Bearer ${createToken(userId)}` },
    });
    assert.equal(response.status, 400);
  } finally {
    RevokedToken.exists = originalRevokedExists;
  }
});

test("GET /api/tracks mélange les imports et les pistes sauvegardées encore accessibles", async () => {
  const userId = new mongoose.Types.ObjectId();
  const ownerId = new mongoose.Types.ObjectId();
  const ownedTrack = {
    _id: new mongoose.Types.ObjectId(),
    ownerId: userId,
    title: "Mon upload",
    createdAt: new Date("2026-03-01T10:00:00Z"),
  };
  const savedTrack = {
    _id: new mongoose.Types.ObjectId(),
    ownerId,
    title: "Piste publique",
    visibility: "public",
    createdAt: new Date("2026-03-02T10:00:00Z"),
  };
  const privateTrack = {
    _id: new mongoose.Types.ObjectId(),
    ownerId,
    title: "Piste privée révoquée",
    visibility: "private",
    sharedWith: [],
    createdAt: new Date("2026-03-03T10:00:00Z"),
  };
  const originals = {
    trackFind: Track.find,
    libraryFind: LibraryEntry.find,
    revokedExists: RevokedToken.exists,
    blockExists: Block.exists,
    userFindById: User.findById,
    friendshipExists: Friendship.exists,
  };

  RevokedToken.exists = async () => null;
  Block.exists = async () => false;
  User.findById = () => ({ select: async () => ({ profileVisibility: "public" }) });
  Friendship.exists = async () => false;
  LibraryEntry.find = () => findChain([
    { trackId: savedTrack._id },
    { trackId: privateTrack._id },
  ]);
  Track.find = (filter) => {
    if (filter.ownerId) return findChain([ownedTrack]);
    return findChain([savedTrack, privateTrack]);
  };

  try {
    const response = await fetch(`${base}/api/tracks`, {
      headers: { Authorization: `Bearer ${createToken(userId)}` },
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.total, 2);
    assert.deepEqual(
      body.items.map((track) => [track.title, track.isOwnedByViewer, track.inLibrary]),
      [
        ["Piste publique", false, true],
        ["Mon upload", true, true],
      ],
    );
    assert.ok(body.items.every((track) => track.author?.id));
    assert.equal(body.items.find((track) => track.title === "Piste publique").author.name, "Utilisateur");
  } finally {
    Track.find = originals.trackFind;
    LibraryEntry.find = originals.libraryFind;
    RevokedToken.exists = originals.revokedExists;
    Block.exists = originals.blockExists;
    User.findById = originals.userFindById;
    Friendship.exists = originals.friendshipExists;
  }
});

test("POST /api/library/:trackId sauvegarde une piste lisible de quelqu'un d'autre", async () => {
  const userId = new mongoose.Types.ObjectId();
  const ownerId = new mongoose.Types.ObjectId();
  const trackId = new mongoose.Types.ObjectId();
  const track = { _id: trackId, ownerId, visibility: "public" };
  const originals = {
    trackFindById: Track.findById,
    libraryUpsert: LibraryEntry.findOneAndUpdate,
    revokedExists: RevokedToken.exists,
    blockExists: Block.exists,
    userFindById: User.findById,
    friendshipExists: Friendship.exists,
  };
  RevokedToken.exists = async () => null;
  Block.exists = async () => false;
  User.findById = () => ({ select: async () => ({ profileVisibility: "public" }) });
  Friendship.exists = async () => false;
  Track.findById = async (id) => String(id) === String(trackId) ? track : null;
  LibraryEntry.findOneAndUpdate = async (filter, update, options) => {
    assert.deepEqual(filter, { userId: String(userId), trackId });
    assert.deepEqual(update, { $setOnInsert: { userId: String(userId), trackId } });
    assert.equal(options.upsert, true);
    return {};
  };

  try {
    const response = await fetch(`${base}/api/library/${trackId}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${createToken(userId)}` },
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      trackId: String(trackId),
      inLibrary: true,
      isOwnedByViewer: false,
    });
  } finally {
    Track.findById = originals.trackFindById;
    LibraryEntry.findOneAndUpdate = originals.libraryUpsert;
    RevokedToken.exists = originals.revokedExists;
    Block.exists = originals.blockExists;
    User.findById = originals.userFindById;
    Friendship.exists = originals.friendshipExists;
  }
});

test("PUT /api/playlists/:id/tracks accepte une piste accessible d'un autre auteur", async () => {
  const userId = new mongoose.Types.ObjectId();
  const ownerId = new mongoose.Types.ObjectId();
  const playlistId = new mongoose.Types.ObjectId();
  const trackId = new mongoose.Types.ObjectId();
  const originals = {
    trackFindById: Track.findById,
    playlistUpdate: Playlist.findOneAndUpdate,
    revokedExists: RevokedToken.exists,
    blockExists: Block.exists,
    userFindById: User.findById,
    friendshipExists: Friendship.exists,
  };
  RevokedToken.exists = async () => null;
  Block.exists = async () => false;
  User.findById = () => ({ select: async () => ({ profileVisibility: "public" }) });
  Friendship.exists = async () => false;
  Track.findById = async () => ({ _id: trackId, ownerId, visibility: "public" });
  Playlist.findOneAndUpdate = async (filter, update, options) => {
    assert.deepEqual(filter, { _id: String(playlistId), ownerId: String(userId) });
    assert.deepEqual(update, { $addToSet: { trackIds: String(trackId) } });
    assert.equal(options.new, true);
    return { toPublic: () => ({ id: String(playlistId), trackIds: [String(trackId)] }) };
  };

  try {
    const response = await fetch(`${base}/api/playlists/${playlistId}/tracks`, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${createToken(userId)}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ trackId: String(trackId), action: "add" }),
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      id: String(playlistId),
      trackIds: [String(trackId)],
    });
  } finally {
    Track.findById = originals.trackFindById;
    Playlist.findOneAndUpdate = originals.playlistUpdate;
    RevokedToken.exists = originals.revokedExists;
    Block.exists = originals.blockExists;
    User.findById = originals.userFindById;
    Friendship.exists = originals.friendshipExists;
  }
});

test("GET /api/users/:id garde tous les imports privés sur son propre profil", async () => {
  const userId = new mongoose.Types.ObjectId();
  const tracks = ["Premier morceau", "Deuxième morceau"].map((title) => ({
    _id: new mongoose.Types.ObjectId(),
    ownerId: userId,
    title,
    visibility: "private",
    createdAt: new Date(),
  }));
  const profile = {
    _id: userId,
    profileVisibility: "private",
    toPublic: () => ({
      id: String(userId),
      name: "Moi",
      profileVisibility: "private",
      createdAt: new Date().toISOString(),
    }),
  };
  const originals = {
    revokedExists: RevokedToken.exists,
    blockExists: Block.exists,
    userFindById: User.findById,
    trackFind: Track.find,
    favoriteFind: Favorite.find,
    libraryFind: LibraryEntry.find,
    friendshipCount: Friendship.countDocuments,
  };
  RevokedToken.exists = async () => null;
  Block.exists = async () => false;
  User.findById = async () => profile;
  Track.find = () => ({
    sort() { return this; },
    select() { return this; },
    async lean() { return tracks; },
  });
  Favorite.find = () => ({ populate: () => ({ lean: async () => [] }) });
  LibraryEntry.find = () => findChain([]);
  Friendship.countDocuments = async () => 0;

  try {
    const response = await fetch(`${base}/api/users/${userId}`, {
      headers: { Authorization: `Bearer ${createToken(userId)}` },
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.deepEqual(body.tracks.map((track) => track.title), ["Premier morceau", "Deuxième morceau"]);
    assert.ok(body.tracks.every((track) => track.isOwnedByViewer && track.inLibrary));
  } finally {
    RevokedToken.exists = originals.revokedExists;
    Block.exists = originals.blockExists;
    User.findById = originals.userFindById;
    Track.find = originals.trackFind;
    Favorite.find = originals.favoriteFind;
    LibraryEntry.find = originals.libraryFind;
    Friendship.countDocuments = originals.friendshipCount;
  }
});
