// POST /api/admin/login — { password } -> signed HttpOnly session cookie.
const { adminConfigured, checkPassword, makeSessionCookie } = require("../../lib/auth");
const {
  sendJson,
  readJsonBody,
  rateLimited,
  clientIp,
  withErrorHandling,
  methodNotAllowed,
  httpError,
} = require("../../lib/http");

module.exports = withErrorHandling(async (req, res) => {
  if (req.method !== "POST") return methodNotAllowed(res, ["POST"]);
  if (!adminConfigured()) {
    throw httpError(
      503,
      "Admin login is not configured. Set ADMIN_PASSWORD and ADMIN_SECRET in the environment variables."
    );
  }
  if (rateLimited(`login:${clientIp(req)}`, 10, 15 * 60 * 1000)) {
    throw httpError(429, "Too many login attempts. Please wait 15 minutes.");
  }
  const body = await readJsonBody(req);
  if (!checkPassword(body.password)) {
    throw httpError(401, "Incorrect password.");
  }
  res.setHeader("Set-Cookie", makeSessionCookie(req));
  sendJson(res, 200, { ok: true });
});
