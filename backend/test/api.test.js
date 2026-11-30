import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import jwt from "jsonwebtoken";
import crypto from "node:crypto";
import fsPromises from "node:fs/promises";
import path from "node:path";
import { Readable, Writable } from "node:stream";
import { createApp } from "../src/app.js";
import { User } from "../src/models/User.js";
import { Track } from "../src/models/Track.js";
import { Playlist } from "../src/models/Playlist.js";
import { RevokedToken } from "../src/models/RevokedToken.js";
import { Friendship } from "../src/models/Friendship.js";
import { Block } from "../src/models/Block.js";
import { Favorite } from "../src/models/Favorite.js";
import { Notification } from "../src/models/Notification.js";
import { SocialEvent } from "../src/models/SocialEvent.js";
import { StudioProject } from "../src/models/StudioProject.js";
import { StudioUpload } from "../src/models/StudioUpload.js";
import { StudioFavorite } from "../src/models/StudioFavorite.js";
import { RefreshSession } from "../src/models/RefreshSession.js";
import { AuthActionToken } from "../src/models/AuthActionToken.js";
import { LibraryEntry } from "../src/models/LibraryEntry.js";
import { ListeningHistory } from "../src/models/ListeningHistory.js";
import { ListeningEvent } from "../src/models/ListeningEvent.js";

let server, base;

test.before(async () => {
  server = createApp().listen(0);
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${server.address().port}`;
});

test.after(() => server.close());

test("health sans dépendre de MongoDB", async () => {
  const r = await fetch(base + "/api/health");
  assert.equal(r.status, 200);
  assert.equal((await r.json()).status, "ok");
});

test("schémas Mongoose et relation", async () => {
  const u = new User({
    name: "Test",
    email: "TEST@example.com",
    password: "12345678",
  });

  assert.equal(u.email, "test@example.com");
  const t = new Track({
    ownerId: new mongoose.Types.ObjectId(),
    title: "Blues",
    originalName: "b.mp3",
    storedName: "x.mp3",
    mimeType: "audio/mpeg",
    size: 42,
  });
  
  assert.equal(t.title, "Blues");
  assert.equal(t.bpm, null);
  assert.equal(t.toPublic().key, "");
  assert.equal(Track.schema.path("bpm").options.min, 20);
  assert.equal(Track.schema.path("bpm").options.max, 300);
  assert.equal(Track.schema.path("ownerId").options.ref, "User");
  assert.equal(Playlist.schema.path("ownerId").options.ref, "User");
  assert.equal(t.visibility, "private");
  assert.deepEqual(t.sharedWith, []);
  assert.equal(Friendship.schema.path("status").options.default, "pending");
  assert.equal(Block.schema.path("blockerId").options.ref, "User");

  const playlist = new Playlist({
    ownerId: t.ownerId,
    name: "  Répétition  ",
    trackIds: [t.id],
  });
  assert.equal(playlist.name, "Répétition");
  assert.deepEqual(playlist.toPublic().trackIds, [t.id]);

  const invalidTempo = new Track({
    ownerId: t.ownerId,
    title: "Trop rapide",
    originalName: "fast.mp3",
    storedName: "x.mp3",
    mimeType: "audio/mpeg",
    size: 42,
    bpm: 301,
  });
  await assert.rejects(invalidTempo.validate(), (error) => {
    assert.equal(error.errors.bpm.kind, "max");
    return true;
  });

  const user = new User({
    name: "Test",
    email: "test@example.com",
    password: "12345678",
    bio: "Musicien",
    hasProfileImage: true,
    profileImage: Buffer.from("private image"),
  });
  assert.equal(user.toPublic().bio, "Musicien");
  assert.equal(user.toPublic().hasProfileImage, true);
  assert.equal(Object.hasOwn(user.toPublic(), "profileImage"), false);
  assert.ok(
    RevokedToken.schema.indexes().some(
      ([index, options]) =>
        index.expiresAt === 1 && options.expireAfterSeconds === 0,
    ),
  );
});

test("historique privé enregistre une écoute et valide la position", async () => {
  const userId = new mongoose.Types.ObjectId();
  const trackId = new mongoose.Types.ObjectId();
  const secret = process.env.JWT_SECRET || "development-only-secret";
  const token = jwt.sign({ sub: String(userId) }, secret, { expiresIn: "2h" });
  const originals = {
    revokedExists: RevokedToken.exists,
    findById: Track.findById,
    historyFind: ListeningHistory.findOne,
    historyUpdate: ListeningHistory.findOneAndUpdate,
    eventCreate: ListeningEvent.create,
  };
  const updates = [];
  RevokedToken.exists = async () => null;
  Track.findById = () => ({
    select: async () => ({
      _id: trackId,
      ownerId: userId,
      visibility: "private",
      sharedWith: [],
    }),
  });
  ListeningHistory.findOne = async () => ({ positionMs: 4200 });
  ListeningEvent.create = async (data) => {
    assert.deepEqual(data, { userId: String(userId), trackId });
    return { _id: new mongoose.Types.ObjectId(), playedAt: new Date() };
  };
  ListeningHistory.findOneAndUpdate = async (filter, update) => {
    updates.push({ filter, update });
    const positionMs = update.$set?.positionMs ?? 4200;
    return {
      toPublic: () => ({ trackId: String(trackId), playCount: 1, positionMs }),
    };
  };

  try {
    const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
    const recorded = await fetch(`${base}/api/history/${trackId}`, {
      method: "POST",
      headers,
      body: "{}",
    });
    assert.equal(recorded.status, 200);
    assert.equal((await recorded.json()).positionMs, 4200);
    assert.equal(updates.length, 0);

    const invalidPosition = await fetch(`${base}/api/history/${trackId}/position`, {
      method: "PUT",
      headers,
      body: JSON.stringify({ positionMs: -1 }),
    });
    assert.equal(invalidPosition.status, 400);
    assert.equal(updates.length, 0);

    const saved = await fetch(`${base}/api/history/${trackId}/position`, {
      method: "PUT",
      headers,
      body: JSON.stringify({ positionMs: 12000 }),
    });
    assert.equal(saved.status, 200);
    assert.equal((await saved.json()).positionMs, 12000);
    assert.deepEqual(updates[0].filter, { userId: String(userId), trackId });
    assert.equal(updates[0].update.$set.positionMs, 12000);
  } finally {
    RevokedToken.exists = originals.revokedExists;
    Track.findById = originals.findById;
    ListeningHistory.findOne = originals.historyFind;
    ListeningHistory.findOneAndUpdate = originals.historyUpdate;
    ListeningEvent.create = originals.eventCreate;
  }
});

test("historique affiche chaque écoute, conserve les anciennes et supprime une seule entrée", async () => {
  const userId = new mongoose.Types.ObjectId();
  const otherId = new mongoose.Types.ObjectId();
  const trackId = new mongoose.Types.ObjectId();
  const secret = process.env.JWT_SECRET || "development-only-secret";
  const token = (id) => jwt.sign({ sub: String(id) }, secret, { expiresIn: "2h" });
  const headers = (id) => ({ Authorization: `Bearer ${token(id)}`, "Content-Type": "application/json" });
  const track = {
    _id: trackId, ownerId: userId, title: "Test", originalName: "test.mp3",
    mimeType: "audio/mpeg", size: 10, visibility: "private",
  };
  const previous = {
    _id: new mongoose.Types.ObjectId(), userId, trackId, playCount: 2,
    positionMs: 12000, lastPlayedAt: new Date("2025-01-01"),
  };
  const events = [];
  const originals = [
    [RevokedToken, "exists", RevokedToken.exists],
    [Track, "findById", Track.findById],
    [Track, "find", Track.find],
    [User, "find", User.find],
    [ListeningHistory, "find", ListeningHistory.find],
    [ListeningHistory, "findOne", ListeningHistory.findOne],
    [ListeningHistory, "updateOne", ListeningHistory.updateOne],
    [ListeningEvent, "find", ListeningEvent.find],
    [ListeningEvent, "create", ListeningEvent.create],
    [ListeningEvent, "deleteOne", ListeningEvent.deleteOne],
  ];
  RevokedToken.exists = async () => null;
  Track.findById = () => ({ select: async () => track });
  Track.find = () => ({ select: () => ({ lean: async () => [track] }) });
  User.find = () => ({ select: () => ({ lean: async () => [{ _id: userId, name: "Moi" }] }) });
  ListeningHistory.findOne = async () => previous;
  ListeningHistory.find = (filter) => ({ lean: async () => String(filter.userId) === String(userId) ? [previous] : [] });
  ListeningHistory.updateOne = async (filter) => {
    if (String(filter.userId) !== String(userId) || previous.playCount <= 0) return { modifiedCount: 0 };
    previous.playCount--;
    return { modifiedCount: 1 };
  };
  ListeningEvent.find = (filter) => ({
    lean: async () => events.filter((event) => String(event.userId) === String(filter.userId)),
  });
  ListeningEvent.create = async (data) => {
    const event = { ...data, _id: new mongoose.Types.ObjectId(), playedAt: new Date() };
    events.push(event);
    return event;
  };
  ListeningEvent.deleteOne = async (filter) => {
    const index = events.findIndex((event) =>
      String(event._id) === String(filter._id) && String(event.userId) === String(filter.userId));
    if (index < 0) return { deletedCount: 0 };
    events.splice(index, 1);
    return { deletedCount: 1 };
  };

  try {
    for (let i = 0; i < 30; i++) {
      const response = await fetch(`${base}/api/history/${trackId}`, {
        method: "POST", headers: headers(userId), body: "{}",
      });
      assert.equal(response.status, 200);
      assert.equal((await response.json()).positionMs, 12000);
    }
    const first = await (await fetch(`${base}/api/history?limit=20`, { headers: headers(userId) })).json();
    const second = await (await fetch(`${base}/api/history?page=2&limit=20`, { headers: headers(userId) })).json();
    assert.equal(first.total, 32);
    assert.equal(first.pages, 2);
    assert.equal(first.items.length, 20);
    assert.equal(second.items.length, 12);
    assert.equal(new Set([...first.items, ...second.items].map((item) => item.id)).size, 32);
    assert.equal(second.items.filter((item) => item.legacy && item.playedAt === null).length, 2);

    const eventId = first.items[0].id;
    const denied = await fetch(`${base}/api/history/entries/${eventId}`, {
      method: "DELETE", headers: headers(otherId),
    });
    assert.equal(denied.status, 404);
    const removed = await fetch(`${base}/api/history/entries/${eventId}`, {
      method: "DELETE", headers: headers(userId),
    });
    assert.equal(removed.status, 204);
    const legacy = await fetch(`${base}/api/history/legacy/${trackId}`, {
      method: "DELETE", headers: headers(userId),
    });
    assert.equal(legacy.status, 204);
    const after = await (await fetch(`${base}/api/history?limit=50`, { headers: headers(userId) })).json();
    assert.equal(after.total, 30);
    assert.equal(after.items.filter((item) => item.legacy).length, 1);
  } finally {
    for (const [model, method, original] of originals) model[method] = original;
  }
});

test("profil privé : expose les informations de base mais masque morceaux et favoris", async () => {
  const viewerId = new mongoose.Types.ObjectId();
  const profileId = new mongoose.Types.ObjectId();
  const originals = {
    revoked: RevokedToken.exists,
    blocked: Block.exists,
    user: User.findById,
    relationshipExists: Friendship.exists,
    relationshipFind: Friendship.findOne,
    relationshipCount: Friendship.countDocuments,
    tracks: Track.find,
    favorites: Favorite.find,
    studioProjects: StudioProject.find,
    playlists: Playlist.find,
  };
  const profile = {
    _id: profileId,
    toPublic: () => ({
      id: String(profileId),
      name: "Profil privé",
      email: "private@example.com",
      bio: "Visible pour tout le monde",
      profileVisibility: "private",
      hasProfileImage: true,
      createdAt: new Date().toISOString(),
    }),
  };
  RevokedToken.exists = async () => null;
  Block.exists = async () => false;
  User.findById = async () => profile;
  Friendship.exists = async () => false;
  Friendship.findOne = () => ({ lean: async () => null });
  Friendship.countDocuments = async () => 0;
  Track.find = () => ({ sort: () => ({ select: () => ({ lean: async () => [] }) }) });
  Favorite.find = () => ({ populate: () => ({ lean: async () => [] }) });
  StudioProject.find = () => ({
    sort() { return this; },
    select() { return this; },
    lean: async () => [],
  });
  Playlist.find = () => ({
    sort() { return this; },
    limit() { return this; },
    select() { return this; },
    lean: async () => [],
  });
  const secret = process.env.JWT_SECRET || "development-only-secret";
  const token = jwt.sign({ sub: String(viewerId) }, secret, { expiresIn: "2h" });

  try {
    const response = await fetch(`${base}/api/users/${profileId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.name, "Profil privé");
    assert.equal(body.bio, "Visible pour tout le monde");
    assert.equal(body.hasProfileImage, true);
    assert.equal(Object.hasOwn(body, "email"), false);
    assert.deepEqual(body.tracks, []);
    assert.deepEqual(body.favorites, []);
  } finally {
    RevokedToken.exists = originals.revoked;
    Block.exists = originals.blocked;
    User.findById = originals.user;
    Friendship.exists = originals.relationshipExists;
    Friendship.findOne = originals.relationshipFind;
    Friendship.countDocuments = originals.relationshipCount;
    Track.find = originals.tracks;
    Favorite.find = originals.favorites;
    StudioProject.find = originals.studioProjects;
    Playlist.find = originals.playlists;
  }
});

test("profil bloqué : renvoie introuvable sans charger ni révéler le profil", async () => {
  const viewerId = new mongoose.Types.ObjectId();
  const profileId = new mongoose.Types.ObjectId();
  const originalRevokedExists = RevokedToken.exists;
  const originalBlockExists = Block.exists;
  const originalFindById = User.findById;
  RevokedToken.exists = async () => null;
  Block.exists = async () => true;
  User.findById = async () => {
    assert.fail("Un profil bloqué ne doit pas être chargé");
  };
  const secret = process.env.JWT_SECRET || "development-only-secret";
  const token = jwt.sign({ sub: String(viewerId) }, secret, { expiresIn: "2h" });

  try {
    const response = await fetch(`${base}/api/users/${profileId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(response.status, 404);
    const body = await response.json();
    assert.equal(body.message, "Utilisateur inconnu");
    assert.equal(Object.hasOwn(body, "name"), false);
    assert.equal(Object.hasOwn(body, "bio"), false);
  } finally {
    RevokedToken.exists = originalRevokedExists;
    Block.exists = originalBlockExists;
    User.findById = originalFindById;
  }
});

test("accepter une demande crée seulement un abonnement vers le destinataire", async () => {
  const recipientId = new mongoose.Types.ObjectId();
  const requesterId = new mongoose.Types.ObjectId();
  const originalRevokedExists = RevokedToken.exists;
  const originalBlockExists = Block.exists;
  const originalFindOne = Friendship.findOne;
  const originalFriendshipCreate = Friendship.create;
  const originalNotificationDelete = Notification.deleteMany;
  let relation;
  RevokedToken.exists = async () => null;
  Block.exists = async () => false;
  Friendship.findOne = (filter) => {
    assert.deepEqual(filter, {
      requesterId: String(requesterId),
      recipientId: String(recipientId),
      status: "pending",
    });
    relation = {
      id: "request-relation-id",
      requesterId,
      recipientId,
      status: "pending",
      save: async function () {
        this.status = "accepted";
      },
    };
    return Promise.resolve(relation);
  };
  Friendship.create = async () => {
    assert.fail("Accepter un abonné ne doit pas créer un suivi en retour");
  };
  Notification.deleteMany = async (filter) => {
    assert.deepEqual(filter, {
      recipientId: String(recipientId),
      actorId: String(requesterId),
      type: "friend_request",
      resourceId: relation.id,
    });
    return { deletedCount: 1 };
  };
  const secret = process.env.JWT_SECRET || "development-only-secret";
  const token = jwt.sign({ sub: String(recipientId) }, secret, { expiresIn: "2h" });

  try {
    const response = await fetch(`${base}/api/friends/${requesterId}/accept`, {
      method: "PUT",
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).status, "accepted");
    assert.equal(relation.status, "accepted");
    assert.equal(String(relation.requesterId), String(requesterId));
    assert.equal(String(relation.recipientId), String(recipientId));
  } finally {
    RevokedToken.exists = originalRevokedExists;
    Block.exists = originalBlockExists;
    Friendship.findOne = originalFindOne;
    Friendship.create = originalFriendshipCreate;
    Notification.deleteMany = originalNotificationDelete;
  }
});

test("se désabonner supprime uniquement son propre suivi", async () => {
  const requesterId = new mongoose.Types.ObjectId();
  const recipientId = new mongoose.Types.ObjectId();
  const originalRevokedExists = RevokedToken.exists;
  const originalDeleteOne = Friendship.deleteOne;
  RevokedToken.exists = async () => null;
  Friendship.deleteOne = async (filter) => {
    assert.deepEqual(filter, {
      requesterId: String(requesterId),
      recipientId: String(recipientId),
    });
    return { deletedCount: 1 };
  };
  const secret = process.env.JWT_SECRET || "development-only-secret";
  const token = jwt.sign({ sub: String(requesterId) }, secret, { expiresIn: "2h" });

  try {
    const response = await fetch(`${base}/api/friends/${recipientId}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(response.status, 204);
  } finally {
    RevokedToken.exists = originalRevokedExists;
    Friendship.deleteOne = originalDeleteOne;
  }
});

test("mise à jour authentifiée des analyses et métadonnées musicales", async () => {
  const originalFindOneAndUpdate = Track.findOneAndUpdate;
  const originalExists = RevokedToken.exists;
  const ownerId = new mongoose.Types.ObjectId();
  const trackId = new mongoose.Types.ObjectId();
  const expected = {
    bpm: 128,
    key: "La mineur",
    tuning: "Drop D",
    genre: "Rock",
    level: "intermediaire",
    waveform: Array.from({ length: 128 }, (_, index) => (index % 8) / 8),
  };
  Track.findOneAndUpdate = async (filter, update, options) => {
    assert.deepEqual(filter, { _id: String(trackId), ownerId: String(ownerId) });
    assert.deepEqual(update, { $set: expected });
    assert.equal(options.runValidators, true);
    return { toPublic: () => ({ id: String(trackId), ...expected }) };
  };
  RevokedToken.exists = async () => null;
  const secret = process.env.JWT_SECRET || "development-only-secret";
  const value = jwt.sign({ sub: String(ownerId) }, secret, { expiresIn: "2h" });

  try {
    const response = await fetch(`${base}/api/tracks/${trackId}`, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${value}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(expected),
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { id: String(trackId), ...expected });
  } finally {
    Track.findOneAndUpdate = originalFindOneAndUpdate;
    RevokedToken.exists = originalExists;
  }
});

test("refuse une forme d'onde invalide et nettoie le fichier audio temporaire", async () => {
  const originalExists = RevokedToken.exists;
  const ownerId = new mongoose.Types.ObjectId();
  RevokedToken.exists = async () => null;
  const secret = process.env.JWT_SECRET || "development-only-secret";
  const value = jwt.sign({ sub: String(ownerId) }, secret, { expiresIn: "2h" });
  const uploadsPath = path.resolve("data/uploads");
  const before = await fsPromises.readdir(uploadsPath);

  try {
    const body = new FormData();
    body.append("audio", new Blob(["audio data"], { type: "audio/mpeg" }), "test.mp3");
    body.append("title", "Test");
    body.append("bpm", "120");
    body.append("key", "Do majeur");
    body.append("waveform", "[]");
    const response = await fetch(`${base}/api/tracks`, {
      method: "POST",
      headers: { Authorization: `Bearer ${value}` },
      body,
    });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).message, "Analyse audio invalide");
    assert.deepEqual(await fsPromises.readdir(uploadsPath), before);
  } finally {
    RevokedToken.exists = originalExists;
  }
});

test("photo de profil est stockée et renvoyée depuis MongoDB", async () => {
  const originalFindById = User.findById;
  const originalExists = RevokedToken.exists;
  const ownerId = new mongoose.Types.ObjectId();
  let lookupMode = "upload";
  const user = {
    id: String(ownerId),
    profileImage: undefined,
    profileImageMimeType: undefined,
    hasProfileImage: false,
    save: async () => undefined,
    toPublic() {
      return { id: this.id, hasProfileImage: this.hasProfileImage };
    },
  };
  User.findById = () => lookupMode === "upload"
    ? Promise.resolve(user)
    : { select: async () => user };
  RevokedToken.exists = async () => null;
  const secret = process.env.JWT_SECRET || "development-only-secret";
  const value = jwt.sign({ sub: String(ownerId) }, secret, { expiresIn: "2h" });

  try {
    const body = new FormData();
    body.append("avatar", new Blob(["profile photo"], { type: "image/png" }), "avatar.png");
    const uploaded = await fetch(`${base}/api/users/me/avatar`, {
      method: "PUT",
      headers: { Authorization: `Bearer ${value}` },
      body,
    });
    assert.equal(uploaded.status, 200);
    assert.equal(user.profileImageMimeType, "image/png");
    assert.equal(Buffer.from(user.profileImage).toString(), "profile photo");
    assert.equal((await uploaded.json()).hasProfileImage, true);

    lookupMode = "read";
    const image = await fetch(`${base}/api/users/me/avatar`, {
      headers: { Authorization: `Bearer ${value}` },
    });
    assert.equal(image.status, 200);
    assert.equal(image.headers.get("content-type"), "image/png");
    assert.equal(image.headers.get("cache-control"), "no-store");
    assert.equal(await image.text(), "profile photo");
  } finally {
    User.findById = originalFindById;
    RevokedToken.exists = originalExists;
  }
});

test("logout révoque le JWT et interdit sa réutilisation", async () => {
  const originalExists = RevokedToken.exists;
  const originalUpdateOne = RevokedToken.updateOne;
  const revokedHashes = new Set();
  RevokedToken.exists = async ({ tokenHash }) =>
    revokedHashes.has(tokenHash) ? { _id: tokenHash } : null;
  RevokedToken.updateOne = async ({ tokenHash }) => {
    revokedHashes.add(tokenHash);
    return { acknowledged: true, upsertedCount: 1 };
  };

  const secret = process.env.JWT_SECRET || "development-only-secret";
  const value = jwt.sign(
    { sub: new mongoose.Types.ObjectId().toString(), email: "test@example.com" },
    secret,
    { expiresIn: "2h" },
  );
  const tokenHash = crypto.createHash("sha256").update(value).digest("hex");

  try {
    const logout = await fetch(`${base}/api/auth/logout`, {
      method: "POST",
      headers: { Authorization: `Bearer ${value}` },
    });
    assert.equal(logout.status, 204);
    assert.equal(revokedHashes.has(tokenHash), true);

    const reused = await fetch(`${base}/api/users/me`, {
      headers: { Authorization: `Bearer ${value}` },
    });
    assert.equal(reused.status, 401);
  } finally {
    RevokedToken.exists = originalExists;
    RevokedToken.updateOne = originalUpdateOne;
  }
});

test("refresh fait tourner le cookie de session et refuse son rejeu", async () => {
  const originals = {
    findOneAndDelete: RefreshSession.findOneAndDelete,
    create: RefreshSession.create,
    findById: User.findById,
  };
  const userId = new mongoose.Types.ObjectId();
  const user = {
    _id: userId,
    id: String(userId),
    email: "refresh@example.com",
    emailVerified: true,
    toPublic: () => ({ id: String(userId), email: "refresh@example.com" }),
  };
  let sessionAvailable = true;
  const createdSessions = [];
  RefreshSession.findOneAndDelete = async () => {
    if (!sessionAvailable) return null;
    sessionAvailable = false;
    return { userId };
  };
  RefreshSession.create = async (session) => {
    createdSessions.push(session);
    return session;
  };
  User.findById = async () => user;

  try {
    const first = await fetch(`${base}/api/auth/refresh`, {
      method: "POST",
      headers: { Cookie: "gpc_refresh=previous-refresh-token" },
    });
    assert.equal(first.status, 200);
    assert.ok((await first.json()).token);
    const cookie = first.headers.get("set-cookie");
    assert.match(cookie, /gpc_refresh=[^;]+/);
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /SameSite=Lax/);
    assert.equal(createdSessions.length, 1);
    assert.notEqual(createdSessions[0].tokenHash, "previous-refresh-token");

    const replay = await fetch(`${base}/api/auth/refresh`, {
      method: "POST",
      headers: { Cookie: "gpc_refresh=previous-refresh-token" },
    });
    assert.equal(replay.status, 401);
    assert.match(replay.headers.get("set-cookie"), /Max-Age=0/);
  } finally {
    RefreshSession.findOneAndDelete = originals.findOneAndDelete;
    RefreshSession.create = originals.create;
    User.findById = originals.findById;
  }
});

test("les fonctions email signalent clairement l'absence de configuration SMTP", async () => {
  const originals = {
    host: process.env.MAIL_HOST,
    user: process.env.MAIL_USER,
    password: process.env.MAIL_PASSWORD,
    from: process.env.MAIL_FROM,
  };
  delete process.env.MAIL_HOST;
  delete process.env.MAIL_USER;
  delete process.env.MAIL_PASSWORD;
  delete process.env.MAIL_FROM;

  try {
    const response = await fetch(`${base}/api/auth/password-reset`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "someone@example.com" }),
    });
    assert.equal(response.status, 503);
  } finally {
    for (const [key, value] of Object.entries({
      MAIL_HOST: originals.host,
      MAIL_USER: originals.user,
      MAIL_PASSWORD: originals.password,
      MAIL_FROM: originals.from,
    })) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("l'indisponibilité de ClamAV est renvoyée avec un message JSON et bloque l'import", async () => {
  const originals = {
    revokedExists: RevokedToken.exists,
    clamavEnabled: process.env.CLAMAV_ENABLED,
    clamscanPath: process.env.CLAMSCAN_PATH,
  };
  RevokedToken.exists = async () => null;
  process.env.CLAMAV_ENABLED = "true";
  process.env.CLAMSCAN_PATH = path.join(
    path.dirname(process.execPath),
    `missing-clamscan-${crypto.randomUUID()}`,
  );
  const ownerId = new mongoose.Types.ObjectId();
  const secret = process.env.JWT_SECRET || "development-only-secret";
  const value = jwt.sign({ sub: String(ownerId) }, secret, { expiresIn: "2h" });

  try {
    const form = new FormData();
    form.set("audio", new Blob(["audio"], { type: "audio/wav" }), "scan-test.wav");
    const response = await fetch(`${base}/api/tracks`, {
      method: "POST",
      headers: { Authorization: `Bearer ${value}` },
      body: form,
    });
    assert.equal(response.status, 503);
    assert.match((await response.json()).message, /analyse antivirus est indisponible/);
  } finally {
    RevokedToken.exists = originals.revokedExists;
    if (originals.clamavEnabled === undefined) delete process.env.CLAMAV_ENABLED;
    else process.env.CLAMAV_ENABLED = originals.clamavEnabled;
    if (originals.clamscanPath === undefined) delete process.env.CLAMSCAN_PATH;
    else process.env.CLAMSCAN_PATH = originals.clamscanPath;
  }
});

test("suppression de compte vérifie le mot de passe et supprime les données associées", async () => {
  const methods = [
    [RevokedToken, "exists"],
    [RevokedToken, "updateOne"],
    [RevokedToken, "deleteMany"],
    [User, "findById"],
    [Track, "find"],
    [Track, "deleteMany"],
    [Track, "updateMany"],
    [StudioProject, "find"],
    [StudioProject, "deleteMany"],
    [StudioProject, "updateMany"],
    [StudioUpload, "find"],
    [StudioUpload, "deleteMany"],
    [Favorite, "deleteMany"],
    [LibraryEntry, "deleteMany"],
    [StudioFavorite, "deleteMany"],
    [Playlist, "deleteMany"],
    [Playlist, "updateMany"],
    [Notification, "deleteMany"],
    [Friendship, "deleteMany"],
    [Block, "deleteMany"],
    [SocialEvent, "deleteMany"],
    [SocialEvent, "updateMany"],
    [ListeningHistory, "deleteMany"],
    [ListeningEvent, "deleteMany"],
    [RefreshSession, "deleteMany"],
    [AuthActionToken, "deleteMany"],
  ];
  const originals = methods.map(([model, method]) => [model, method, model[method]]);
  const originalDatabase = mongoose.connection.db;
  const originalGridFSBucket = Object.getOwnPropertyDescriptor(mongoose.mongo, "GridFSBucket");
  const userId = new mongoose.Types.ObjectId();
  const trackId = new mongoose.Types.ObjectId();
  const trackAudioId = new mongoose.Types.ObjectId();
  const projectId = new mongoose.Types.ObjectId();
  const uploadAudioId = new mongoose.Types.ObjectId();
  const deletedFiles = [];
  let accountDeleted = false;
  let ownedTrackDeletionFilter;
  const secret = process.env.JWT_SECRET || "development-only-secret";
  const value = jwt.sign({ sub: String(userId) }, secret, { expiresIn: "2h" });

  for (const [model, method] of methods) {
    model[method] = async () => ({ deletedCount: 1 });
  }
  RevokedToken.exists = async () => null;
  RevokedToken.updateOne = async () => ({ acknowledged: true });
  User.findById = () => ({
    select: async (fields) => {
      assert.equal(fields, "+passwordHash");
      return {
        verifyPassword: async (password) => password === "CorrectPassword123",
        deleteOne: async () => { accountDeleted = true; },
      };
    },
  });
  Track.find = (filter) => {
    assert.deepEqual(filter, { ownerId: String(userId) });
    return {
      select: async () => [{ _id: trackId, id: String(trackId), audioFileId: trackAudioId }],
    };
  };
  Track.deleteMany = async (filter) => {
    ownedTrackDeletionFilter = filter;
    return { deletedCount: 1 };
  };
  StudioProject.find = () => ({ select: async () => [{ _id: projectId }] });
  StudioUpload.find = () => ({
    select: async () => [{ audioFileId: uploadAudioId }],
  });

  class FakeGridFSBucket {
    find() {
      return { hasNext: async () => true };
    }

    async delete(fileId) {
      deletedFiles.push(String(fileId));
    }
  }
  mongoose.connection.db = {};
  Object.defineProperty(mongoose.mongo, "GridFSBucket", {
    configurable: true,
    writable: true,
    value: FakeGridFSBucket,
  });

  try {
    const response = await fetch(`${base}/api/users/me`, {
      method: "DELETE",
      headers: {
        Authorization: `Bearer ${value}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ password: "CorrectPassword123", confirmation: "SUPPRIMER" }),
    });
    assert.equal(response.status, 204);
    assert.equal(accountDeleted, true);
    assert.deepEqual(ownedTrackDeletionFilter, { ownerId: String(userId) });
    assert.deepEqual(deletedFiles.sort(), [String(trackAudioId), String(uploadAudioId)].sort());
    assert.match(response.headers.get("set-cookie"), /Max-Age=0/);
  } finally {
    for (const [model, method, original] of originals) model[method] = original;
    mongoose.connection.db = originalDatabase;
    Object.defineProperty(mongoose.mongo, "GridFSBucket", originalGridFSBucket);
  }
});

test("suppression authentifiée efface la piste MongoDB et le fichier audio", async () => {
  const originalFindOne = Track.findOne;
  const originalDeleteOne = Track.deleteOne;
  const originalExists = RevokedToken.exists;
  const ownerId = new mongoose.Types.ObjectId();
  const trackId = new mongoose.Types.ObjectId();
  const storedName = `${crypto.randomUUID()}.mp3`;
  const audioPath = path.resolve("data/uploads", storedName);
  const track = { _id: trackId, id: String(trackId), storedName };
  const filter = { _id: trackId, ownerId: String(ownerId) };
  const secret = process.env.JWT_SECRET || "development-only-secret";
  const value = jwt.sign({ sub: String(ownerId) }, secret, { expiresIn: "2h" });

  Track.findOne = (query) => {
    assert.deepEqual(query, { _id: String(trackId), ownerId: String(ownerId) });
    return { select: async (fields) => {
      assert.equal(fields, "+storedName +audioFileId");
      return track;
    } };
  };
  Track.deleteOne = async (query) => {
    assert.deepEqual(query, filter);
    return { deletedCount: 1 };
  };
  RevokedToken.exists = async () => null;

  try {
    await fsPromises.mkdir(path.dirname(audioPath), { recursive: true });
    await fsPromises.writeFile(audioPath, "audio test");
    const response = await fetch(`${base}/api/tracks/${trackId}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${value}` },
    });
    assert.equal(response.status, 204);
    assert.equal(await fsPromises.stat(audioPath).then(() => true, () => false), false);
  } finally {
    Track.findOne = originalFindOne;
    Track.deleteOne = originalDeleteOne;
    RevokedToken.exists = originalExists;
    await fsPromises.unlink(audioPath).catch((error) => {
      if (error.code !== "ENOENT") throw error;
    });
  }
});

test("restaure le fichier audio si la suppression MongoDB échoue", async () => {
  const originalFindOne = Track.findOne;
  const originalDeleteOne = Track.deleteOne;
  const originalExists = RevokedToken.exists;
  const ownerId = new mongoose.Types.ObjectId();
  const trackId = new mongoose.Types.ObjectId();
  const storedName = `${crypto.randomUUID()}.mp3`;
  const audioPath = path.resolve("data/uploads", storedName);
  const track = { _id: trackId, id: String(trackId), storedName };
  const secret = process.env.JWT_SECRET || "development-only-secret";
  const value = jwt.sign({ sub: String(ownerId) }, secret, { expiresIn: "2h" });

  Track.findOne = () => ({ select: async () => track });
  Track.deleteOne = async () => {
    throw new Error("Simulated database failure");
  };
  RevokedToken.exists = async () => null;

  try {
    await fsPromises.mkdir(path.dirname(audioPath), { recursive: true });
    await fsPromises.writeFile(audioPath, "audio test");
    const response = await fetch(`${base}/api/tracks/${trackId}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${value}` },
    });
    assert.equal(response.status, 500);
    assert.equal(await fsPromises.readFile(audioPath, "utf8"), "audio test");
  } finally {
    Track.findOne = originalFindOne;
    Track.deleteOne = originalDeleteOne;
    RevokedToken.exists = originalExists;
    await fsPromises.unlink(audioPath).catch((error) => {
      if (error.code !== "ENOENT") throw error;
    });
  }
});

test("stocke un upload audio dans GridFS et le restitue avec l'autorisation du propriétaire", async () => {
  const originalCreate = Track.create;
  const originalFindOne = Track.findOne;
  const originalExists = RevokedToken.exists;
  const originalUserFindById = User.findById;
  const originalDatabase = mongoose.connection.db;
  const originalGridFSBucket = Object.getOwnPropertyDescriptor(mongoose.mongo, "GridFSBucket");
  const database = {};
  const files = new Map();
  const ownerId = new mongoose.Types.ObjectId();
  const trackId = new mongoose.Types.ObjectId();
  const secret = process.env.JWT_SECRET || "development-only-secret";
  const value = jwt.sign({ sub: String(ownerId) }, secret, { expiresIn: "2h" });

  class FakeGridFSBucket {
    constructor(actualDatabase, options) {
      assert.equal(actualDatabase, database);
      assert.equal(options.bucketName, "trackAudio");
    }

    openUploadStream(filename, { id, contentType, metadata }) {
      assert.equal(contentType, "audio/wav");
      assert.equal(metadata.ownerId, String(ownerId));
      const chunks = [];
      return new Writable({
        write(chunk, _encoding, callback) {
          chunks.push(Buffer.from(chunk));
          callback();
        },
        final(callback) {
          files.set(String(id), { filename, contentType, bytes: Buffer.concat(chunks) });
          callback();
        },
      });
    }

    openDownloadStream(id) {
      return Readable.from([files.get(String(id)).bytes]);
    }
  }

  Object.defineProperty(mongoose.mongo, "GridFSBucket", {
    configurable: true,
    writable: true,
    value: FakeGridFSBucket,
  });
  mongoose.connection.db = database;
  RevokedToken.exists = async () => null;
  User.findById = () => ({ select: async () => ({ profileVisibility: "public" }) });
  Track.create = async (document) => {
    assert.equal(document.ownerId, String(ownerId));
    assert.ok(document.audioFileId instanceof mongoose.Types.ObjectId);
    const stored = { ...document, id: String(trackId) };
    return {
      id: String(trackId),
      toPublic: () => ({
        id: String(trackId),
        ownerId: String(ownerId),
        title: stored.title,
        originalName: stored.originalName,
        mimeType: stored.mimeType,
        size: stored.size,
        bpm: stored.bpm,
        key: stored.key,
        tuning: stored.tuning,
        genre: stored.genre,
        level: stored.level,
        waveform: stored.waveform,
      }),
    };
  };
  Track.findOne = (query) => {
    assert.deepEqual(query, { _id: String(trackId), ownerId: String(ownerId) });
    return {
      select: async (fields) => {
        assert.equal(fields, "+storedName +audioFileId");
        return {
          id: String(trackId),
          mimeType: "audio/wav",
          audioFileId: [...files.keys()][0],
        };
      },
    };
  };

  try {
    const form = new FormData();
    form.set("audio", new Blob(["shared audio"], { type: "audio/wav" }), "sample.wav");
    form.set("title", "sample-3s-96khz.wav");
    form.set("bpm", "96");
    form.set("key", "Do majeur");
    form.set("waveform", JSON.stringify(Array.from({ length: 128 }, (_, index) => index / 128)));
    form.set("tuning", "E standard");
    form.set("genre", "Blues");
    form.set("level", "debutant");
    const upload = await fetch(`${base}/api/tracks`, {
      method: "POST",
      headers: new Headers({ authorization: ["Bearer", value].join(" ") }),
      body: form,
    });
    assert.equal(upload.status, 201);
    const uploadedTrack = await upload.json();
    assert.equal(uploadedTrack.title, "sample-3s-96khz.wav");
    assert.equal(uploadedTrack.bpm, 96);
    assert.equal(uploadedTrack.key, "Do majeur");
    assert.equal(uploadedTrack.tuning, "E standard");
    assert.equal(uploadedTrack.genre, "Blues");
    assert.equal(uploadedTrack.level, "debutant");
    assert.equal(uploadedTrack.waveform.length, 128);
    assert.equal(files.size, 1);
    assert.equal([...files.values()][0].bytes.toString(), "shared audio");

    const audio = await fetch(`${base}/api/tracks/${trackId}/audio`, {
      headers: new Headers({ authorization: ["Bearer", value].join(" ") }),
    });
    assert.equal(audio.status, 200);
    assert.equal(audio.headers.get("content-type"), "audio/wav");
    assert.equal(await audio.text(), "shared audio");
  } finally {
    Track.create = originalCreate;
    Track.findOne = originalFindOne;
    RevokedToken.exists = originalExists;
    User.findById = originalUserFindById;
    mongoose.connection.db = originalDatabase;
    Object.defineProperty(mongoose.mongo, "GridFSBucket", originalGridFSBucket);
  }
});
