// QuickBite admin dashboard.
// Login sets an HttpOnly cookie on the server; this script never sees or
// stores the password after submitting it. All customer-supplied text is
// escaped before going into innerHTML (names/addresses are untrusted!).

const $ = (id) => document.getElementById(id);
const rs = (n) => "₹" + n;

function esc(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

const STATUSES = [
  "pending_payment",
  "payment_submitted",
  "confirmed",
  "preparing",
  "out_for_delivery",
  "delivered",
  "cancelled",
];
const STATUS_LABELS = {
  pending_payment: "Pending payment",
  payment_submitted: "Payment submitted",
  confirmed: "Confirmed",
  preparing: "Preparing",
  out_for_delivery: "Out for delivery",
  delivered: "Delivered",
  cancelled: "Cancelled",
};

async function api(path, options = {}) {
  const response = await fetch(path, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const err = new Error(data.error || "Something went wrong.");
    err.status = response.status;
    throw err;
  }
  return data;
}

function showOrdersView(show) {
  $("loginView").classList.toggle("hidden", show);
  $("ordersView").classList.toggle("hidden", !show);
  $("logoutBtn").classList.toggle("hidden", !show);
}

function orderCard(order) {
  const when = new Date(order.createdAt).toLocaleString("en-IN");
  const paymentLine = order.utr
    ? `UTR: <strong>${esc(order.utr)}</strong> — ${
        order.paymentVerified
          ? `<span class="verified">verified ✓</span>`
          : `<span class="unverified">NOT verified — check your bank app</span>`
      }`
    : `<span class="unverified">No payment reference submitted yet</span>`;

  return `
  <article class="order-card" data-order="${esc(order.id)}">
    <h3>${esc(order.id)} · ${rs(order.total)}
      <span class="status-pill">${esc(STATUS_LABELS[order.status] || order.status)}</span></h3>
    <div class="order-meta">
      ${esc(when)}<br>
      ${esc(order.customer.name)} · ${esc(order.customer.phone)}<br>
      ${esc(order.customer.address)}<br>
      ${paymentLine}
    </div>
    <ul class="order-items">
      ${order.items
        .map((item) => `<li>${esc(item.name)} × ${item.qty} — ${rs(item.subtotal)}</li>`)
        .join("")}
    </ul>
    <div class="order-actions">
      <select data-field="status" aria-label="Order status">
        ${STATUSES.map(
          (s) =>
            `<option value="${s}" ${s === order.status ? "selected" : ""}>${STATUS_LABELS[s]}</option>`
        ).join("")}
      </select>
      <label><input type="checkbox" data-field="paymentVerified"
        ${order.paymentVerified ? "checked" : ""}> Payment verified</label>
      <button class="add" data-save="${esc(order.id)}">Save</button>
      <span class="muted" data-saved></span>
    </div>
  </article>`;
}

async function loadOrders() {
  try {
    const data = await api("/api/admin/orders");
    showOrdersView(true);
    $("ordersMsg").textContent = "";
    $("ordersList").innerHTML = data.orders.length
      ? data.orders.map(orderCard).join("")
      : `<p class="muted">No orders yet.</p>`;
  } catch (err) {
    if (err.status === 401) {
      showOrdersView(false);
    } else {
      showOrdersView(true);
      $("ordersMsg").textContent = err.message;
    }
  }
}

$("loginForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  $("loginMsg").textContent = "";
  try {
    await api("/api/admin/login", {
      method: "POST",
      body: JSON.stringify({ password: $("password").value }),
    });
    $("password").value = "";
    loadOrders();
  } catch (err) {
    $("loginMsg").textContent = err.message;
  }
});

$("logoutBtn").addEventListener("click", async () => {
  await api("/api/admin/logout", { method: "POST" }).catch(() => {});
  showOrdersView(false);
});

$("refreshBtn").addEventListener("click", loadOrders);

document.addEventListener("click", async (event) => {
  const button = event.target.closest("[data-save]");
  if (!button) return;
  const card = button.closest("[data-order]");
  const status = card.querySelector('[data-field="status"]').value;
  const paymentVerified = card.querySelector('[data-field="paymentVerified"]').checked;
  const savedNote = card.querySelector("[data-saved]");
  button.disabled = true;
  try {
    await api(`/api/admin/orders/${encodeURIComponent(button.dataset.save)}`, {
      method: "PATCH",
      body: JSON.stringify({ status, paymentVerified }),
    });
    savedNote.textContent = "Saved ✓";
    loadOrders(); // re-render so badges/warnings reflect the new state
  } catch (err) {
    savedNote.textContent = err.message;
    button.disabled = false;
  }
});

// If the admin cookie is still valid, go straight to the orders.
loadOrders();
