import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import jwt from "jsonwebtoken";
import { Writable } from "node:stream";
import { createApp } from "../src/app.js";
import { Track } from "../src/models/Track.js";
import { RevokedToken } from "../src/models/RevokedToken.js";
import { Block } from "../src/models/Block.js";
import { Friendship } from "../src/models/Friendship.js";
import { User } from "../src/models/User.js";
import { detectImageType, MAX_COVER_SIZE } from "../src/cover-image.js";

let server, base;
const secret = process.env.JWT_SECRET || "development-only-secret";
const originalRevokedExists = RevokedToken.exists;
const id = () => new mongoose.Types.ObjectId();

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(24, 1)]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(24, 2)]);
const WEBP = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBP"), Buffer.alloc(16)]);

function headers(userId) {
  return { Authorization: `Bearer ${jwt.sign({ sub: String(userId) }, secret, { expiresIn: "2h" })}` };
}

function stub(t, target, name, implementation) {
  const original = target[name];
  target[name] = implementation;
  t.after(() => {
    target[name] = original;
  });
}

/** Remplace GridFS par un stockage en mémoire et renvoie les fichiers « stockés ». */
function fakeGridFS(t) {
  const files = new Map();
  const originalDatabase = mongoose.connection.db;
  const originalBucket = Object.getOwnPropertyDescriptor(mongoose.mongo, "GridFSBucket");
  class FakeGridFSBucket {
    openUploadStream(_name, { id: fileId }) {
      return new Writable({
        write(_chunk, _encoding, callback) {
          callback();
        },
        final(callback) {
          files.set(String(fileId), true);
          callback();
        },
      });
    }

    async delete(fileId) {
      files.delete(String(fileId));
    }
  }
  Object.defineProperty(mongoose.mongo, "GridFSBucket", { configurable: true, writable: true, value: FakeGridFSBucket });
  mongoose.connection.db = {};
  t.after(() => {
    mongoose.connection.db = originalDatabase;
    Object.defineProperty(mongoose.mongo, "GridFSBucket", originalBucket);
  });
  return files;
}

function trackForm(cover, coverType = "image/png", coverName = "pochette.png") {
  const form = new FormData();
  form.set("audio", new Blob(["fake mp3"], { type: "audio/mpeg" }), "son.mp3");
  form.set("title", "Avec pochette");
  if (cover) form.set("cover", new Blob([cover], { type: coverType }), coverName);
  return form;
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

test("detectImageType reconnaît JPEG, PNG et WebP d'après leurs octets", () => {
  assert.equal(detectImageType(JPEG), "image/jpeg");
  assert.equal(detectImageType(PNG), "image/png");
  assert.equal(detectImageType(WEBP), "image/webp");
  assert.equal(detectImageType(Buffer.from("<svg onload=alert(1)>")), null);
});

test("un nouveau morceau n'a pas de pochette par défaut et n'expose jamais ses octets", () => {
  const track = new Track({ ownerId: id(), title: "t", originalName: "t.mp3", mimeType: "audio/mpeg", size: 1, coverImage: PNG, coverMimeType: "image/png", hasCover: true });
  const json = track.toPublic();
  assert.equal(json.hasCover, true);
  assert.equal(json.coverImage, undefined);
  assert.equal(new Track({ ownerId: id(), title: "t", originalName: "t.mp3", mimeType: "audio/mpeg", size: 1 }).hasCover, false);
});

test("POST /api/tracks enregistre la pochette choisie à l'import", async (t) => {
  const owner = id();
  fakeGridFS(t);
  stub(t, User, "findById", () => ({
    select: async () => ({ profileVisibility: "public" }),
  }));
  stub(t, Friendship, "find", () => ({ lean: async () => [] }));
  let created;
  stub(t, Track, "create", async (document) => {
    created = document;
    return new Track({ ...document, _id: id() });
  });

  const response = await fetch(`${base}/api/tracks`, { method: "POST", headers: headers(owner), body: trackForm(PNG) });
  assert.equal(response.status, 201);
  const body = await response.json();
  assert.equal(body.hasCover, true);
  assert.equal(body.coverImage, undefined, "les octets de l'image ne sont pas renvoyés");
  assert.equal(created.coverMimeType, "image/png");
  assert.ok(Buffer.from(created.coverImage).equals(PNG));
});

test("POST /api/tracks sans pochette reste possible", async (t) => {
  fakeGridFS(t);
  stub(t, User, "findById", () => ({
    select: async () => ({ profileVisibility: "public" }),
  }));
  stub(t, Friendship, "find", () => ({ lean: async () => [] }));
  stub(t, Track, "create", async (document) => {
    assert.equal(document.hasCover, undefined);
    return new Track({ ...document, _id: id() });
  });
  const response = await fetch(`${base}/api/tracks`, { method: "POST", headers: headers(id()), body: trackForm(null) });
  assert.equal(response.status, 201);
  assert.equal((await response.json()).hasCover, false);
});

test("POST /api/tracks refuse une fausse image, un mauvais format ou une pochette trop lourde", async (t) => {
  const files = fakeGridFS(t);
  stub(t, Track, "create", async () => assert.fail("aucune piste ne doit être créée"));

  const disguised = await fetch(`${base}/api/tracks`, {
    method: "POST", headers: headers(id()), body: trackForm(Buffer.from("pas une image du tout"), "image/png"),
  });
  assert.equal(disguised.status, 400);

  const gif = await fetch(`${base}/api/tracks`, {
    method: "POST", headers: headers(id()), body: trackForm(Buffer.from("GIF89a..."), "image/gif", "anim.gif"),
  });
  assert.equal(gif.status, 400);

  const heavy = Buffer.concat([PNG, Buffer.alloc(MAX_COVER_SIZE)]);
  const tooBig = await fetch(`${base}/api/tracks`, { method: "POST", headers: headers(id()), body: trackForm(heavy) });
  assert.equal(tooBig.status, 400);
  assert.match((await tooBig.json()).message, /2 Mo/);
  assert.equal(files.size, 0, "aucun audio n'est stocké quand la pochette est refusée");
});

test("GET /api/tracks/:id/cover : réservé au propriétaire ou à un morceau public", async (t) => {
  const viewer = id();
  const owner = id();
  const trackId = id();
  stub(t, Track, "findById", () => ({
    select: async () => ({
      _id: trackId,
      ownerId: owner,
      visibility: "public",
      coverImage: PNG,
      coverMimeType: "image/png",
    }),
  }));
  stub(t, Block, "exists", async () => false);
  stub(t, Friendship, "exists", async () => false);
  stub(t, User, "findById", () => ({
    select: async () => ({ profileVisibility: "public" }),
  }));
  const response = await fetch(`${base}/api/tracks/${trackId}/cover`, { headers: headers(viewer) });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "image/png");
  assert.ok(Buffer.from(await response.arrayBuffer()).equals(PNG));
  Track.findById = () => ({ select: async () => null });
  assert.equal((await fetch(`${base}/api/tracks/${trackId}/cover`, { headers: headers(viewer) })).status, 404);
});

test("PUT et DELETE /api/tracks/:id/cover ne modifient que les morceaux de l'utilisateur", async (t) => {
  const owner = id();
  const trackId = id();
  const updates = [];
  stub(t, Track, "findOneAndUpdate", async (filter, update) => {
    assert.deepEqual(filter, { _id: String(trackId), ownerId: String(owner) });
    updates.push(update);
    return new Track({ _id: trackId, ownerId: owner, title: "t", originalName: "t.mp3", mimeType: "audio/mpeg", size: 1, hasCover: update.$set.hasCover });
  });

  const form = new FormData();
  form.set("cover", new Blob([JPEG], { type: "image/jpeg" }), "cover.jpg");
  const put = await fetch(`${base}/api/tracks/${trackId}/cover`, { method: "PUT", headers: headers(owner), body: form });
  assert.equal(put.status, 200);
  assert.equal((await put.json()).hasCover, true);
  assert.equal(updates[0].$set.coverMimeType, "image/jpeg");

  const removed = await fetch(`${base}/api/tracks/${trackId}/cover`, { method: "DELETE", headers: headers(owner) });
  assert.equal(removed.status, 200);
  assert.equal((await removed.json()).hasCover, false);
  assert.deepEqual(updates[1].$unset, { coverImage: 1, coverMimeType: 1 });

  const empty = await fetch(`${base}/api/tracks/${trackId}/cover`, { method: "PUT", headers: headers(owner), body: new FormData() });
  assert.equal(empty.status, 400);
});
