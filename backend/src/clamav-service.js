import { execFile } from "node:child_process";
import { promisify } from "node:util";

const executeFile = promisify(execFile);

function scanError(message, status) {
  const error = new Error(message);
  error.status = status;
  return error;
}

export async function scanAudioFile(filePath) {
  const enabled = process.env.CLAMAV_ENABLED === "true"
    || (process.env.NODE_ENV === "production" && process.env.CLAMAV_ENABLED !== "false");
  if (!enabled) return;

  const command = process.env.CLAMSCAN_PATH || "clamscan";
  try {
    const result = await executeFile(command, ["--no-summary", filePath], {
      timeout: 60_000,
      maxBuffer: 256 * 1024,
      windowsHide: true,
    });
    if (/\bFOUND\b/.test(`${result.stdout}\n${result.stderr}`)) {
      throw scanError("Le fichier audio a été refusé par l'analyse antivirus.", 422);
    }
  } catch (error) {
    if (error?.status === 422) throw error;
    if (error?.code === 1 || /\bFOUND\b/.test(`${error?.stdout || ""}\n${error?.stderr || ""}`)) {
      throw scanError("Le fichier audio a été refusé par l'analyse antivirus.", 422);
    }
    console.error("[antivirus] ClamAV indisponible ou analyse impossible", error);
    throw scanError("L'analyse antivirus est indisponible ; l'import est refusé.", 503);
  }
}
