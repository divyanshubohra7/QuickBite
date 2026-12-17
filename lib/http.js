// Small helpers shared by every API handler, so each endpoint file stays
// focused on its own job. Handlers use the plain Node (req, res) style,
// which works both on Vercel serverless functions and in our local
// dev server (lib/dev-server.js).

const MAX_BODY_BYTES = 100 * 1024; // 100 KB is plenty for an order

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(body);
}

function sendError(res, status, message) {
  sendJson(res, status, { error: message });
}

// Reads and parses a JSON request body. On Vercel the body may already be
// parsed into req.body; locally we read it from the request stream.
// Resolves to {} for an empty body, throws an Error with .status on problems.
async function readJsonBody(req) {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === "object") return req.body;
    if (typeof req.body === "string") {
      if (req.body.length > MAX_BODY_BYTES) throw httpError(413, "Request body too large.");
      return req.body.trim() ? parseJson(req.body) : {};
    }
  }

  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw httpError(413, "Request body too large.");
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString("utf8").trim();
  return text ? parseJson(text) : {};
}

function parseJson(text) {
  try {
    const value = JSON.parse(text);
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
      throw httpError(400, "Request body must be a JSON object.");
    }
    return value;
  } catch (err) {
    if (err.status) throw err;
    throw httpError(400, "Request body is not valid JSON.");
  }
}

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

// Very small in-memory rate limiter. NOTE: on serverless hosting each
// instance has its own memory, so this only slows down casual abuse —
// it is not real protection. A shared store (e.g. Upstash) would be the
// production answer; see README limitations.
const buckets = new Map();

function rateLimited(key, limit, windowMs) {
  const now = Date.now();
  const bucket = (buckets.get(key) || []).filter((t) => now - t < windowMs);
  if (bucket.length >= limit) {
    buckets.set(key, bucket);
    return true;
  }
  bucket.push(now);
  buckets.set(key, bucket);
  return false;
}

function clientIp(req) {
  const forwarded = req.headers && req.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded) return forwarded.split(",")[0].trim();
  return (req.socket && req.socket.remoteAddress) || "unknown";
}

// Wraps a handler so thrown httpErrors become clean JSON errors and
// unexpected errors become a generic 500 (details go to the server log,
// never to the client).
function withErrorHandling(handler) {
  return async (req, res) => {
    try {
      await handler(req, res);
    } catch (err) {
      if (err && err.status) {
        sendError(res, err.status, err.message);
      } else {
        console.error("Unhandled API error:", err);
        if (!res.writableEnded) sendError(res, 500, "Something went wrong on the server.");
      }
    }
  };
}

function methodNotAllowed(res, allowed) {
  res.setHeader("Allow", allowed.join(", "));
  sendError(res, 405, `Method not allowed. Use ${allowed.join(" or ")}.`);
}

module.exports = {
  sendJson,
  sendError,
  readJsonBody,
  httpError,
  rateLimited,
  clientIp,
  withErrorHandling,
  methodNotAllowed,
};
