// Integration tests: they boot the real dev server on a random port and
// talk to it over HTTP, exactly like the browser does. The in-memory
// store is used (no DATABASE_URL / BLOB token), with test-only env vars.
process.env.NODE_ENV = "test";
process.env.ADMIN_PASSWORD = "test-admin-password";
process.env.ADMIN_SECRET = "test-secret-for-signing-cookies";
process.env.UPI_ID = "quickbite-test@examplebank";
delete process.env.DATABASE_URL;
delete process.env.BLOB_READ_WRITE_TOKEN;
delete process.env.VERCEL;

const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { createServer } = require("../lib/dev-server");
const { __clearMemoryForTests } = require("../lib/store");

let server;
let base;

before(async () => {
  __clearMemoryForTests();
  server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => server.close());

async function request(path, options = {}) {
  const response = await fetch(base + path, {
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options,
  });
  const data = await response.json().catch(() => ({}));
  return { status: response.status, data, headers: response.headers };
}

const post = (path, body, headers) =>
  request(path, { method: "POST", body: JSON.stringify(body), headers });

const validOrder = {
  name: "Test Customer",
  phone: "9876543210",
  address: "Room 101, Test Hostel, Bengaluru",
  items: [
    { id: 1, qty: 2 }, // Margherita Pizza 249 x2
    { id: 10, qty: 1 }, // Fresh Lime Soda 69
  ],
};

test("GET /api/menu returns 10 items with veg flags", async () => {
  const { status, data } = await request("/api/menu");
  assert.equal(status, 200);
  assert.equal(data.items.length, 10);
  const chicken = data.items.find((item) => item.name === "Chicken Burger");
  assert.equal(chicken.veg, false);
  assert.ok(data.categories.includes("Pizza"));
});

test("order creation calculates the total on the server, ignoring client prices", async () => {
  const { status, data } = await post("/api/orders", {
    ...validOrder,
    // A tampering client tries to set its own prices/total — must be ignored.
    total: 1,
    items: [
      { id: 1, qty: 2, price: 1 },
      { id: 10, qty: 1, price: 1 },
    ],
  });
  assert.equal(status, 201);
  assert.equal(data.order.total, 249 * 2 + 69);
  assert.equal(data.order.status, "pending_payment");
  assert.match(data.order.id, /^QB-[0-9A-F]{8}$/);
  assert.ok(data.payment.upiLink.startsWith("upi://pay?"));
  assert.ok(decodeURIComponent(data.payment.upiLink).includes("am=567.00"));
});

test("order validation rejects bad phone, short address, unknown item, bad qty", async () => {
  const cases = [
    { ...validOrder, phone: "12345" },
    { ...validOrder, phone: "5876543210" }, // Indian mobiles start 6-9
    { ...validOrder, address: "short" },
    { ...validOrder, name: "" },
    { ...validOrder, items: [] },
    { ...validOrder, items: [{ id: 999, qty: 1 }] },
    { ...validOrder, items: [{ id: 1, qty: 0 }] },
    { ...validOrder, items: [{ id: 1, qty: 21 }] },
    { ...validOrder, items: [{ id: 1, qty: 1.5 }] },
  ];
  for (const body of cases) {
    const { status, data } = await post("/api/orders", body);
    assert.equal(status, 400, JSON.stringify(body));
    assert.ok(data.error);
  }
});

test("UTR submission moves the order to payment_submitted but does not verify it", async () => {
  const created = await post("/api/orders", validOrder);
  const id = created.data.order.id;

  const bad = await post(`/api/orders/${id}/payment`, { utr: "123" });
  assert.equal(bad.status, 400);

  const ok = await post(`/api/orders/${id}/payment`, { utr: "123456789012" });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.order.status, "payment_submitted");
  assert.equal(ok.data.order.paymentVerified, false);
  assert.equal(ok.data.order.utrSubmitted, true);
});

test("customer status check requires the matching phone number", async () => {
  const created = await post("/api/orders", validOrder);
  const id = created.data.order.id;

  const wrong = await request(`/api/orders/${id}?phone=9123456780`);
  assert.equal(wrong.status, 404);

  const right = await request(`/api/orders/${id}?phone=%2B91%2098765%2043210`);
  assert.equal(right.status, 200);
  assert.equal(right.data.order.id, id);
  // Customer view must not leak address/UTR fields.
  assert.equal(right.data.order.customer, undefined);
  assert.equal(right.data.order.utr, undefined);
});

test("admin login fails with a wrong password and succeeds with the right one", async () => {
  const wrong = await post("/api/admin/login", { password: "nope" });
  assert.equal(wrong.status, 401);

  const right = await post("/api/admin/login", { password: "test-admin-password" });
  assert.equal(right.status, 200);
  const cookie = right.headers.get("set-cookie");
  assert.ok(cookie.includes("qb_admin="));
  assert.ok(cookie.includes("HttpOnly"));
});

test("admin orders require login, then list newest first and accept updates", async () => {
  const anonymous = await request("/api/admin/orders");
  assert.equal(anonymous.status, 401);

  const login = await post("/api/admin/login", { password: "test-admin-password" });
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const auth = { Cookie: cookie };

  const created = await post("/api/orders", { ...validOrder, name: "Admin Test" });
  const id = created.data.order.id;
  await post(`/api/orders/${id}/payment`, { utr: "999888777666" });

  const list = await request("/api/admin/orders", { headers: auth });
  assert.equal(list.status, 200);
  assert.ok(list.data.orders.length >= 1);
  assert.equal(list.data.orders[0].id, id, "newest order first");
  assert.equal(list.data.orders[0].customer.phone, "9876543210");
  assert.equal(list.data.orders[0].utr, "999888777666");

  const patch = await request(`/api/admin/orders/${id}`, {
    method: "PATCH",
    headers: auth,
    body: JSON.stringify({ status: "confirmed", paymentVerified: true }),
  });
  assert.equal(patch.status, 200);
  assert.equal(patch.data.order.status, "confirmed");
  assert.equal(patch.data.order.paymentVerified, true);

  const badStatus = await request(`/api/admin/orders/${id}`, {
    method: "PATCH",
    headers: auth,
    body: JSON.stringify({ status: "flying" }),
  });
  assert.equal(badStatus.status, 400);

  const noAuthPatch = await request(`/api/admin/orders/${id}`, {
    method: "PATCH",
    body: JSON.stringify({ status: "delivered" }),
  });
  assert.equal(noAuthPatch.status, 401);
});
