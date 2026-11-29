import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import jwt from "jsonwebtoken";
import { Readable, Writable } from "node:stream";
import { createApp } from "../src/app.js";
import { Track } from "../src/models/Track.js";
import { Favorite } from "../src/models/Favorite.js";
import { RevokedToken } from "../src/models/RevokedToken.js";
import { StudioProject } from "../src/models/StudioProject.js";
import { StudioUpload } from "../src/models/StudioUpload.js";
import { StudioFavorite } from "../src/models/StudioFavorite.js";
import { parseProjectUpdate } from "../src/studio-routes.js";

let server, base;
const secret = process.env.JWT_SECRET || "development-only-secret";
const originalRevokedExists = RevokedToken.exists;

function authHeaders(userId, extra = {}) {
  const value = jwt.sign({ sub: String(userId) }, secret, { expiresIn: "2h" });
  return { Authorization: `Bearer ${value}`, ...extra };
}

/** Remplace temporairement des méthodes statiques et les restaure après le test. */
function stub(t, target, name, implementation) {
  const original = target[name];
  target[name] = implementation;
  t.after(() => {
    target[name] = original;
  });
}

/** Simule une requête Mongoose chaînée (`find().select().lean()`). */
function chain(result) {
  const query = {
    select: () => query,
    lean: async () => result,
    sort: async () => result,
  };
  return query;
}

function libraryTrack(trackId, overrides = {}) {
  return {
    clipId: "clip-1",
    source: "library",
    libraryTrackId: String(trackId),
    name: "Basse",
    offsetMs: 1500,
    startTrimMs: 200,
    endTrimMs: 8000,
    volume: 0.8,
    muted: false,
    effects: { bass: 3, treble: -2, echo: { enabled: true, delay: 0.25, feedback: 0.4 }, reverb: { enabled: false, mix: 0.3 }, fadeIn: 500, fadeOut: 1000 },
    ...overrides,
  };
}

test.before(async () => {
  RevokedToken.exists = async () => null;
  server = createApp().listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

test.after(() => {
  RevokedToken.exists = originalRevokedExists;
  server.close();
});

test("validation : refuse plus de 4 pistes, sources et découpes invalides", () => {
  const trackId = new mongoose.Types.ObjectId();
  const tracks = Array.from({ length: 5 }, (_, i) => libraryTrack(trackId, { clipId: `c${i}` }));
  assert.throws(() => parseProjectUpdate({ tracks }), /plus de 4 pistes/);
  assert.throws(() => parseProjectUpdate({ tracks: [libraryTrack(trackId, { source: "web" })] }), /source invalide/);
  assert.throws(() => parseProjectUpdate({ tracks: [libraryTrack("pas-un-id")] }), /bibliothèque invalide/);
  assert.throws(() => parseProjectUpdate({ tracks: [libraryTrack(trackId, { endTrimMs: 100 })] }), /fin de découpe/);
  assert.throws(() => parseProjectUpdate({ tracks: [libraryTrack(trackId, { volume: "fort" })] }), /volume/);
  assert.throws(
    () => parseProjectUpdate({ tracks: [libraryTrack(trackId), libraryTrack(trackId)] }),
    /même identifiant/,
  );
  assert.throws(() => parseProjectUpdate({}), /Aucune modification/);
  assert.throws(() => parseProjectUpdate({ name: "  " }), /nom du projet/);
});

test("validation : ne conserve que les champs connus d'une piste", () => {
  const trackId = new mongoose.Types.ObjectId();
  const { tracks } = parseProjectUpdate({
    tracks: [{ ...libraryTrack(trackId), ownerId: "pirate", $where: "1", uploadId: "x" }],
  });
  assert.equal(tracks[0].ownerId, undefined);
  assert.equal(tracks[0].$where, undefined);
  assert.equal(tracks[0].uploadId, null);
  assert.equal(tracks[0].effects.echo.delay, 0.25);
});

test("schéma StudioProject : limites des réglages et source obligatoire", () => {
  const ownerId = new mongoose.Types.ObjectId();
  const project = new StudioProject({
    ownerId,
    name: "Démo",
    tracks: [{ clipId: "a", source: "library", name: "Piste", volume: 5 }],
  });
  const error = project.validateSync();
  assert.ok(error.errors["tracks.0.volume"], "le volume au-delà de 2 doit être refusé");
  assert.ok(error.errors["tracks.0.libraryTrackId"], "une piste de bibliothèque exige son identifiant");
});

test("les routes du studio exigent une authentification", async () => {
  const response = await fetch(`${base}/api/studio/projects`);
  assert.equal(response.status, 401);
  const upload = await fetch(`${base}/api/studio/uploads`, { method: "POST" });
  assert.equal(upload.status, 401);
});

test("GET /api/studio/projects ne renvoie que les projets de l'utilisateur", async (t) => {
  const userId = new mongoose.Types.ObjectId();
  const project = new StudioProject({ ownerId: userId, name: "Mon mix" });
  stub(t, StudioProject, "find", (filter) => {
    assert.deepEqual(filter, { ownerId: String(userId) });
    return chain([project]);
  });

  const response = await fetch(`${base}/api/studio/projects`, { headers: authHeaders(userId) });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.length, 1);
  assert.equal(body[0].name, "Mon mix");
  assert.equal(body[0].trackCount, 0);
});

test("POST /api/studio/projects attribue le projet à l'utilisateur du JWT", async (t) => {
  const userId = new mongoose.Types.ObjectId();
  stub(t, StudioProject, "create", async (document) => {
    assert.equal(document.ownerId, String(userId));
    return new StudioProject(document);
  });

  const response = await fetch(`${base}/api/studio/projects`, {
    method: "POST",
    headers: authHeaders(userId, { "Content-Type": "application/json" }),
    body: JSON.stringify({ name: "  Nouveau projet ", ownerId: new mongoose.Types.ObjectId() }),
  });
  assert.equal(response.status, 201);
  const body = await response.json();
  assert.equal(body.name, "Nouveau projet");
  assert.deepEqual(body.tracks, []);

  const invalid = await fetch(`${base}/api/studio/projects`, {
    method: "POST",
    headers: authHeaders(userId, { "Content-Type": "application/json" }),
    body: JSON.stringify({ name: "" }),
  });
  assert.equal(invalid.status, 400);
});

test("GET /api/studio/projects/:id refuse le projet d'un autre utilisateur", async (t) => {
  const userId = new mongoose.Types.ObjectId();
  const projectId = new mongoose.Types.ObjectId();
  stub(t, StudioProject, "findOne", async (filter) => {
    assert.deepEqual(filter, { _id: String(projectId), ownerId: String(userId) });
    return null;
  });

  const response = await fetch(`${base}/api/studio/projects/${projectId}`, { headers: authHeaders(userId) });
  assert.equal(response.status, 404);
  const invalid = await fetch(`${base}/api/studio/projects/pas-un-id`, { headers: authHeaders(userId) });
  assert.equal(invalid.status, 404);
});

test("PUT /api/studio/projects/:id enregistre pistes, positions, découpes et effets", async (t) => {
  const userId = new mongoose.Types.ObjectId();
  const trackId = new mongoose.Types.ObjectId();
  const uploadId = new mongoose.Types.ObjectId();
  const project = new StudioProject({ ownerId: userId, name: "Avant" });
  let saved = false;
  project.save = async function () {
    await this.validate();
    saved = true;
    return this;
  };
  stub(t, StudioProject, "findOne", async () => project);
  stub(t, Favorite, "find", () => chain([]));
  stub(t, Track, "find", (filter) => {
    assert.deepEqual(filter.$or, [{ ownerId: String(userId) }, { visibility: "public" }]);
    return chain([{ _id: trackId }]);
  });
  stub(t, StudioUpload, "find", (filter) => {
    assert.equal(filter.ownerId, String(userId));
    return chain([{ _id: uploadId }]);
  });

  const tracks = [
    libraryTrack(trackId),
    { clipId: "clip-2", source: "upload", uploadId: String(uploadId), name: "Voix", offsetMs: 0 },
  ];
  const response = await fetch(`${base}/api/studio/projects/${project.id}`, {
    method: "PUT",
    headers: authHeaders(userId, { "Content-Type": "application/json" }),
    body: JSON.stringify({ name: "Après", tracks }),
  });
  assert.equal(response.status, 200);
  assert.ok(saved);
  const body = await response.json();
  assert.equal(body.name, "Après");
  assert.equal(body.tracks.length, 2);
  assert.equal(body.tracks[0].offsetMs, 1500);
  assert.equal(body.tracks[0].startTrimMs, 200);
  assert.equal(body.tracks[0].endTrimMs, 8000);
  assert.equal(body.tracks[0].effects.bass, 3);
  assert.equal(body.tracks[0].effects.echo.enabled, true);
  assert.equal(body.tracks[0].effects.fadeOut, 1000);
  assert.equal(body.tracks[1].uploadId, String(uploadId));
  assert.equal(body.tracks[1].volume, 1);
});

test("PUT refuse une piste de bibliothèque ou un import qui n'appartient pas à l'utilisateur", async (t) => {
  const userId = new mongoose.Types.ObjectId();
  const project = new StudioProject({ ownerId: userId, name: "Projet" });
  project.save = async () => assert.fail("le projet ne doit pas être enregistré");
  stub(t, StudioProject, "findOne", async () => project);
  stub(t, Favorite, "find", () => chain([]));
  stub(t, Track, "find", () => chain([]));
  stub(t, StudioUpload, "find", () => chain([]));

  const foreignTrack = await fetch(`${base}/api/studio/projects/${project.id}`, {
    method: "PUT",
    headers: authHeaders(userId, { "Content-Type": "application/json" }),
    body: JSON.stringify({ tracks: [libraryTrack(new mongoose.Types.ObjectId())] }),
  });
  assert.equal(foreignTrack.status, 404);

  const foreignUpload = await fetch(`${base}/api/studio/projects/${project.id}`, {
    method: "PUT",
    headers: authHeaders(userId, { "Content-Type": "application/json" }),
    body: JSON.stringify({
      tracks: [{ clipId: "u", source: "upload", uploadId: String(new mongoose.Types.ObjectId()), name: "Import" }],
    }),
  });
  assert.equal(foreignUpload.status, 404);
});

test("PUT renvoie 400 quand un réglage sort des limites", async (t) => {
  const userId = new mongoose.Types.ObjectId();
  const trackId = new mongoose.Types.ObjectId();
  const project = new StudioProject({ ownerId: userId, name: "Projet" });
  project.save = async function () {
    await this.validate();
    return this;
  };
  stub(t, StudioProject, "findOne", async () => project);
  stub(t, Favorite, "find", () => chain([]));
  stub(t, Track, "find", () => chain([{ _id: trackId }]));

  const response = await fetch(`${base}/api/studio/projects/${project.id}`, {
    method: "PUT",
    headers: authHeaders(userId, { "Content-Type": "application/json" }),
    body: JSON.stringify({ tracks: [libraryTrack(trackId, { effects: { bass: 40 } })] }),
  });
  assert.equal(response.status, 400);
});

test("DELETE /api/studio/projects/:id supprime uniquement un projet de l'utilisateur", async (t) => {
  const userId = new mongoose.Types.ObjectId();
  const projectId = new mongoose.Types.ObjectId();
  const calls = [];
  const cleaned = [];
  stub(t, StudioFavorite, "deleteMany", async (filter) => {
    cleaned.push(String(filter.projectId));
    return { deletedCount: 0 };
  });
  stub(t, StudioProject, "findOneAndDelete", async (filter) => {
    calls.push(filter);
    return calls.length === 1 ? new StudioProject({ _id: projectId, ownerId: userId, name: "À jeter" }) : null;
  });

  const deleted = await fetch(`${base}/api/studio/projects/${projectId}`, {
    method: "DELETE",
    headers: authHeaders(userId),
  });
  assert.equal(deleted.status, 204);
  assert.deepEqual(calls[0], { _id: String(projectId), ownerId: String(userId) });
  assert.deepEqual(cleaned, [String(projectId)], "les favoris de la création sont supprimés");

  const missing = await fetch(`${base}/api/studio/projects/${projectId}`, {
    method: "DELETE",
    headers: authHeaders(userId),
  });
  assert.equal(missing.status, 404);
});

test("POST /api/studio/uploads refuse un fichier qui n'est pas un MP3", async () => {
  const userId = new mongoose.Types.ObjectId();
  const form = new FormData();
  form.set("audio", new Blob(["RIFF"], { type: "audio/wav" }), "son.wav");
  const response = await fetch(`${base}/api/studio/uploads`, {
    method: "POST",
    headers: authHeaders(userId),
    body: form,
  });
  assert.equal(response.status, 400);
  assert.match((await response.json()).message, /MP3/);
});

test("un MP3 importé est stocké dans GridFS au nom de l'utilisateur et lisible par lui seul", async (t) => {
  const ownerId = new mongoose.Types.ObjectId();
  const otherId = new mongoose.Types.ObjectId();
  const files = new Map();
  const originalDatabase = mongoose.connection.db;
  const originalBucket = Object.getOwnPropertyDescriptor(mongoose.mongo, "GridFSBucket");
  let stored;

  class FakeGridFSBucket {
    openUploadStream(_filename, { id, metadata }) {
      assert.equal(metadata.ownerId, String(ownerId));
      const chunks = [];
      return new Writable({
        write(chunk, _encoding, callback) {
          chunks.push(Buffer.from(chunk));
          callback();
        },
        final(callback) {
          files.set(String(id), Buffer.concat(chunks));
          callback();
        },
      });
    }

    openDownloadStream(id) {
      return Readable.from([files.get(String(id))]);
    }
  }

  Object.defineProperty(mongoose.mongo, "GridFSBucket", { configurable: true, writable: true, value: FakeGridFSBucket });
  mongoose.connection.db = {};
  t.after(() => {
    mongoose.connection.db = originalDatabase;
    Object.defineProperty(mongoose.mongo, "GridFSBucket", originalBucket);
  });
  stub(t, StudioUpload, "create", async (document) => {
    assert.equal(document.ownerId, String(ownerId));
    stored = new StudioUpload(document);
    return stored;
  });
  stub(t, StudioUpload, "findOne", (filter) => ({
    select: async () => (String(filter.ownerId) === String(ownerId) ? stored : null),
  }));

  const form = new FormData();
  form.set("audio", new Blob(["ID3 mp3 bytes"], { type: "audio/mpeg" }), "Ma voix.mp3");
  const upload = await fetch(`${base}/api/studio/uploads`, { method: "POST", headers: authHeaders(ownerId), body: form });
  assert.equal(upload.status, 201);
  const body = await upload.json();
  assert.equal(body.name, "Ma voix");
  assert.equal(body.audioFileId, undefined, "l'identifiant GridFS n'est pas exposé");

  const own = await fetch(`${base}/api/studio/uploads/${body.id}/audio`, { headers: authHeaders(ownerId) });
  assert.equal(own.status, 200);
  assert.equal(await own.text(), "ID3 mp3 bytes");

  const foreign = await fetch(`${base}/api/studio/uploads/${body.id}/audio`, { headers: authHeaders(otherId) });
  assert.equal(foreign.status, 404);
});
