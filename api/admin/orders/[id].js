// PATCH /api/admin/orders/:id — update an order's status and/or mark its
// payment as verified (after the admin checks their bank/UPI app).
// Body: { status?: "...", paymentVerified?: true/false }
const { getStore, ORDER_STATUSES } = require("../../../lib/store");
const { adminConfigured, isAdmin } = require("../../../lib/auth");
const {
  sendJson,
  readJsonBody,
  withErrorHandling,
  methodNotAllowed,
  httpError,
} = require("../../../lib/http");

module.exports = withErrorHandling(async (req, res) => {
  if (req.method !== "PATCH") return methodNotAllowed(res, ["PATCH"]);
  if (!adminConfigured()) {
    throw httpError(503, "Admin is not configured. Set ADMIN_PASSWORD and ADMIN_SECRET.");
  }
  if (!isAdmin(req)) throw httpError(401, "Please log in as admin.");

  const body = await readJsonBody(req);
  const patch = {};
  if (body.status !== undefined) {
    if (!ORDER_STATUSES.includes(body.status)) {
      throw httpError(400, `Status must be one of: ${ORDER_STATUSES.join(", ")}.`);
    }
    patch.status = body.status;
  }
  if (body.paymentVerified !== undefined) {
    if (typeof body.paymentVerified !== "boolean") {
      throw httpError(400, "paymentVerified must be true or false.");
    }
    patch.paymentVerified = body.paymentVerified;
  }
  if (Object.keys(patch).length === 0) {
    throw httpError(400, "Nothing to update. Send status and/or paymentVerified.");
  }

  const updated = await getStore().updateOrder(String(req.query && req.query.id), patch);
  if (!updated) throw httpError(404, "Order not found.");
  sendJson(res, 200, { order: updated });
});
