// POST /api/admin/logout — clear the admin session cookie.
const { clearSessionCookie } = require("../../lib/auth");
const { sendJson, withErrorHandling, methodNotAllowed } = require("../../lib/http");

module.exports = withErrorHandling(async (req, res) => {
  if (req.method !== "POST") return methodNotAllowed(res, ["POST"]);
  res.setHeader("Set-Cookie", clearSessionCookie(req));
  sendJson(res, 200, { ok: true });
});
