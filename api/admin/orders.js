// GET /api/admin/orders — every order, newest first. Admin session required.
// Unlike the customer view, this includes name/phone/address/UTR because
// the admin needs them to verify payment and deliver.
const { getStore } = require("../../lib/store");
const { adminConfigured, isAdmin } = require("../../lib/auth");
const { sendJson, withErrorHandling, methodNotAllowed, httpError } = require("../../lib/http");

module.exports = withErrorHandling(async (req, res) => {
  if (req.method !== "GET") return methodNotAllowed(res, ["GET"]);
  if (!adminConfigured()) {
    throw httpError(503, "Admin is not configured. Set ADMIN_PASSWORD and ADMIN_SECRET.");
  }
  if (!isAdmin(req)) throw httpError(401, "Please log in as admin.");
  const orders = await getStore().listOrders();
  sendJson(res, 200, { orders });
});
