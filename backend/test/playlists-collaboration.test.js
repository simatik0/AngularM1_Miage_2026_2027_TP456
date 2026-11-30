import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import jwt from "jsonwebtoken";
import { createApp } from "../src/app.js";
import { Playlist } from "../src/models/Playlist.js";
import { Track } from "../src/models/Track.js";
import { User } from "../src/models/User.js";
import { Block } from "../src/models/Block.js";
import { Friendship } from "../src/models/Friendship.js";
import { RevokedToken } from "../src/models/RevokedToken.js";

let server;
let base;
const secret = process.env.JWT_SECRET || "development-only-secret";
const ownerId = new mongoose.Types.ObjectId();
const memberId = new mongoose.Types.ObjectId();
const strangerId = new mongoose.Types.ObjectId();
const playlistId = new mongoose.Types.ObjectId();
const trackId = new mongoose.Types.ObjectId();

function request(path, userId, method = "GET", body) {
  return fetch(`${base}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${jwt.sign({ sub: String(userId) }, secret, { expiresIn: "2h" })}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

function mock(methods) {
  const originals = methods.map(([object, key]) => [object, key, object[key]]);
  for (const [object, key, replacement] of methods) object[key] = replacement;
  return () => { for (const [object, key, original] of originals) object[key] = original; };
}

function playlist(values = {}) {
  return new Playlist({
    _id: playlistId, ownerId, name: "Jam", collaboration: "invite",
    collaborators: [memberId], trackIds: [], ...values,
  });
}

function track(id, values = {}) {
  return new Track({
    _id: id, ownerId, title: "Morceau", originalName: "audio.mp3",
    mimeType: "audio/mpeg", size: 1, ...values,
  });
}

test.before(async () => {
  server = createApp().listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

test("un membre peut ajouter mais ne peut pas retirer une piste", async () => {
  const source = track(trackId, { ownerId: memberId });
  const shared = playlist();
  let updates = 0;
  const restore = mock([
    [RevokedToken, "exists", async () => false],
    [Block, "exists", async () => false],
    [Track, "findById", async () => source],
    [Track, "find", async () => [source]],
    [Playlist, "findOne", async () => shared],
    [Playlist, "findOneAndUpdate", async (filter, update) => {
      updates++;
      if (filter.ownerId) return null;
      assert.equal(String(filter.collaborators), String(memberId));
      assert.deepEqual(filter.collaboration.$in, ["invite", "open"]);
      assert.deepEqual(update, { $addToSet: { trackIds: String(trackId) } });
      shared.trackIds = [trackId];
      return shared;
    }],
  ]);
  try {
    const add = await request(`/api/playlists/${playlistId}/tracks`, memberId, "PUT", { trackId: String(trackId), action: "add" });
    assert.equal(add.status, 200);
    assert.deepEqual((await add.json()).trackIds, [String(trackId)]);
    const remove = await request(`/api/playlists/${playlistId}/tracks`, memberId, "PUT", { trackId: String(trackId), action: "remove" });
    assert.equal(remove.status, 404);
    assert.equal(updates, 3);
  } finally { restore(); }
});

test("une invitation est nécessaire pour rejoindre une playlist privée", async () => {
  const shared = playlist({ collaborators: [], invitations: [memberId] });
  const restore = mock([
    [RevokedToken, "exists", async () => false],
    [Block, "exists", async () => false],
    [Playlist, "findById", async () => shared],
    [User, "findById", () => ({ select: async () => ({ profileVisibility: "private" }) })],
    [Track, "find", async () => []],
    [Playlist, "findOneAndUpdate", async (filter, update) => {
      assert.deepEqual(filter.collaboration, { $ne: "none" });
      assert.equal(filter.invitations, String(memberId));
      assert.deepEqual(update.$addToSet, { collaborators: String(memberId) });
      shared.collaborators = [memberId];
      return shared;
    }],
  ]);
  try {
    assert.equal((await request(`/api/playlists/${playlistId}/join`, strangerId, "POST")).status, 404);
    const accepted = await request(`/api/playlists/${playlistId}/join`, memberId, "POST");
    assert.equal(accepted.status, 200);
    assert.equal((await accepted.json()).isOwner, false);
  } finally { restore(); }
});

test("une playlist ouverte publique peut être rejointe sans invitation", async () => {
  const shared = playlist({ collaborators: [], invitations: [], collaboration: "open", visibility: "public" });
  const restore = mock([
    [RevokedToken, "exists", async () => false],
    [Block, "exists", async () => false],
    [Playlist, "findById", async () => shared],
    [Track, "find", async () => []],
    [Playlist, "findOneAndUpdate", async (filter) => {
      assert.deepEqual(filter.collaboration, { $ne: "none" });
      assert.equal(filter.visibility, "public");
      shared.collaborators = [strangerId];
      return shared;
    }],
  ]);
  try {
    const response = await request(`/api/playlists/${playlistId}/join`, strangerId, "POST");
    assert.equal(response.status, 200);
    assert.equal((await response.json()).isOwner, false);
  } finally { restore(); }
});

test("les playlists ouvertes sont paginées et masquent les propriétaires bloqués", async () => {
  const rows = Array.from({ length: 51 }, (_, index) => playlist({
    _id: new mongoose.Types.ObjectId(), name: `Jam ${index}`,
    collaboration: "open", visibility: "public",
  }));
  const restore = mock([
    [RevokedToken, "exists", async () => false],
    [Block, "exists", async () => true],
    [Playlist, "find", () => ({
      sort() { return this; },
      skip(value) { assert.equal(value, 50); return this; },
      limit: async () => rows,
    })],
  ]);
  try {
    const response = await request("/api/playlists/open?page=2", memberId);
    assert.deepEqual(await response.json(), { items: [], page: 2, hasMore: true });
    assert.equal((await request("/api/playlists/open?page=0", memberId)).status, 400);
  } finally { restore(); }
});

test("seul le propriétaire peut ouvrir une playlist publique", async () => {
  const restore = mock([
    [RevokedToken, "exists", async () => false],
    [Playlist, "findOneAndUpdate", async (filter) => {
      assert.equal(filter.ownerId, String(memberId));
      assert.equal(filter.visibility, "public");
      return null;
    }],
  ]);
  try {
    const response = await request(`/api/playlists/${playlistId}/collaboration`, memberId, "PUT", { mode: "open" });
    assert.equal(response.status, 404);
  } finally { restore(); }
});

test("les suggestions classent les genres et tonalités communs devant les autres pistes accessibles", async () => {
  const current = track(trackId, { ownerId: memberId, genre: "Jazz", key: "C" });
  const match = track(new mongoose.Types.ObjectId(), { visibility: "public", genre: "Jazz", key: "C" });
  const other = track(new mongoose.Types.ObjectId(), { visibility: "public", genre: "Rock" });
  const shared = playlist({ trackIds: [trackId] });
  const restore = mock([
    [RevokedToken, "exists", async () => false],
    [Block, "exists", async () => false],
    [Friendship, "exists", async () => false],
    [User, "findById", () => ({ select: async () => ({ profileVisibility: "public" }) })],
    [Playlist, "findOne", async () => shared],
    [Track, "find", (filter) => {
      if (filter._id.$in) return Promise.resolve([current]);
      assert.equal(String(filter._id.$nin[0]), String(trackId));
      return { sort() { return this; }, limit: async () => [other, match] };
    }],
  ]);
  try {
    const response = await request(`/api/playlists/${playlistId}/suggestions`, memberId);
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).map((item) => item.id), [match.id, other.id]);
  } finally { restore(); }
});

test("les pistes privées inaccessibles ne figurent ni dans le contenu ni dans les suggestions", async () => {
  const publicId = new mongoose.Types.ObjectId();
  const privateId = new mongoose.Types.ObjectId();
  const publicTrack = track(publicId, { visibility: "public", genre: "Jazz" });
  const privateTrack = track(privateId, { visibility: "private" });
  const shared = playlist({ trackIds: [publicId, privateId] });
  const restore = mock([
    [RevokedToken, "exists", async () => false],
    [Block, "exists", async () => false],
    [Friendship, "exists", async () => false],
    [User, "findById", () => ({ select: async () => ({ profileVisibility: "public" }) })],
    [Playlist, "findOne", async () => shared],
    [Track, "find", (filter) => filter._id.$in
      ? Promise.resolve([publicTrack, privateTrack])
      : { sort() { return this; }, limit: async () => [privateTrack] }],
  ]);
  try {
    const content = await request(`/api/playlists/${playlistId}/content`, memberId);
    assert.equal(content.status, 200);
    const items = await content.json();
    assert.deepEqual(items.map((item) => item.id), [String(publicId)]);
    assert.equal(Object.hasOwn(items[0], "sharedWith"), false);
    const suggestions = await request(`/api/playlists/${playlistId}/suggestions`, memberId);
    assert.deepEqual(await suggestions.json(), []);
  } finally { restore(); }
});

test("un utilisateur bloqué ne peut pas consulter une playlist partagée", async () => {
  const restore = mock([
    [RevokedToken, "exists", async () => false],
    [Block, "exists", async () => true],
    [Playlist, "findOne", async () => playlist()],
  ]);
  try {
    const response = await request(`/api/playlists/${playlistId}/content`, memberId);
    assert.equal(response.status, 404);
  } finally { restore(); }
});

test("une playlist privée est illisible pour un tiers, une playlist publique collaborative expose ses membres", async () => {
  const filters = [];
  const privatePlaylist = playlist({ visibility: "private", collaborators: [memberId] });
  const publicPlaylist = playlist({ visibility: "public", collaboration: "open", collaborators: [memberId] });
  let current = privatePlaylist;
  const restore = mock([
    [RevokedToken, "exists", async () => false],
    [Block, "exists", async () => false],
    [Playlist, "findOne", async (filter) => {
      filters.push(filter);
      const allowed = filter.$or.some((clause) =>
        String(clause.ownerId ?? "") === String(current.ownerId) && String(clause.ownerId) === String(strangerId) ||
        (clause.collaborators && current.collaborators.some((id) => String(id) === String(clause.collaborators))) ||
        (clause.visibility === "public" && current.visibility === "public"));
      return allowed ? current : null;
    }],
    [User, "find", () => ({ select: async () => [
      { _id: ownerId, name: "Créateur", hasProfileImage: false },
      { _id: memberId, name: "Membre", hasProfileImage: true },
    ] })],
  ]);
  try {
    assert.equal((await request(`/api/playlists/${playlistId}/members`, strangerId)).status, 404);
    current = publicPlaylist;
    const response = await request(`/api/playlists/${playlistId}/members`, strangerId);
    assert.equal(response.status, 200);
    const members = await response.json();
    assert.deepEqual(members.map((member) => member.role), ["owner", "member"]);
    assert.equal(members[1].hasProfileImage, true);
  } finally { restore(); }
});

test("seul un ami peut être invité et une playlist personnelle ne peut pas inviter", async () => {
  const friend = new mongoose.Types.ObjectId();
  let friends = false;
  const restore = mock([
    [RevokedToken, "exists", async () => false],
    [Block, "exists", async () => false],
    [User, "findById", () => ({ select: async () => ({ _id: friend }) })],
    [Friendship, "exists", async () => friends],
    [Playlist, "findOneAndUpdate", async (filter) => {
      assert.deepEqual(filter.collaboration, { $ne: "none" });
      assert.equal(filter.ownerId, String(ownerId));
      return playlist();
    }],
  ]);
  try {
    const body = { userId: String(friend) };
    assert.equal((await request(`/api/playlists/${playlistId}/invitations`, ownerId, "POST", body)).status, 403);
    friends = true;
    assert.equal((await request(`/api/playlists/${playlistId}/invitations`, ownerId, "POST", body)).status, 201);
  } finally { restore(); }
});

test("création : le type et la visibilité sont indépendants et validés côté serveur", async () => {
  const created = [];
  const restore = mock([
    [RevokedToken, "exists", async () => false],
    [Playlist, "create", async (values) => { created.push(values); return playlist(values); }],
  ]);
  try {
    const cases = [
      ["personal", "public", "none"], ["personal", "private", "none"],
      ["collaborative", "public", "open"], ["collaborative", "private", "invite"],
    ];
    for (const [type, visibility, collaboration] of cases) {
      const response = await request("/api/playlists", ownerId, "POST", { name: "Jam", description: "Soirée", type, visibility });
      assert.equal(response.status, 201);
      assert.equal(created.at(-1).collaboration, collaboration);
      assert.equal(created.at(-1).visibility, visibility);
    }
    assert.equal((await request("/api/playlists", ownerId, "POST", { name: "Jam", type: "autre" })).status, 400);
    assert.equal((await request("/api/playlists", ownerId, "POST", { name: "Jam", description: "x".repeat(301) })).status, 400);
  } finally { restore(); }
});

test("la couverture d'une playlist privée n'est pas lisible par un tiers", async () => {
  const restore = mock([
    [RevokedToken, "exists", async () => false],
    [Block, "exists", async () => false],
    [Playlist, "findOne", () => ({ select: async () => null })],
  ]);
  try {
    assert.equal((await request(`/api/playlists/${playlistId}/cover`, strangerId)).status, 404);
  } finally { restore(); }
});
