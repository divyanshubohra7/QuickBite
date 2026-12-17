// Order validation + creation logic, kept separate from the HTTP handlers
// so it is easy to read and test.
//
// Security rule that matters most here: the browser only sends item ids
// and quantities. Names and prices always come from lib/menu.js on the
// server, so a tampered request can't order a ₹249 pizza for ₹1.
const crypto = require("crypto");
const { findItem } = require("./menu");
const { httpError } = require("./http");

const MAX_QTY_PER_ITEM = 20;
const MAX_DISTINCT_ITEMS = 50;

// Accepts "9876543210", "+91 98765 43210", "919876543210" etc. and
// returns the plain 10-digit Indian mobile number, or null if invalid.
// Indian mobile numbers start with 6, 7, 8 or 9.
function normalizeIndianPhone(raw) {
  if (typeof raw !== "string" && typeof raw !== "number") return null;
  let digits = String(raw).replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  return /^[6-9]\d{9}$/.test(digits) ? digits : null;
}

function validateCustomer(body) {
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (name.length < 2 || name.length > 80) {
    throw httpError(400, "Please enter your name (2–80 characters).");
  }
  const phone = normalizeIndianPhone(body.phone);
  if (!phone) {
    throw httpError(400, "Please enter a valid 10-digit Indian mobile number.");
  }
  const address = typeof body.address === "string" ? body.address.trim() : "";
  if (address.length < 10 || address.length > 500) {
    throw httpError(400, "Please enter a fuller delivery address (at least 10 characters).");
  }
  return { name, phone, address };
}

// Turns [{id, qty}, ...] from the client into priced line items using
// server-side menu data. Duplicate ids are merged.
function priceItems(rawItems) {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    throw httpError(400, "Your cart is empty.");
  }
  if (rawItems.length > MAX_DISTINCT_ITEMS) {
    throw httpError(400, "Too many different items in one order.");
  }

  const qtyById = new Map();
  for (const entry of rawItems) {
    if (!entry || typeof entry !== "object") {
      throw httpError(400, "Each cart item must have an id and a quantity.");
    }
    const item = findItem(entry.id);
    if (!item) throw httpError(400, `Unknown menu item: ${String(entry.id)}`);
    const qty = Number(entry.qty);
    if (!Number.isInteger(qty) || qty < 1 || qty > MAX_QTY_PER_ITEM) {
      throw httpError(400, `Quantity for ${item.name} must be between 1 and ${MAX_QTY_PER_ITEM}.`);
    }
    qtyById.set(item.id, (qtyById.get(item.id) || 0) + qty);
  }

  const items = [...qtyById.entries()].map(([id, qty]) => {
    if (qty > MAX_QTY_PER_ITEM) {
      throw httpError(400, `Quantity per item cannot exceed ${MAX_QTY_PER_ITEM}.`);
    }
    const item = findItem(id);
    return {
      id: item.id,
      name: item.name,
      price: item.price,
      qty,
      subtotal: item.price * qty,
    };
  });

  const total = items.reduce((sum, item) => sum + item.subtotal, 0);
  return { items, total };
}

function newOrderId() {
  // e.g. QB-3F9A1C7E — short enough to read out, random enough to not guess.
  return "QB-" + crypto.randomBytes(4).toString("hex").toUpperCase();
}

function buildOrder(body) {
  const customer = validateCustomer(body || {});
  const { items, total } = priceItems(body && body.items);
  const now = new Date().toISOString();
  return {
    id: newOrderId(),
    items,
    total,
    customer,
    status: "pending_payment",
    utr: null,
    // Stays false until the admin checks their bank/UPI app and marks it.
    // A submitted UTR alone proves nothing — anyone can type 12 digits.
    paymentVerified: false,
    createdAt: now,
    updatedAt: now,
  };
}

// Builds the upi:// deep link + details the payment screen needs, from
// environment config only. Returns nulls when UPI_ID is not configured —
// the UPI id is never hardcoded in this codebase.
function paymentDetails(order) {
  const upiId = process.env.UPI_ID || null;
  const whatsappNumber = process.env.WHATSAPP_NUMBER || null;
  let upiLink = null;
  if (upiId) {
    const params = new URLSearchParams({
      pa: upiId,
      pn: "QuickBite",
      am: order.total.toFixed(2),
      cu: "INR",
      tn: `QuickBite order ${order.id}`,
    });
    upiLink = `upi://pay?${params.toString()}`;
  }
  return { upiId, upiLink, whatsappNumber };
}

// What a customer is allowed to see about their own order.
function publicOrder(order) {
  return {
    id: order.id,
    items: order.items,
    total: order.total,
    status: order.status,
    paymentVerified: order.paymentVerified,
    utrSubmitted: Boolean(order.utr),
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
  };
}

module.exports = {
  normalizeIndianPhone,
  validateCustomer,
  priceItems,
  buildOrder,
  paymentDetails,
  publicOrder,
};
