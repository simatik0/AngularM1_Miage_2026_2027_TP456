import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import mongoose from "mongoose";
import jwt from "jsonwebtoken";
import { createApp } from "../src/app.js";
import { RevokedToken } from "../src/models/RevokedToken.js";
import { createResumableUploadService } from "../src/resumable-upload-service.js";

const secret = process.env.JWT_SECRET || "development-only-secret";

test("les sessions reprenables valident les blocs, reprennent l'état et assemblent le fichier", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "retrosound-uploads-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const uploads = createResumableUploadService(root, { chunkSize: 4 });
  const userId = new mongoose.Types.ObjectId().toString();
  const session = await uploads.create({
    userId, target: "track", originalName: "voix.wav", mimeType: "audio/wav", size: 6,
  });

  assert.deepEqual(session.uploadedChunks, []);
  await assert.rejects(uploads.status(new mongoose.Types.ObjectId().toString(), session.uploadId), { status: 404 });
  await assert.rejects(uploads.saveChunk(userId, session.uploadId, 0, Buffer.from("abc")), { status: 400 });
  await uploads.saveChunk(userId, session.uploadId, 0, Buffer.from("abcd"));
  await uploads.saveChunk(userId, session.uploadId, 0, Buffer.from("abcd"));
  await assert.rejects(uploads.saveChunk(userId, session.uploadId, 0, Buffer.from("wxyz")), { status: 409 });
  assert.deepEqual((await uploads.status(userId, session.uploadId)).uploadedChunks, [0]);
  await assert.rejects(uploads.assemble(userId, session.uploadId, "track"), { status: 409 });

  await uploads.saveChunk(userId, session.uploadId, 1, Buffer.from("ef"));
  const assembled = await uploads.assemble(userId, session.uploadId, "track");
  assert.equal(await fs.readFile(assembled.path, "utf8"), "abcdef");
  assert.equal(assembled.originalname, "voix.wav");
  await uploads.remove(userId, session.uploadId);
  await assert.rejects(uploads.status(userId, session.uploadId), { status: 404 });

  const pending = await uploads.create({
    userId, target: "track", originalName: "en-cours.mp3", mimeType: "audio/mpeg", size: 2,
  });
  await uploads.removeUser(userId);
  await assert.rejects(uploads.status(userId, pending.uploadId), { status: 404 });
});

test("les sessions reprenables expirent après leur durée de conservation", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "retrosound-expiry-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const uploads = createResumableUploadService(root, { ttlMs: 20 });
  const userId = new mongoose.Types.ObjectId().toString();
  const session = await uploads.create({
    userId,
    target: "studio",
    originalName: "mix.mp3",
    mimeType: "audio/mpeg",
    size: 2,
  });
  await new Promise((resolve) => setTimeout(resolve, 30));
  await assert.rejects(uploads.status(userId, session.uploadId), { status: 404 });
});

test("les routes de blocs sont privées et répondent avec l'état reprenable", async (t) => {
  const originalExists = RevokedToken.exists;
  RevokedToken.exists = async () => null;
  const server = createApp().listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => {
    RevokedToken.exists = originalExists;
    server.close();
  });
  const userId = new mongoose.Types.ObjectId();
  const token = jwt.sign({ sub: String(userId) }, secret, { expiresIn: "2h" });
  const base = `http://127.0.0.1:${server.address().port}/api/uploads/resumable`;
  const headers = { Authorization: `Bearer ${token}` };
  const created = await fetch(base, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ target: "track", originalName: "voice.mp3", mimeType: "audio/mpeg", size: 3 }),
  });
  assert.equal(created.status, 201);
  const session = await created.json();

  const saved = await fetch(`${base}/${session.uploadId}/0`, {
    method: "PUT",
    headers: { ...headers, "Content-Type": "application/octet-stream" },
    body: Buffer.from("abc"),
  });
  assert.equal(saved.status, 200);
  assert.deepEqual((await saved.json()).uploadedChunks, [0]);

  const removed = await fetch(`${base}/${session.uploadId}`, { method: "DELETE", headers });
  assert.equal(removed.status, 204);
  const missing = await fetch(`${base}/${session.uploadId}`, { headers });
  assert.equal(missing.status, 404);
});
