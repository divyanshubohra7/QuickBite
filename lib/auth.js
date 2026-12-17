// Admin authentication without any extra dependency:
// - The admin types a password; we compare it with ADMIN_PASSWORD using a
//   timing-safe comparison (so response time doesn't leak the password).
// - On success we set an HttpOnly cookie containing an expiry timestamp
//   signed with HMAC-SHA256 using ADMIN_SECRET. The browser can't read the
//   cookie (HttpOnly) and can't forge one without the secret.
const crypto = require("crypto");

const COOKIE_NAME = "qb_admin";
const SESSION_MS = 12 * 60 * 60 * 1000; // 12 hours

function adminConfigured() {
  return Boolean(process.env.ADMIN_PASSWORD && process.env.ADMIN_SECRET);
}

function timingSafeStringEqual(a, b) {
  // Hash both sides first so the buffers are always the same length,
  // which crypto.timingSafeEqual requires.
  const hashA = crypto.createHash("sha256").update(String(a)).digest();
  const hashB = crypto.createHash("sha256").update(String(b)).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function checkPassword(candidate) {
  if (!process.env.ADMIN_PASSWORD || typeof candidate !== "string") return false;
  return timingSafeStringEqual(candidate, process.env.ADMIN_PASSWORD);
}

function sign(payload) {
  return crypto
    .createHmac("sha256", process.env.ADMIN_SECRET)
    .update(payload)
    .digest("base64url");
}

function makeSessionCookie(req) {
  const payload = Buffer.from(
    JSON.stringify({ role: "admin", exp: Date.now() + SESSION_MS })
  ).toString("base64url");
  const value = `${payload}.${sign(payload)}`;
  return cookieHeader(req, value, Math.floor(SESSION_MS / 1000));
}

function clearSessionCookie(req) {
  return cookieHeader(req, "", 0);
}

function cookieHeader(req, value, maxAgeSeconds) {
  const proto = req.headers && req.headers["x-forwarded-proto"];
  const secure = proto === "https" || process.env.VERCEL || process.env.NODE_ENV === "production";
  const parts = [
    `${COOKIE_NAME}=${value}`,
    "HttpOnly",
    "Path=/",
    "SameSite=Lax",
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

function parseCookies(req) {
  const header = (req.headers && req.headers.cookie) || "";
  const cookies = {};
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    cookies[part.slice(0, eq).trim()] = part.slice(eq + 1).trim();
  }
  return cookies;
}

// Returns true only for a cookie we signed that hasn't expired.
function isAdmin(req) {
  if (!process.env.ADMIN_SECRET) return false;
  const value = parseCookies(req)[COOKIE_NAME];
  if (!value) return false;
  const dot = value.lastIndexOf(".");
  if (dot === -1) return false;
  const payload = value.slice(0, dot);
  const signature = value.slice(dot + 1);
  if (!timingSafeStringEqual(signature, sign(payload))) return false;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    return data.role === "admin" && typeof data.exp === "number" && data.exp > Date.now();
  } catch {
    return false;
  }
}

module.exports = {
  COOKIE_NAME,
  adminConfigured,
  checkPassword,
  makeSessionCookie,
  clearSessionCookie,
  isAdmin,
};
