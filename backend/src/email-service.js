import nodemailer from "nodemailer";

function mailConfiguration() {
  const { MAIL_HOST, MAIL_PORT = "587", MAIL_USER, MAIL_PASSWORD, MAIL_FROM } = process.env;
  if (!MAIL_HOST || !MAIL_USER || !MAIL_PASSWORD || !MAIL_FROM) return null;
  const port = Number(MAIL_PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("MAIL_PORT doit être un port valide");
  }
  return {
    host: MAIL_HOST,
    port,
    secure: process.env.MAIL_SECURE === "true",
    auth: { user: MAIL_USER, pass: MAIL_PASSWORD },
    from: MAIL_FROM,
  };
}

export function isEmailConfigured() {
  return Boolean(mailConfiguration());
}

export async function sendAccountEmail({ to, subject, text }) {
  const configuration = mailConfiguration();
  if (!configuration) return false;
  const transporter = nodemailer.createTransport({
    host: configuration.host,
    port: configuration.port,
    secure: configuration.secure,
    auth: configuration.auth,
  });
  await transporter.sendMail({ from: configuration.from, to, subject, text });
  return true;
}
