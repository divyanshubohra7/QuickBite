// GET /api/orders/:id?phone=9876543210 — customer order-status check.
// The phone number must match the one on the order, so knowing/guessing
// an order id alone is not enough to see someone else's order.
const { getStore } = require("../../lib/store");
const { normalizeIndianPhone, publicOrder } = require("../../lib/orders");
const { sendJson, withErrorHandling, methodNotAllowed, httpError } = require("../../lib/http");

module.exports = withErrorHandling(async (req, res) => {
  if (req.method !== "GET") return methodNotAllowed(res, ["GET"]);
  const id = req.query && req.query.id;
  const phone = normalizeIndianPhone(req.query && req.query.phone);
  if (!phone) throw httpError(400, "Enter the 10-digit phone number used for the order.");

  const order = await getStore().getOrder(String(id));
  // Same error for "no such order" and "wrong phone" so this endpoint
  // can't be used to probe which order ids exist.
  if (!order || order.customer.phone !== phone) {
    throw httpError(404, "No order found with that id and phone number.");
  }
  sendJson(res, 200, { order: publicOrder(order) });
});
