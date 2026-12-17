# QuickBite 🍴

A food-ordering web app: customers browse a menu, build a cart, place an
order, and pay by UPI; the owner logs into an admin dashboard to verify
payments and move orders through delivery statuses.

It is one Vercel-deployable project with **no build step**: static
HTML/CSS/JS in `public/`, Node serverless functions in `api/`, shared
logic in `lib/`. The only dependencies are `pg` (Postgres) and
`@vercel/blob` (Vercel Blob storage) — and only one of them is used at a
time, depending on which environment variables you set.

## Architecture

```
Customer browser                     Admin browser
  public/index.html + app.js           public/admin.html + admin.js
        |                                     |
        |  fetch() JSON                       |  fetch() JSON + session cookie
        v                                     v
+---------------------------------------------------------------+
|  Vercel serverless functions (api/)                           |
|    GET   /api/menu                 menu + categories          |
|    POST  /api/orders               create order (server       |
|                                    calculates the total!)     |
|    POST  /api/orders/:id/payment   submit UPI reference (UTR) |
|    GET   /api/orders/:id?phone=    customer status check      |
|    POST  /api/admin/login          password -> signed cookie  |
|    GET   /api/admin/orders         all orders, newest first   |
|    PATCH /api/admin/orders/:id     status / payment verified  |
+------------------------------+-------------------------------+
                               |
                        lib/store.js  (one interface,
                        three adapters, chosen by env vars)
                               |
        +----------------------+-----------------------+
        v                      v                       v
  Postgres               Vercel Blob            In-memory
  (DATABASE_URL)         (BLOB_READ_WRITE_      (local dev only;
  orders table,          TOKEN) one private     orders lost on
  JSONB document         JSON blob per order    restart; refused
  per order                                     in production)
```

Key design points:

- **The server never trusts the browser's prices.** The client sends
  item ids + quantities; `lib/orders.js` prices them from `lib/menu.js`.
- **Admin auth** is a password from an env var, compared timing-safely,
  exchanged for an HMAC-signed, HttpOnly session cookie (`lib/auth.js`).
- **Order status flow:** `pending_payment → payment_submitted →
  confirmed → preparing → out_for_delivery → delivered` (or `cancelled`).
- **Customer status checks** require the phone number used on the order,
  so an order id alone reveals nothing.

## Run locally

```bash
npm install
cp .env.example .env   # then edit .env: set ADMIN_PASSWORD + ADMIN_SECRET
npm run dev            # http://localhost:3000  (admin: /admin.html)
npm test               # node --test integration tests
```

Without `DATABASE_URL` or `BLOB_READ_WRITE_TOKEN`, orders are kept in
memory and disappear when the server restarts — fine for trying it out,
and the server prints a loud warning. In production (Vercel), order
creation returns `503 Database not configured` instead of silently
losing orders.

## Environment variables

| Variable | Required | Purpose |
|---|---|---|
| `DATABASE_URL` | One of these two, in production | Postgres connection string (Neon/Supabase). Tables are created automatically. |
| `BLOB_READ_WRITE_TOKEN` | One of these two, in production | Vercel Blob token. Vercel sets it automatically when you connect a Blob store to the project. |
| `ADMIN_PASSWORD` | Yes | Password for `/admin.html`. Use a long one. |
| `ADMIN_SECRET` | Yes | Random string used to sign admin session cookies. Generate: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` |
| `UPI_ID` | For payments | UPI id customers pay to. Shown on the payment screen (see limitations). |
| `WHATSAPP_NUMBER` | Optional | Digits with country code (e.g. `91XXXXXXXXXX`). Adds a "message the restaurant" button after ordering. |

No secret, UPI id, or phone number is hardcoded anywhere in this repo —
config comes only from environment variables, and `.env` is gitignored.

## Deploy (GitHub → Vercel)

1. Push this folder to a GitHub repo.
2. On [vercel.com](https://vercel.com): **Add New → Project**, import the
   repo. Framework preset: **Other**. No build command, no output
   directory override — Vercel serves `public/` and turns `api/` files
   into serverless functions automatically.
3. Choose a database and add its env var in
   **Project Settings → Environment Variables**:
   - **Option A — Postgres (recommended):** create a free database on
     [Neon](https://neon.tech) or [Supabase](https://supabase.com), copy
     its connection string, set it as `DATABASE_URL`. The `orders` table
     is created on first use. This is the better choice if you want to
     query/report on orders with SQL later (good DBMS practice, too).
   - **Option B — Vercel Blob:** in the Vercel project, **Storage →
     Create → Blob**, connect it to the project. Vercel injects
     `BLOB_READ_WRITE_TOKEN` for you. Zero extra accounts, but orders are
     JSON files — no SQL queries, and listing reads every order file, so
     it won't scale to thousands of orders.
4. Set `ADMIN_PASSWORD`, `ADMIN_SECRET`, `UPI_ID`, and optionally
   `WHATSAPP_NUMBER` in the same Environment Variables screen.
5. Deploy (or redeploy after adding env vars — env changes need a new
   deployment to take effect).
6. Open `https://your-project.vercel.app/admin.html`, log in, place a
   test order from the storefront, and confirm it appears in the
   dashboard before sharing the link with anyone.

## Using the admin dashboard

Go to `/admin.html`, log in, and you'll see orders newest-first with
items, total, customer name/phone/address, and the submitted UTR.

For each `payment_submitted` order:

1. Open your bank/UPI app and confirm the money actually arrived —
   check both the **amount** and the **UTR**.
2. Tick **Payment verified**, set status to **Confirmed**, click **Save**.
3. Move it through **Preparing → Out for delivery → Delivered** as you go.

## Honest limitations

- **Manual UPI is not a payment gateway.** Nothing verifies payment
  automatically. A customer can submit any 12 digits as a UTR. The
  dashboard warns about this, but the discipline of checking your bank
  app before delivering is on you. Real verification means a gateway
  (Razorpay/Cashfree/PhonePe) with a merchant account, KYC, and webhook
  verification — the natural next version of this project.
- **Your UPI id (and WhatsApp number, if set) are visible to customers.**
  That's inherent to UPI deep links/QR codes. If your UPI id contains
  your personal phone number, strangers who open the site get that
  number. Consider a separate UPI id / number for the shop.
- **No customer accounts.** Order tracking uses order id + phone number.
  Anyone who knows both can see that order's status and items.
- **Rate limiting is best-effort.** It's in-memory per serverless
  instance, so it slows casual abuse but is not real protection.
- **The menu is seed data in `lib/menu.js`.** Changing items/prices means
  editing code and redeploying (see below to move it to the database).
- **No delivery fees, taxes, discounts, stock, or opening hours.** The
  total is simply the sum of items.
- **Blob storage doesn't scale** for order listing (see deployment
  options). Postgres is the grown-up choice.

### Moving the menu to the database

Create a `menu_items` table (`id`, `name`, `category`, `price`, `emoji`,
`description`, `veg`, `available`), seed it from `lib/menu.js`, then
change `api/menu.js` and `priceItems()` in `lib/orders.js` to read from
it (cache for a minute — the menu changes rarely). Add admin endpoints
to edit items, and you've got a real CMS. Prices must still be read
server-side at order time, never accepted from the client.

## Explain this in a viva / interview

- **"Walk me through placing an order."** The browser POSTs item ids and
  quantities. The server validates the customer details, looks up prices
  in its own menu data, computes the total, saves the order as
  `pending_payment`, and returns an order id plus a UPI deep link. The
  customer pays in their UPI app and submits the UTR, moving the order
  to `payment_submitted`. The admin verifies the money in their bank app
  and confirms. I deliberately don't trust client-sent prices — that's
  the classic price-tampering vulnerability.
- **"Why serverless functions?"** Each API route is a small Node function
  Vercel runs on demand; there's no server to manage and it scales to
  zero cost when idle. The trade-off: functions are stateless, so all
  state lives in the database, and in-memory tricks like rate limiting
  only work per-instance.
- **"How does admin login work without a library?"** The password lives
  in an env var and is compared with `crypto.timingSafeEqual` to avoid
  timing attacks. On success the server sets an HttpOnly cookie
  containing an expiry signed with HMAC-SHA256 using a server secret, so
  the browser can't read it (XSS can't steal it) or forge it.
- **"Why JSONB / JSON blobs for orders?"** It keeps the three storage
  adapters identical and the code readable at this scale. The honest
  trade-off: reporting queries are harder than with normalised
  `orders`/`order_items` tables, which is what I'd do next — along with
  a `menu_items` table and Razorpay webhook-verified payments.
- **"What's the weakest part?"** Payment verification is manual. A fake
  UTR gets an order to `payment_submitted`; only the admin checking
  their bank app stops a free meal. I chose to surface that clearly in
  the UI instead of pretending the UTR proves payment.
