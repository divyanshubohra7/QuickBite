// Data layer. Every adapter exposes the SAME small interface, so the API
// handlers never care where orders actually live:
//
//   createOrder(order)        -> saved order
//   getOrder(id)              -> order or null
//   listOrders()              -> all orders, newest first
//   updateOrder(id, patch)    -> updated order or null
//
// Which adapter is used is decided by environment variables:
//   1. DATABASE_URL set         -> Postgres (Neon / Supabase / any Postgres)
//   2. BLOB_READ_WRITE_TOKEN    -> Vercel Blob (one private JSON file per order)
//   3. neither, local dev only  -> in-memory (orders vanish on restart!)
//   4. neither, in production   -> 503 error. We refuse to silently lose
//      real orders in memory that disappears between serverless invocations.
const { httpError } = require("./http");

const ORDER_STATUSES = [
  "pending_payment",
  "payment_submitted",
  "confirmed",
  "preparing",
  "out_for_delivery",
  "delivered",
  "cancelled",
];

function isProduction() {
  return process.env.NODE_ENV === "production" || Boolean(process.env.VERCEL);
}

// Wraps the four low-level operations each adapter provides and adds the
// shared updateOrder behaviour on top.
function makeStore({ create, get, list, save }) {
  return {
    createOrder: create,
    getOrder: get,
    async listOrders() {
      const orders = await list();
      return orders.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    },
    async updateOrder(id, patch) {
      const existing = await get(id);
      if (!existing) return null;
      const updated = { ...existing, ...patch, id: existing.id, updatedAt: new Date().toISOString() };
      await save(updated);
      return updated;
    },
  };
}

/* ---------------- In-memory (local dev / tests only) ---------------- */

// Kept on `global` so hot reloads / repeated requires share one map.
const memoryOrders = global.__quickbiteOrders || (global.__quickbiteOrders = new Map());
let warnedAboutMemory = false;

const memoryStore = makeStore({
  async create(order) {
    if (memoryOrders.has(order.id)) throw httpError(409, "Order id already exists.");
    memoryOrders.set(order.id, structuredClone(order));
    return structuredClone(order);
  },
  async get(id) {
    const order = memoryOrders.get(id);
    return order ? structuredClone(order) : null;
  },
  async list() {
    return [...memoryOrders.values()].map((order) => structuredClone(order));
  },
  async save(order) {
    memoryOrders.set(order.id, structuredClone(order));
  },
});

/* ---------------- Postgres (DATABASE_URL) ---------------- */

let pgPool = null;
let pgReady = null;

function getPgPool() {
  if (!pgPool) {
    const { Pool } = require("pg");
    const url = process.env.DATABASE_URL;
    const isLocal = /localhost|127\.0\.0\.1/.test(url);
    pgPool = new Pool({
      connectionString: url,
      // Hosted Postgres (Neon/Supabase) requires TLS. Their certificates
      // chain to public CAs; rejectUnauthorized:false is the pragmatic
      // setting most serverless examples use. Tighten it if your provider
      // gives you a CA certificate.
      ssl: isLocal ? false : { rejectUnauthorized: false },
      max: 3, // serverless: keep the pool tiny
    });
  }
  return pgPool;
}

async function ensureOrdersTable() {
  if (!pgReady) {
    pgReady = getPgPool().query(`
      CREATE TABLE IF NOT EXISTS orders (
        id         TEXT PRIMARY KEY,
        status     TEXT NOT NULL,
        data       JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
  }
  await pgReady;
}

// The whole order is stored as one JSONB document. That keeps this demo
// simple and matches the other adapters exactly. A bigger app would
// normalise into orders / order_items / customers tables — see README.
const postgresStore = makeStore({
  async create(order) {
    await ensureOrdersTable();
    await getPgPool().query(
      "INSERT INTO orders (id, status, data) VALUES ($1, $2, $3)",
      [order.id, order.status, JSON.stringify(order)]
    );
    return order;
  },
  async get(id) {
    await ensureOrdersTable();
    const { rows } = await getPgPool().query("SELECT data FROM orders WHERE id = $1", [id]);
    return rows.length ? rows[0].data : null;
  },
  async list() {
    await ensureOrdersTable();
    const { rows } = await getPgPool().query(
      "SELECT data FROM orders ORDER BY created_at DESC LIMIT 500"
    );
    return rows.map((row) => row.data);
  },
  async save(order) {
    await ensureOrdersTable();
    await getPgPool().query(
      `INSERT INTO orders (id, status, data) VALUES ($1, $2, $3)
       ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, data = EXCLUDED.data`,
      [order.id, order.status, JSON.stringify(order)]
    );
  },
});

/* ---------------- Vercel Blob (BLOB_READ_WRITE_TOKEN) ---------------- */

// One PRIVATE JSON blob per order at orders/<id>.json. Private matters:
// orders contain names, phone numbers and addresses, so they must never
// be reachable by a public URL.
function blobPath(id) {
  return `orders/${id}.json`;
}

async function readBlobOrder(pathname) {
  const { get } = require("@vercel/blob");
  const result = await get(pathname, {
    access: "private",
    // Orders change status; never serve a cached copy.
    useCache: false,
    token: process.env.BLOB_READ_WRITE_TOKEN,
  });
  if (!result || !result.stream) return null;
  const text = await new Response(result.stream).text();
  return JSON.parse(text);
}

async function writeBlobOrder(order, allowOverwrite) {
  const { put } = require("@vercel/blob");
  await put(blobPath(order.id), JSON.stringify(order), {
    access: "private",
    contentType: "application/json",
    addRandomSuffix: false,
    allowOverwrite,
    token: process.env.BLOB_READ_WRITE_TOKEN,
  });
}

const blobStore = makeStore({
  async create(order) {
    await writeBlobOrder(order, false);
    return order;
  },
  async get(id) {
    try {
      return await readBlobOrder(blobPath(id));
    } catch (err) {
      // A missing blob surfaces as an error in some SDK versions.
      if (/not found/i.test(String(err && err.message))) return null;
      throw err;
    }
  },
  async list() {
    const { list } = require("@vercel/blob");
    const orders = [];
    let cursor;
    do {
      const page = await list({
        prefix: "orders/",
        cursor,
        token: process.env.BLOB_READ_WRITE_TOKEN,
      });
      for (const blob of page.blobs) {
        const order = await readBlobOrder(blob.pathname);
        if (order) orders.push(order);
      }
      cursor = page.hasMore ? page.cursor : undefined;
    } while (cursor);
    return orders;
  },
  async save(order) {
    await writeBlobOrder(order, true);
  },
});

/* ---------------- Adapter selection ---------------- */

function getStore() {
  if (process.env.DATABASE_URL) return postgresStore;
  if (process.env.BLOB_READ_WRITE_TOKEN) return blobStore;
  if (isProduction()) {
    throw httpError(
      503,
      "Database not configured. Set DATABASE_URL (Postgres) or BLOB_READ_WRITE_TOKEN (Vercel Blob) in the deployment environment variables."
    );
  }
  if (!warnedAboutMemory) {
    warnedAboutMemory = true;
    console.warn(
      "⚠️  QuickBite: no DATABASE_URL or BLOB_READ_WRITE_TOKEN set — using the " +
        "IN-MEMORY store. Orders will be lost when the server restarts. " +
        "This is for local development only."
    );
  }
  return memoryStore;
}

module.exports = {
  getStore,
  ORDER_STATUSES,
  // Test helper: wipe the in-memory store between test runs.
  __clearMemoryForTests() {
    memoryOrders.clear();
  },
};
