import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { scanAudioFile } from "../src/clamav-service.js";

test("désactive le scan hors configuration locale explicite", async () => {
  const previousEnabled = process.env.CLAMAV_ENABLED;
  const previousCommand = process.env.CLAMSCAN_PATH;
  process.env.CLAMAV_ENABLED = "false";
  process.env.CLAMSCAN_PATH = path.join(os.tmpdir(), "clamav-command-not-installed");

  try {
    await scanAudioFile("unused-audio-file");
  } finally {
    if (previousEnabled === undefined) delete process.env.CLAMAV_ENABLED;
    else process.env.CLAMAV_ENABLED = previousEnabled;
    if (previousCommand === undefined) delete process.env.CLAMSCAN_PATH;
    else process.env.CLAMSCAN_PATH = previousCommand;
  }
});

test("refuse l'import si ClamAV est activé mais indisponible", async () => {
  const previousEnabled = process.env.CLAMAV_ENABLED;
  const previousCommand = process.env.CLAMSCAN_PATH;
  process.env.CLAMAV_ENABLED = "true";
  process.env.CLAMSCAN_PATH = path.join(os.tmpdir(), "clamav-command-not-installed");

  try {
    await assert.rejects(
      scanAudioFile("unused-audio-file"),
      (error) => error.status === 503 && /analyse antivirus est indisponible/.test(error.message),
    );
  } finally {
    if (previousEnabled === undefined) delete process.env.CLAMAV_ENABLED;
    else process.env.CLAMAV_ENABLED = previousEnabled;
    if (previousCommand === undefined) delete process.env.CLAMSCAN_PATH;
    else process.env.CLAMSCAN_PATH = previousCommand;
  }
});
