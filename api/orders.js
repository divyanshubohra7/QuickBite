// POST /api/orders — create an order.
// The client sends { name, phone, address, items: [{id, qty}] }.
// Prices and the total are calculated HERE from the server menu.
const { getStore } = require("../lib/store");
const { buildOrder, paymentDetails, publicOrder } = require("../lib/orders");
const {
  sendJson,
  readJsonBody,
  rateLimited,
  clientIp,
  withErrorHandling,
  methodNotAllowed,
  httpError,
} = require("../lib/http");

module.exports = withErrorHandling(async (req, res) => {
  if (req.method !== "POST") return methodNotAllowed(res, ["POST"]);
  if (rateLimited(`order:${clientIp(req)}`, 30, 60 * 1000)) {
    throw httpError(429, "Too many orders from this connection. Please wait a minute.");
  }
  const body = await readJsonBody(req);
  const order = buildOrder(body); // validates + prices server-side
  const saved = await getStore().createOrder(order);
  sendJson(res, 201, { order: publicOrder(saved), payment: paymentDetails(saved) });
});
