// GET /api/menu — the menu the frontend renders.
const { MENU } = require("../lib/menu");
const { sendJson, withErrorHandling, methodNotAllowed } = require("../lib/http");

module.exports = withErrorHandling(async (req, res) => {
  if (req.method !== "GET") return methodNotAllowed(res, ["GET"]);
  const categories = ["All", ...new Set(MENU.map((item) => item.category))];
  sendJson(res, 200, { items: MENU, categories });
});
