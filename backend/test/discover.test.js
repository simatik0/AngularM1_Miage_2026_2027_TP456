import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import jwt from "jsonwebtoken";
import { createApp } from "../src/app.js";
import { Track } from "../src/models/Track.js";
import { User } from "../src/models/User.js";
import { Favorite } from "../src/models/Favorite.js";
import { RevokedToken } from "../src/models/RevokedToken.js";
import { StudioProject } from "../src/models/StudioProject.js";
import { Playlist } from "../src/models/Playlist.js";
import { StudioFavorite } from "../src/models/StudioFavorite.js";
import { accentInsensitivePattern, escapeRegex, parseDiscoverQuery, sortDiscoverItems } from "../src/discover-routes.js";

let server, base;
const secret = process.env.JWT_SECRET || "development-only-secret";
const originalRevokedExists = RevokedToken.exists;

function headers(userId, extra = {}) {
  return { Authorization: `Bearer ${jwt.sign({ sub: String(userId) }, secret, { expiresIn: "2h" })}`, ...extra };
}

function stub(t, target, name, implementation) {
  const original = target[name];
  target[name] = implementation;
  t.after(() => {
    target[name] = original;
  });
}

/** Requête Mongoose chaînée simulée : find().select().sort().limit().lean(). */
function chain(result) {
  const query = { select: () => query, sort: () => query, limit: () => query, lean: async () => result };
  return query;
}

const id = () => new mongoose.Types.ObjectId();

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

// ---- Fonctions pures ------------------------------------------------------

test("parseDiscoverQuery : valeurs par défaut et paramètres refusés", () => {
  assert.deepEqual(parseDiscoverQuery({}), { type: "all", sort: "recent", q: "", page: 1, limit: 12 });
  assert.deepEqual(parseDiscoverQuery({ type: "mp3", sort: "popular", q: "  rock ", limit: "5" }), {
    type: "mp3", sort: "popular", q: "rock", page: 1, limit: 5,
  });
  assert.throws(() => parseDiscoverQuery({ type: "video" }), /Filtre invalide/);
  assert.throws(() => parseDiscoverQuery({ sort: "random" }), /Tri invalide/);
  assert.throws(() => parseDiscoverQuery({ limit: "500" }), /limite/);
  assert.throws(() => parseDiscoverQuery({ page: "0" }), /page/);
  assert.throws(() => parseDiscoverQuery({ q: ["a", "b"] }), /Recherche invalide/);
  assert.throws(() => parseDiscoverQuery({ q: "x".repeat(81) }), /80 caractères/);
});

test("accentInsensitivePattern : trouve les lettres accentuées et échappe les métacaractères", () => {
  const pattern = new RegExp(accentInsensitivePattern("beyonce (live)"), "i");
  assert.ok(pattern.test("Beyoncé (Live)"));
  assert.ok(!pattern.test("BeyonceX live"));
});

test("escapeRegex : une recherche est traitée comme du texte, pas comme une expression", () => {
  const pattern = new RegExp(escapeRegex("a.b*(c)"), "i");
  assert.ok(pattern.test("A.B*(C)"));
  assert.ok(!pattern.test("aXbbbc"));
});

test("sortDiscoverItems : classement par favoris puis par date de publication", () => {
  const items = [
    { title: "Ancien populaire", favoriteCount: 5, publishedAt: "2026-01-01" },
    { title: "Récent", favoriteCount: 0, publishedAt: "2026-11-20" },
    { title: "B égalité", favoriteCount: 2, publishedAt: "2026-06-01" },
    { title: "A égalité", favoriteCount: 2, publishedAt: "2026-06-01" },
  ];
  assert.deepEqual(sortDiscoverItems(items, "popular").map((i) => i.title), [
    "Ancien populaire", "A égalité", "B égalité", "Récent",
  ]);
  assert.deepEqual(sortDiscoverItems(items, "recent").map((i) => i.title), [
    "Récent", "A égalité", "B égalité", "Ancien populaire",
  ]);
});

test("les nouveaux morceaux et projets sont privés par défaut", () => {
  assert.equal(new Track({ ownerId: id(), title: "t", originalName: "t.mp3", mimeType: "audio/mpeg", size: 1 }).visibility, "private");
  assert.equal(new StudioProject({ ownerId: id(), name: "p" }).visibility, "private");
  const invalid = new Track({ ownerId: id(), title: "t", originalName: "t.mp3", mimeType: "audio/mpeg", size: 1, visibility: "amis" });
  assert.ok(invalid.validateSync().errors.visibility);
});

// ---- GET /api/discover ------------------------------------------------------

function mockDiscoverData(t, { tracks = [], projects = [], playlists = [], trackCounts = [], projectCounts = [], favoriteTrackIds = [], users = [] }) {
  const calls = { track: [], project: [], user: [] };
  stub(t, Track, "find", (filter) => {
    calls.track.push(filter);
    return chain(tracks);
  });
  stub(t, StudioProject, "find", (filter) => {
    calls.project.push(filter);
    return chain(projects);
  });
  stub(t, Playlist, "find", () => chain(playlists));
  stub(t, User, "find", (filter) => {
    calls.user.push(filter);
    return chain(filter.name ? users.filter((u) => filter.name.test(u.name)) : users);
  });
  stub(t, Favorite, "aggregate", async () => trackCounts);
  stub(t, StudioFavorite, "aggregate", async () => projectCounts);
  stub(t, Favorite, "find", () => chain(favoriteTrackIds.map((trackId) => ({ trackId }))));
  stub(t, StudioFavorite, "find", () => chain([]));
  return calls;
}

test("GET /api/discover ne demande que des contenus publics et classe par favoris", async (t) => {
  const viewer = id();
  const alice = { _id: id(), name: "Alice" };
  const t1 = { _id: id(), title: "Peu aimé", ownerId: alice._id, mimeType: "audio/mpeg", publishedAt: new Date("2026-11-01") };
  const t2 = { _id: id(), title: "Très aimé", ownerId: alice._id, mimeType: "audio/wav", publishedAt: new Date("2026-10-01") };
  const p1 = { _id: id(), name: "Mix public", ownerId: viewer, tracks: [{ clipId: "a" }, { clipId: "b" }], publishedAt: new Date("2026-11-15") };
  const calls = mockDiscoverData(t, {
    tracks: [t1, t2],
    projects: [p1],
    trackCounts: [{ _id: t2._id, count: 5 }, { _id: t1._id, count: 1 }],
    projectCounts: [{ _id: p1._id, count: 2 }],
    favoriteTrackIds: [t2._id],
    users: [alice, { _id: viewer, name: "Moi" }],
  });

  const response = await fetch(`${base}/api/discover?sort=popular`, { headers: headers(viewer) });
  assert.equal(response.status, 200);
  const body = await response.json();

  assert.equal(calls.track[0].visibility, "public", "les pistes privées sont exclues dans la requête");
  assert.equal(calls.project[0].visibility, "public", "les projets privés sont exclus dans la requête");
  assert.deepEqual(calls.project[0]["tracks.0"], { $exists: true }, "un projet vide n'est pas publié");
  assert.deepEqual(body.items.map((item) => item.title), ["Très aimé", "Mix public", "Peu aimé"]);
  assert.equal(body.total, 3);

  const [best, mix] = body.items;
  assert.deepEqual(
    { kind: best.kind, format: best.format, favoriteCount: best.favoriteCount, isFavorite: best.isFavorite, creator: best.creator.name },
    { kind: "track", format: "WAV", favoriteCount: 5, isFavorite: true, creator: "Alice" },
  );
  assert.equal(body.items.find((item) => item.title === "Peu aimé").favoriteCount, null);
  assert.equal(body.items.find((item) => item.title === "Mix public").favoriteCount, null);
  assert.deepEqual(
    { kind: mix.kind, format: mix.format, trackCount: mix.trackCount, isOwn: mix.isOwn, creator: mix.creator.name },
    { kind: "studio", format: "Studio", trackCount: 2, isOwn: true, creator: "Moi" },
  );
});

test("GET /api/discover : tri récent, limite et filtres MP3 / Studio", async (t) => {
  const viewer = id();
  const tracks = [
    { _id: id(), title: "Ancien", ownerId: viewer, mimeType: "audio/mpeg", publishedAt: new Date("2026-01-01") },
    { _id: id(), title: "Nouveau", ownerId: viewer, mimeType: "audio/mpeg", publishedAt: new Date("2026-11-01") },
  ];
  const calls = mockDiscoverData(t, { tracks });

  const recent = await (await fetch(`${base}/api/discover?sort=recent&limit=1`, { headers: headers(viewer) })).json();
  assert.deepEqual(recent.items.map((item) => item.title), ["Nouveau"]);
  assert.equal(recent.total, 2);
  const secondPage = await (await fetch(`${base}/api/discover?sort=recent&limit=1&page=2`, { headers: headers(viewer) })).json();
  assert.deepEqual(secondPage.items.map((item) => item.title), ["Ancien"]);
  assert.equal(secondPage.page, 2);
  assert.equal(secondPage.pages, 2);

  calls.track.length = 0;
  calls.project.length = 0;
  await fetch(`${base}/api/discover?type=mp3`, { headers: headers(viewer) });
  assert.equal(calls.track.length, 1);
  assert.equal(calls.project.length, 0, "le filtre MP3 n'interroge pas les projets");

  calls.track.length = 0;
  await fetch(`${base}/api/discover?type=studio`, { headers: headers(viewer) });
  assert.equal(calls.track.length, 0, "le filtre Studio n'interroge pas les pistes");

  calls.track.length = 0;
  calls.project.length = 0;
  const collaborative = await fetch(`${base}/api/discover?type=collaborative`, { headers: headers(viewer) });
  assert.equal(collaborative.status, 200);
  assert.equal(calls.track.length + calls.project.length, 0, "la section collaborative ne contient que des playlists");
});

test("GET /api/discover recherche par titre ou par nom de l'artiste", async (t) => {
  const viewer = id();
  const bob = { _id: id(), name: "Bob Marlo" };
  const zoe = { _id: id(), name: "Zoé" };
  const calls = mockDiscoverData(t, { users: [bob, zoe] });

  const response = await fetch(`${base}/api/discover?q=${encodeURIComponent("marlo")}`, { headers: headers(viewer) });
  assert.equal(response.status, 200);
  const trackFilter = calls.track[0];
  assert.equal(trackFilter.visibility, "public");
  assert.ok(trackFilter.$or[0].title.test("Un MARLO remix"), "recherche insensible à la casse sur le titre");
  assert.deepEqual(trackFilter.$or[1].ownerId.$in.map(String), [String(bob._id)], "recherche par artiste");
  assert.ok(calls.project[0].$or[0].name instanceof RegExp, "les créations sont cherchées par leur nom");

  const accented = await fetch(`${base}/api/discover?q=zoe`, { headers: headers(viewer) });
  assert.equal(accented.status, 200);
  assert.deepEqual(calls.track[1].$or[1].ownerId.$in.map(String), [String(zoe._id)]);
});

test("GET /api/discover refuse des paramètres invalides et exige un JWT", async () => {
  assert.equal((await fetch(`${base}/api/discover?type=video`, { headers: headers(id()) })).status, 400);
  assert.equal((await fetch(`${base}/api/discover`)).status, 401);
});

// ---- Créations du studio ---------------------------------------------------

test("une création privée d'un autre utilisateur est introuvable", async (t) => {
  const viewer = id();
  const projectId = id();
  stub(t, StudioProject, "findOne", async (filter) => {
    assert.deepEqual(filter.$or[0], { ownerId: String(viewer) });
    assert.equal(filter.$or[1].visibility, "public");
    return null;
  });
  assert.equal((await fetch(`${base}/api/discover/studio/${projectId}`, { headers: headers(viewer) })).status, 404);
  assert.equal((await fetch(`${base}/api/discover/studio/${projectId}/clips/a/audio`, { headers: headers(viewer) })).status, 404);
  assert.equal((await fetch(`${base}/api/favorites/studio/${projectId}`, { method: "POST", headers: headers(viewer) })).status, 404);
});

test("une création publique ne diffuse pas la piste privée d'un autre utilisateur", async (t) => {
  const owner = id();
  const project = new StudioProject({
    ownerId: owner, name: "Mix", visibility: "public",
    tracks: [{ clipId: "a", source: "library", libraryTrackId: id(), name: "Emprunt" }],
  });
  stub(t, StudioProject, "findOne", async () => project);
  stub(t, Track, "findOne", (filter) => {
    assert.deepEqual(filter.$or, [{ ownerId: owner }, { visibility: "public" }]);
    return { select: async () => null };
  });

  const detail = await (await fetch(`${base}/api/discover/studio/${project.id}`, { headers: headers(id()) })).json();
  assert.equal(detail.tracks[0].libraryTrackId, undefined, "les identifiants de sources ne sont pas exposés");
  const audio = await fetch(`${base}/api/discover/studio/${project.id}/clips/a/audio`, { headers: headers(id()) });
  assert.equal(audio.status, 404);
});

test("POST /api/favorites/studio/:id ajoute une création publique sans doublon", async (t) => {
  const viewer = id();
  const project = new StudioProject({ ownerId: id(), name: "Mix", visibility: "public" });
  stub(t, StudioProject, "findOne", async () => project);
  stub(t, StudioFavorite, "findOneAndUpdate", async (filter, update, options) => {
    assert.equal(filter.userId, String(viewer));
    assert.ok(update.$setOnInsert);
    assert.equal(options.upsert, true);
    return new StudioFavorite({ userId: viewer, projectId: project._id });
  });
  const response = await fetch(`${base}/api/favorites/studio/${project.id}`, { method: "POST", headers: headers(viewer) });
  assert.equal(response.status, 201);
  assert.equal((await response.json()).projectId, project.id);
  const index = StudioFavorite.schema.indexes().find(([fields, opts]) => fields.userId === 1 && fields.projectId === 1 && opts.unique);
  assert.ok(index, "index unique (userId, projectId)");
});

test("PUT /api/studio/projects/:id : publication, date et refus d'un projet vide", async (t) => {
  const owner = id();
  const empty = new StudioProject({ ownerId: owner, name: "Vide" });
  empty.save = async () => assert.fail("un projet vide ne doit pas être publié");
  stub(t, StudioProject, "findOne", async () => empty);
  const refused = await fetch(`${base}/api/studio/projects/${empty.id}`, {
    method: "PUT",
    headers: headers(owner, { "Content-Type": "application/json" }),
    body: JSON.stringify({ visibility: "public" }),
  });
  assert.equal(refused.status, 400);

  const filled = new StudioProject({
    ownerId: owner, name: "Plein",
    tracks: [{ clipId: "a", source: "upload", uploadId: id(), name: "Voix" }],
  });
  filled.save = async function () {
    await this.validate();
    return this;
  };
  StudioProject.findOne = async () => filled;
  const published = await (await fetch(`${base}/api/studio/projects/${filled.id}`, {
    method: "PUT",
    headers: headers(owner, { "Content-Type": "application/json" }),
    body: JSON.stringify({ visibility: "public" }),
  })).json();
  assert.equal(published.visibility, "public");
  assert.ok(published.publishedAt);

  const hidden = await (await fetch(`${base}/api/studio/projects/${filled.id}`, {
    method: "PUT",
    headers: headers(owner, { "Content-Type": "application/json" }),
    body: JSON.stringify({ visibility: "private" }),
  })).json();
  assert.equal(hidden.visibility, "private");
  assert.equal(hidden.publishedAt, null);

  const invalid = await fetch(`${base}/api/studio/projects/${filled.id}`, {
    method: "PUT",
    headers: headers(owner, { "Content-Type": "application/json" }),
    body: JSON.stringify({ visibility: "amis" }),
  });
  assert.equal(invalid.status, 400);
});

test("PUT /api/tracks/:id change la visibilité d'un morceau de l'utilisateur uniquement", async (t) => {
  const owner = id();
  const trackId = id();
  stub(t, Track, "findOneAndUpdate", async (filter, update) => {
    assert.deepEqual(filter, { _id: String(trackId), ownerId: String(owner) });
    assert.equal(update.$set.visibility, "public");
    assert.ok(update.$set.publishedAt instanceof Date);
    return new Track({ _id: trackId, ownerId: owner, title: "t", originalName: "t.mp3", mimeType: "audio/mpeg", size: 1, ...update.$set });
  });
  const response = await fetch(`${base}/api/tracks/${trackId}`, {
    method: "PUT",
    headers: headers(owner, { "Content-Type": "application/json" }),
    body: JSON.stringify({ visibility: "public" }),
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).visibility, "public");

  const invalid = await fetch(`${base}/api/tracks/${trackId}`, {
    method: "PUT",
    headers: headers(owner, { "Content-Type": "application/json" }),
    body: JSON.stringify({ visibility: "tous" }),
  });
  assert.equal(invalid.status, 400);
});
