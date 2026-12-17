// POST /api/orders/:id/payment — submit the 12-digit UPI reference (UTR)
// after paying. IMPORTANT: this does NOT verify payment. It only records
// what the customer claims; the admin must check their bank/UPI app and
// mark the order payment-verified in the dashboard before delivering.
const { getStore } = require("../../../lib/store");
const { publicOrder } = require("../../../lib/orders");
const {
  sendJson,
  readJsonBody,
  rateLimited,
  clientIp,
  withErrorHandling,
  methodNotAllowed,
  httpError,
} = require("../../../lib/http");

module.exports = withErrorHandling(async (req, res) => {
  if (req.method !== "POST") return methodNotAllowed(res, ["POST"]);
  if (rateLimited(`payment:${clientIp(req)}`, 30, 60 * 1000)) {
    throw httpError(429, "Too many attempts. Please wait a minute.");
  }
  const id = String(req.query && req.query.id);
  const body = await readJsonBody(req);
  const utr = typeof body.utr === "string" ? body.utr.trim() : "";
  if (!/^\d{12}$/.test(utr)) {
    throw httpError(400, "Enter the 12-digit UPI reference number (UTR) from your payment app.");
  }

  const store = getStore();
  const order = await store.getOrder(id);
  if (!order) throw httpError(404, "Order not found.");
  if (order.status === "cancelled" || order.status === "delivered") {
    throw httpError(409, `This order is ${order.status} and can no longer accept payment details.`);
  }

  const updated = await store.updateOrder(id, { utr, status: "payment_submitted" });
  sendJson(res, 200, {
    order: publicOrder(updated),
    message:
      "Payment reference received. The restaurant will verify it in their bank app and confirm your order.",
  });
});
