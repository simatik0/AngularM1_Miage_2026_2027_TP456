import mongoose from "mongoose";
import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { User } from "../src/models/User.js";
import { Track } from "../src/models/Track.js";
import { Favorite } from "../src/models/Favorite.js";
import { LibraryEntry } from "../src/models/LibraryEntry.js";
import { Friendship } from "../src/models/Friendship.js";
import { Playlist } from "../src/models/Playlist.js";
import { SocialEvent } from "../src/models/SocialEvent.js";

const uri = process.env.MONGODB_URI;
if (!uri) throw new Error("MONGODB_URI manque");

await mongoose.connect(uri);

await Track.updateMany({}, {
  $set: { visibility: "public", publishedAt: new Date() },
});

const demos = [
  { name: "Luna Nova", email: "luna.nova@retrosound.demo", bio: "Guitare électrique, nuits tardives et grands refrains.", bpm: 124, key: "Mi mineur", genre: "Rock" },
  { name: "Miles Ardent", email: "miles.ardent@retrosound.demo", bio: "Collectionne les grooves et les solos improvisés.", bpm: 96, key: "La mineur", genre: "Blues" },
  { name: "Jade Vinyl", email: "jade.vinyl@retrosound.demo", bio: "Sélections vintage, voix chaleureuse et vinyls.", bpm: 108, key: "Ré majeur", genre: "Soul" },
  { name: "Theo Brass", email: "theo.brass@retrosound.demo", bio: "Cuivres, rythmiques et samples analogiques.", bpm: 132, key: "Sol mineur", genre: "Funk" },
  { name: "Iza Coast", email: "iza.coast@retrosound.demo", bio: "Ambiances calmes inspirées de l’océan.", bpm: 82, key: "Fa majeur", genre: "Ambient" },
];

const avatarColors = [
  ["#D96B35", "#572811"],
  ["#356B45", "#E6D1B3"],
  ["#4F6D8A", "#C58B52"],
  ["#A64722", "#F5EBD9"],
  ["#775DA6", "#D96B35"],
];

const users = [];
for (let index = 0; index < demos.length; index++) {
  const demo = demos[index];
  const [background, accent] = avatarColors[index];
  const initials = demo.name.split(" ").map((part) => part[0]).join("").slice(0, 2);
  const avatarSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400" viewBox="0 0 400 400"><rect width="400" height="400" rx="200" fill="${background}"/><circle cx="300" cy="95" r="150" fill="${accent}" opacity=".32"/><circle cx="100" cy="320" r="170" fill="${accent}" opacity=".18"/><text x="200" y="238" text-anchor="middle" font-family="Arial,sans-serif" font-size="150" font-weight="700" fill="#FFF9EF">${initials}</text></svg>`;
  const avatarImage = Buffer.from(avatarSvg);
  let user = await User.findOne({ email: demo.email });
  if (!user) {
    user = await User.create({
      name: demo.name,
      email: demo.email,
      password: "Demo1234!",
      bio: demo.bio,
      profileVisibility: "public",
      hasProfileImage: true,
      profileImage: avatarImage,
      profileImageMimeType: "image/svg+xml",
    });
  } else {
    user.name = demo.name;
    user.bio = demo.bio;
    user.profileVisibility = "public";
    user.hasProfileImage = true;
    user.profileImage = avatarImage;
    user.profileImageMimeType = "image/svg+xml";
    await user.save();
  }
  users.push({ ...demo, user });
}

const fixtureDir = path.resolve("../frontend-starter/fichiers-audio-de-test");
const fixtures = [
  { file: "song1.mp3", title: "Session nocturne", mimeType: "audio/mpeg" },
  { file: "song2.mp3", title: "Rythme du matin", mimeType: "audio/mpeg" },
];
const bucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: "trackAudio" });

for (let index = 0; index < users.length; index++) {
  const account = users[index];
  const fixture = fixtures[index % fixtures.length];
  const existing = await Track.findOne({
    ownerId: account.user._id,
    title: `[Demo] ${fixture.title}`,
  });
  if (!existing) {
    const filePath = path.join(fixtureDir, fixture.file);
    const audioFileId = new mongoose.Types.ObjectId();
    const upload = bucket.openUploadStream(`${account.user.id}-${fixture.file}`, {
      id: audioFileId,
      contentType: fixture.mimeType,
      metadata: { ownerId: String(account.user._id), demo: true },
    });
    await pipeline(fs.createReadStream(filePath), upload);
    await Track.create({
      ownerId: account.user._id,
      title: `[Demo] ${fixture.title}`,
      originalName: fixture.file,
      audioFileId,
      mimeType: fixture.mimeType,
      size: fs.statSync(filePath).size,
      bpm: account.bpm,
      key: account.key,
      tuning: "Standard",
      genre: account.genre,
      level: "intermediaire",
      waveform: Array.from({ length: 128 }, (_, point) => ((point * 7 + index * 3) % 17) / 17),
      visibility: "public",
      publishedAt: new Date(Date.now() - index * 60 * 60 * 1000),
    });
  }
}

for (let index = 0; index < users.length; index++) {
  const requester = users[index].user;
  const recipient = users[(index + 1) % users.length].user;
  await Friendship.findOneAndUpdate(
    { requesterId: requester._id, recipientId: recipient._id },
    { $set: { status: "accepted" } },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  );
}

const allDemoTracks = await Track.find({
  ownerId: { $in: users.map((account) => account.user._id) },
  title: { $regex: /^\[Demo\]/ },
}).sort({ createdAt: 1 });

for (let index = 0; index < allDemoTracks.length; index++) {
  const track = allDemoTracks[index];
  await SocialEvent.findOneAndUpdate(
    { actorId: track.ownerId, type: "track_added", resourceId: track.id },
    {
      $setOnInsert: {
        actorId: track.ownerId,
        type: "track_added",
        resourceId: track.id,
        title: track.title,
        visibility: "public",
      },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  );
}

for (let index = 0; index < users.length; index++) {
  const account = users[index];
  const favoriteTrack = allDemoTracks[(index + 1) % allDemoTracks.length];
  if (favoriteTrack) {
    await Favorite.findOneAndUpdate(
      { userId: account.user._id, trackId: favoriteTrack._id },
      { $setOnInsert: { userId: account.user._id, trackId: favoriteTrack._id, visibility: "public" } },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
    await SocialEvent.findOneAndUpdate(
      { actorId: account.user._id, type: "track_favorited", resourceId: String(favoriteTrack._id) },
      {
        $setOnInsert: {
          actorId: account.user._id,
          type: "track_favorited",
          resourceId: String(favoriteTrack._id),
          title: favoriteTrack.title,
          visibility: "public",
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
  }
  const libraryTrack = allDemoTracks[(index + 2) % allDemoTracks.length];
  if (libraryTrack) {
    await LibraryEntry.findOneAndUpdate(
      { userId: account.user._id, trackId: libraryTrack._id },
      { $setOnInsert: { userId: account.user._id, trackId: libraryTrack._id } },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
  }
  const playlistName = `Sélection ${index + 1}`;
  const playlist = await Playlist.findOneAndUpdate(
    { ownerId: account.user._id, name: playlistName },
    {
      $set: {
        ownerId: account.user._id,
        name: playlistName,
        trackIds: allDemoTracks.slice(index, index + 2).map((track) => track._id),
        visibility: "public",
      },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  );
  await SocialEvent.findOneAndUpdate(
    { actorId: account.user._id, type: "playlist_created", resourceId: playlist.id },
    {
      $setOnInsert: {
        actorId: account.user._id,
        type: "playlist_created",
        resourceId: playlist.id,
        title: playlist.name,
        visibility: "public",
      },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  );
}

await mongoose.disconnect();
console.log(users.map((account) => account.name).join(", "));
