// Local development server: plain Node http, no dependencies.
// It serves public/ as static files and routes /api/* to the same
// handler files Vercel will run as serverless functions, so local
// behaviour matches production as closely as possible.
//
// Run it with: npm run dev   (then open http://localhost:3000)
const http = require("http");
const fs = require("fs");
const path = require("path");

const PUBLIC_DIR = path.join(__dirname, "..", "public");

// Tiny .env loader for local dev only (Vercel injects env vars itself).
// Existing environment variables win over .env values.
function loadDotEnv() {
  const envPath = path.join(__dirname, "..", ".env");
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, "utf8").split("\n")) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!match) continue;
    const [, key, rawValue] = match;
    if (process.env[key] !== undefined) continue;
    process.env[key] = rawValue.replace(/^["']|["']$/g, "");
  }
}

// Route table mirroring Vercel's file-based routing under api/.
// ":id" segments are exposed to handlers as req.query.id, like Vercel.
const ROUTES = [
  ["GET", /^\/api\/menu$/, () => require("../api/menu")],
  ["POST", /^\/api\/orders$/, () => require("../api/orders")],
  ["GET", /^\/api\/orders\/([^/]+)$/, () => require("../api/orders/[id]")],
  ["POST", /^\/api\/orders\/([^/]+)\/payment$/, () => require("../api/orders/[id]/payment")],
  ["POST", /^\/api\/admin\/login$/, () => require("../api/admin/login")],
  ["POST", /^\/api\/admin\/logout$/, () => require("../api/admin/logout")],
  ["GET", /^\/api\/admin\/orders$/, () => require("../api/admin/orders")],
  ["PATCH", /^\/api\/admin\/orders\/([^/]+)$/, () => require("../api/admin/orders/[id]")],
];

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

function serveStatic(req, res, pathname) {
  const relative = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  const filePath = path.join(PUBLIC_DIR, relative);
  // Block path traversal (e.g. /../lib/store.js).
  if (!filePath.startsWith(PUBLIC_DIR + path.sep) && filePath !== PUBLIC_DIR) {
    res.statusCode = 403;
    return res.end("Forbidden");
  }
  fs.readFile(filePath, (err, content) => {
    if (err) {
      res.statusCode = 404;
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      return res.end("Not found");
    }
    res.statusCode = 200;
    res.setHeader("Content-Type", MIME_TYPES[path.extname(filePath)] || "application/octet-stream");
    res.end(content);
  });
}

function createServer() {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    const pathname = decodeURIComponent(url.pathname);

    if (pathname.startsWith("/api/")) {
      req.query = Object.fromEntries(url.searchParams.entries());
      for (const [method, pattern, loadHandler] of ROUTES) {
        const match = pathname.match(pattern);
        if (!match) continue;
        if (req.method !== method) continue;
        if (match[1]) req.query.id = decodeURIComponent(match[1]);
        return loadHandler()(req, res);
      }
      res.statusCode = 404;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      return res.end(JSON.stringify({ error: "API route not found." }));
    }

    if (req.method !== "GET") {
      res.statusCode = 405;
      return res.end("Method not allowed");
    }
    serveStatic(req, res, pathname);
  });
}

if (require.main === module) {
  loadDotEnv();
  const port = Number(process.env.PORT) || 3000;
  createServer().listen(port, () => {
    console.log(`QuickBite dev server: http://localhost:${port}`);
    console.log(`Admin dashboard:     http://localhost:${port}/admin.html`);
    if (!process.env.DATABASE_URL && !process.env.BLOB_READ_WRITE_TOKEN) {
      console.log("No database configured — orders are kept in memory and lost on restart.");
    }
  });
}

module.exports = { createServer, loadDotEnv };
