// QuickBite storefront.
// The cart object { itemId: quantity } is the single source of truth on
// the client; every click updates it, saves it to localStorage, and
// re-renders. Prices shown here come from /api/menu, and the server
// recalculates the real total when the order is placed — the browser's
// numbers are never trusted.

const $ = (id) => document.getElementById(id);
const rs = (n) => "₹" + n;

// Escape anything rendered into HTML so user/menu text can never inject
// markup (XSS). Use this for EVERY string that goes into innerHTML.
function esc(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

let MENU = [];
let categories = ["All"];
let activeCategory = "All";
let searchText = "";
let vegOnly = false;
let cart = {};
let step = "cart"; // "cart" | "pay" | "done"
let currentOrder = null; // order + payment details returned by the server
let customerPhone = "";

try {
  cart = JSON.parse(localStorage.getItem("qb_cart") || "{}");
} catch {
  cart = {};
}
const saveCart = () => {
  try {
    localStorage.setItem("qb_cart", JSON.stringify(cart));
  } catch {
    /* private mode etc. — cart just won't persist */
  }
};

const findItem = (id) => MENU.find((item) => item.id === Number(id));
const cartCount = () => Object.values(cart).reduce((a, b) => a + b, 0);
const cartTotal = () =>
  Object.entries(cart).reduce((sum, [id, qty]) => {
    const item = findItem(id);
    return item ? sum + item.price * qty : sum;
  }, 0);

async function api(path, options = {}) {
  const response = await fetch(path, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Something went wrong. Please try again.");
  return data;
}

/* ---------------- Menu ---------------- */

function visibleItems() {
  return MENU.filter((item) => {
    if (activeCategory !== "All" && item.category !== activeCategory) return false;
    if (vegOnly && !item.veg) return false;
    if (searchText && !item.name.toLowerCase().includes(searchText)) return false;
    return true;
  });
}

function renderMenu() {
  $("tabs").innerHTML = categories
    .map(
      (c) =>
        `<button class="tab ${c === activeCategory ? "on" : ""}" data-category="${esc(c)}">${esc(c)}</button>`
    )
    .join("");

  const items = visibleItems();
  $("grid").innerHTML = items.length
    ? items
        .map(
          (item) => `
      <div class="card">
        <div class="emoji">${esc(item.emoji)}</div>
        <h3>${esc(item.name)}</h3>
        <span class="veg-badge ${item.veg ? "" : "nonveg"}">${item.veg ? "VEG" : "NON-VEG"}</span>
        <p>${esc(item.description)}</p>
        <div class="row"><span class="price">${rs(item.price)}</span>
        <button class="add" data-add="${item.id}">Add</button></div>
      </div>`
        )
        .join("")
    : `<p class="muted">No items match. Try a different search or category.</p>`;
}

async function loadMenu() {
  try {
    const data = await api("/api/menu");
    MENU = data.items;
    categories = data.categories;
    // Drop cart entries that no longer exist on the menu.
    for (const id of Object.keys(cart)) if (!findItem(id)) delete cart[id];
    saveCart();
    renderMenu();
    renderCart();
  } catch (err) {
    $("grid").innerHTML = `<p class="muted">Could not load the menu: ${esc(err.message)}</p>`;
  }
}

/* ---------------- Cart / checkout / payment panel ---------------- */

function renderCart() {
  $("count").textContent = cartCount();
  const view = $("cartView");

  if (step === "pay" && currentOrder) return renderPayment(view);
  if (step === "done" && currentOrder) return renderDone(view);

  const ids = Object.keys(cart);
  if (!ids.length) {
    view.innerHTML = `<h2>Your order</h2><p class="muted">Your cart is empty. Go add something tasty.</p>`;
    return;
  }
  view.innerHTML =
    `<h2>Your order</h2><div class="items">` +
    ids
      .map((id) => {
        const item = findItem(id);
        return `<div class="item"><div>${esc(item.emoji)} ${esc(item.name)}<br>
          <span class="muted">${rs(item.price)}</span></div>
          <div class="qty"><button data-dec="${id}" aria-label="Decrease">−</button>
          <span>${cart[id]}</span>
          <button data-inc="${id}" aria-label="Increase">+</button></div></div>`;
      })
      .join("") +
    `</div>
    <div class="total"><span>Total</span><span>${rs(cartTotal())}</span></div>
    <input id="nm" placeholder="Your name" autocomplete="name">
    <input id="ph" placeholder="Phone number (10-digit)" inputmode="tel" autocomplete="tel">
    <textarea id="ad" rows="2" placeholder="Delivery address"></textarea>
    <div class="msg" id="msg"></div>
    <button class="primary" id="place">Place order</button>`;
}

function renderPayment(view) {
  const { order, payment } = currentOrder;
  const upiBlock = payment.upiLink
    ? `<a class="primary" href="${esc(payment.upiLink)}">Open UPI app</a>
       <div id="qr" class="qr"></div>
       <button class="add full" id="copyUpi">Copy UPI ID</button>
       <p class="muted">Pay ${rs(order.total)} to ${esc(payment.upiId)}, then enter the
       12-digit reference number (UTR) from your payment app below.</p>`
    : `<div class="warning">Online UPI payment is not configured on this site yet.
       Your order is saved — please contact the restaurant to pay.</div>`;

  view.innerHTML = `
    <h2>Pay ${rs(order.total)}</h2>
    <p class="muted">Order id: <strong>${esc(order.id)}</strong></p>
    ${upiBlock}
    <input id="utr" placeholder="12-digit UPI reference (UTR)" inputmode="numeric">
    <div class="msg" id="msg"></div>
    <button class="primary" id="paid">I've paid</button>
    <p class="muted">The restaurant verifies every payment in their bank app
    before confirming, so confirmation may take a few minutes.</p>`;

  if (payment.upiLink) {
    try {
      // qrcodejs is loaded from a CDN in index.html.
      new QRCode($("qr"), { text: payment.upiLink, width: 180, height: 180 });
    } catch {
      $("qr").textContent = "QR unavailable — use the Open UPI app button or copy the UPI ID.";
    }
  }
}

function renderDone(view) {
  const { order, payment } = currentOrder;
  const whatsapp = payment.whatsappNumber
    ? `<a class="primary" target="_blank" rel="noopener"
         href="https://wa.me/${esc(payment.whatsappNumber)}?text=${encodeURIComponent(
           `Hi! I just placed QuickBite order ${order.id} for ${rs(order.total)} and submitted my payment reference.`
         )}">Message the restaurant on WhatsApp</a>`
    : "";
  view.innerHTML = `
    <div class="done">
      <div class="emoji">🎉</div>
      <h2>Order received!</h2>
      <p class="muted">Order id <strong>${esc(order.id)}</strong> · ${rs(order.total)}<br>
      Your payment reference is with the restaurant. They'll verify it and
      confirm your order — track it below with your phone number.</p>
      ${whatsapp}
      <button class="add" id="trackThis">Track this order</button>
      <button class="add" id="again">Order more</button>
    </div>`;
}

/* ---------------- Toast ---------------- */

let toastTimer;
function toast(message) {
  $("toastMsg").textContent = message;
  $("toast").classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $("toast").classList.remove("show"), 2200);
}

/* ---------------- Actions ---------------- */

async function placeOrder() {
  const name = $("nm").value.trim();
  const phone = $("ph").value.trim();
  const address = $("ad").value.trim();
  const items = Object.entries(cart).map(([id, qty]) => ({ id: Number(id), qty }));
  try {
    currentOrder = await api("/api/orders", {
      method: "POST",
      body: JSON.stringify({ name, phone, address, items }),
    });
    customerPhone = phone;
    step = "pay";
    renderCart();
  } catch (err) {
    $("msg").textContent = err.message;
  }
}

async function submitUtr() {
  const utr = $("utr").value.trim();
  try {
    const data = await api(`/api/orders/${encodeURIComponent(currentOrder.order.id)}/payment`, {
      method: "POST",
      body: JSON.stringify({ utr }),
    });
    currentOrder = { ...currentOrder, order: data.order };
    cart = {};
    saveCart();
    step = "done";
    renderCart();
  } catch (err) {
    $("msg").textContent = err.message;
  }
}

const STATUS_LABELS = {
  pending_payment: "Waiting for payment",
  payment_submitted: "Payment submitted — being verified",
  confirmed: "Confirmed",
  preparing: "Being prepared",
  out_for_delivery: "Out for delivery",
  delivered: "Delivered",
  cancelled: "Cancelled",
};

async function checkStatus(orderId, phone) {
  const result = $("statusResult");
  result.innerHTML = `<p class="muted">Checking…</p>`;
  try {
    const data = await api(
      `/api/orders/${encodeURIComponent(orderId)}?phone=${encodeURIComponent(phone)}`
    );
    const order = data.order;
    result.innerHTML = `
      <p>Order <strong>${esc(order.id)}</strong> · ${rs(order.total)}<br>
      <span class="status-pill">${esc(STATUS_LABELS[order.status] || order.status)}</span>
      ${order.paymentVerified ? `<span class="verified">Payment verified ✓</span>` : ""}</p>
      <p class="muted">${order.items
        .map((item) => `${esc(item.name)} × ${item.qty}`)
        .join(", ")}</p>`;
  } catch (err) {
    result.innerHTML = `<p class="msg">${esc(err.message)}</p>`;
  }
}

/* ---------------- Events ---------------- */

document.addEventListener("click", (event) => {
  const t = event.target;

  if (t.dataset.category) {
    activeCategory = t.dataset.category;
    renderMenu();
  }
  if (t.dataset.add) {
    const id = t.dataset.add;
    cart[id] = Math.min((cart[id] || 0) + 1, 20);
    saveCart();
    renderCart();
    toast(`✅ ${findItem(id).name} added to cart`);
  }
  if (t.dataset.inc) {
    cart[t.dataset.inc] = Math.min(cart[t.dataset.inc] + 1, 20);
    saveCart();
    renderCart();
  }
  if (t.dataset.dec) {
    if (--cart[t.dataset.dec] <= 0) delete cart[t.dataset.dec];
    saveCart();
    renderCart();
  }
  if (t.id === "toastView" || t.id === "openCart") {
    $("toast").classList.remove("show");
    if (step === "done") step = "cart";
    renderCart();
    $("panel").classList.add("open");
  }
  if (t.id === "closeCart") $("panel").classList.remove("open");
  if (t.id === "place") placeOrder();
  if (t.id === "paid") submitUtr();
  if (t.id === "copyUpi") {
    const upiId = currentOrder && currentOrder.payment.upiId;
    if (upiId && navigator.clipboard) {
      navigator.clipboard.writeText(upiId).then(
        () => toast("UPI ID copied"),
        () => toast("Copy blocked — type the UPI ID manually")
      );
    }
  }
  if (t.id === "again") {
    step = "cart";
    currentOrder = null;
    renderCart();
    $("panel").classList.remove("open");
  }
  if (t.id === "trackThis") {
    $("panel").classList.remove("open");
    $("statusOrderId").value = currentOrder.order.id;
    $("statusPhone").value = customerPhone;
    checkStatus(currentOrder.order.id, customerPhone);
    $("statusResult").scrollIntoView({ behavior: "smooth" });
  }
  if (t.id === "checkStatus") {
    checkStatus($("statusOrderId").value.trim(), $("statusPhone").value.trim());
  }
});

$("search").addEventListener("input", (event) => {
  searchText = event.target.value.trim().toLowerCase();
  renderMenu();
});
$("vegOnly").addEventListener("change", (event) => {
  vegOnly = event.target.checked;
  renderMenu();
});

loadMenu();
renderCart();
