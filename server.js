"use strict";

const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const vm = require("node:vm");
const crypto = require("node:crypto");

const ROOT = __dirname;

/* Load .env without extra dependencies (only sets values that are not already set). */
function loadEnvFile(file) {
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (error) {
    return;
  }
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (key && process.env[key] === undefined) process.env[key] = value;
  }
}
loadEnvFile(path.join(ROOT, ".env"));

if (!process.env.ADMIN_PASSWORD || process.env.ADMIN_PASSWORD === "change-me-to-a-long-random-password") {
  console.error("Set a real ADMIN_PASSWORD in .env before starting the server.");
  process.exit(1);
}

const { pool, ensureSchema } = require("./db");
const logic = require("./lookup");

/* Load the birthday index from data.js the same way the browser does. */
function loadEntries() {
  const sandbox = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, "data.js"), "utf8"), sandbox);
  return Array.isArray(sandbox.window.BIRTHDAY_INDEX) ? sandbox.window.BIRTHDAY_INDEX : [];
}
const entries = loadEntries();

const PORT = Number(process.env.PORT) || 5517;
const HOST = process.env.HOST || "127.0.0.1";
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const SESSION_COOKIE = "bi_admin";
const SESSION_KEY = crypto.createHash("sha256").update("bi-admin-session:" + ADMIN_PASSWORD).digest();

const PUBLIC_FILES = {
  "/": { file: "index.html", type: "text/html; charset=utf-8" },
  "/index.html": { file: "index.html", type: "text/html; charset=utf-8" },
  "/styles.css": { file: "styles.css", type: "text/css; charset=utf-8" },
  "/app.js": { file: "app.js", type: "text/javascript; charset=utf-8" },
  "/lookup.js": { file: "lookup.js", type: "text/javascript; charset=utf-8" },
  "/data.js": { file: "data.js", type: "text/javascript; charset=utf-8" },
  "/favicon.svg": { file: "favicon.svg", type: "image/svg+xml" },
  "/robots.txt": { file: "robots.txt", type: "text/plain; charset=utf-8" },
  "/admin.css": { file: "admin.css", type: "text/css; charset=utf-8" },
  "/admin.js": { file: "admin.js", type: "text/javascript; charset=utf-8" },
  "/admin-login.js": { file: "admin-login.js", type: "text/javascript; charset=utf-8" },
};

/* ------------------------------------------------------------------ helpers */

function securityHeaders(res) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "same-origin");
}

function sendJson(res, status, data, extraHeaders) {
  securityHeaders(res);
  res.writeHead(status, Object.assign({ "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }, extraHeaders || {}));
  res.end(JSON.stringify(data));
}

function sendFile(res, filePath, type, extraHeaders) {
  fs.readFile(filePath, function (error, buffer) {
    if (error) {
      sendJson(res, 404, { error: "Not found" });
      return;
    }
    securityHeaders(res);
    res.writeHead(200, Object.assign({ "Content-Type": type, "Cache-Control": "no-cache" }, extraHeaders || {}));
    res.end(buffer);
  });
}

function readJsonBody(req, maxBytes) {
  return new Promise(function (resolve, reject) {
    const limit = maxBytes || 2048;
    let size = 0;
    const chunks = [];
    req.on("data", function (chunk) {
      size += chunk.length;
      if (size > limit) {
        reject(Object.assign(new Error("Body too large"), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", function () {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        resolve(parsed && typeof parsed === "object" ? parsed : {});
      } catch (error) {
        reject(Object.assign(new Error("Invalid JSON"), { status: 400 }));
      }
    });
    req.on("error", function () {
      reject(Object.assign(new Error("Request error"), { status: 400 }));
    });
  });
}

function parseCookies(req) {
  const header = req.headers.cookie || "";
  const out = {};
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(value);
  }
  return out;
}

function isSecureRequest(req) {
  return req.headers["x-forwarded-proto"] === "https" || Boolean(req.socket.encrypted);
}

function cookieHeader(req, name, value, maxAgeSeconds) {
  const parts = [name + "=" + encodeURIComponent(value), "Path=/", "HttpOnly", "SameSite=Strict", "Max-Age=" + maxAgeSeconds];
  if (isSecureRequest(req)) parts.push("Secure");
  return parts.join("; ");
}

function signSession(exp) {
  const payload = String(exp);
  const sig = crypto.createHmac("sha256", SESSION_KEY).update(payload).digest("base64url");
  return payload + "." + sig;
}

function verifySession(req) {
  const token = parseCookies(req)[SESSION_COOKIE];
  if (!token) return false;
  const dot = token.indexOf(".");
  if (dot === -1) return false;
  const payload = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = crypto.createHmac("sha256", SESSION_KEY).update(payload).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
  const exp = Number(payload);
  return Number.isFinite(exp) && exp > Date.now();
}

function passwordMatches(candidate) {
  if (typeof candidate !== "string" || candidate.length === 0 || candidate.length > 512) return false;
  const a = crypto.createHash("sha256").update(candidate).digest();
  const b = crypto.createHash("sha256").update(ADMIN_PASSWORD).digest();
  return crypto.timingSafeEqual(a, b);
}

/* Session id cookie for anonymous lookups (one per browser). */
function ensureSessionId(req, res) {
  const existing = parseCookies(req).bi_sid;
  if (existing && /^[a-f0-9-]{36}$/i.test(existing)) return existing;
  const id = crypto.randomUUID();
  res.setHeader("Set-Cookie", cookieHeader(req, "bi_sid", id, 60 * 60 * 24 * 365));
  return id;
}

/* Simple in-memory login rate limit: 10 failures per IP in 15 minutes. */
const loginFailures = new Map();
function isLoginBlocked(ip) {
  const record = loginFailures.get(ip);
  if (!record) return false;
  if (Date.now() > record.resetAt) {
    loginFailures.delete(ip);
    return false;
  }
  return record.count >= 10;
}
function recordLoginFailure(ip) {
  const now = Date.now();
  const record = loginFailures.get(ip);
  if (!record || now > record.resetAt) {
    loginFailures.set(ip, { count: 1, resetAt: now + 15 * 60 * 1000 });
  } else {
    record.count += 1;
  }
}

function clientIp(req) {
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded) return forwarded.split(",")[0].trim();
  return req.socket.remoteAddress || "unknown";
}

/* ------------------------------------------------------------------ routes */

async function handlePublicLookup(req, res) {
  let body;
  try {
    body = await readJsonBody(req, 1024);
  } catch (error) {
    sendJson(res, error.status || 400, { error: error.message });
    return;
  }

  const day = logic.parseDay(body.day);
  const month = logic.parseMonth(body.month);
  if (day === null || month === null || day > logic.DAYS_IN_MONTH[month - 1]) {
    sendJson(res, 400, { error: "Invalid day or month." });
    return;
  }

  const result = logic.lookup(entries, String(day), String(month));
  if (result.status === "error" && result.code !== "not-found") {
    sendJson(res, 400, { error: "Invalid day or month." });
    return;
  }
  const found = result.status === "found";

  const sessionId = ensureSessionId(req, res);
  await pool.query(
    "INSERT INTO lookups (day, month, found, source, session_id) VALUES ($1, $2, $3, $4, $5)",
    [day, month, found, "web", sessionId]
  );
  securityHeaders(res);
  res.writeHead(204, Object.assign({ "Cache-Control": "no-store" }, res.getHeader("Set-Cookie") ? { "Set-Cookie": res.getHeader("Set-Cookie") } : {}));
  res.end();
}

async function handleAdminList(req, res, url) {
  const params = url.searchParams;
  const dayRaw = params.get("day");
  const monthRaw = params.get("month");
  const foundRaw = params.get("found");
  const sortRaw = params.get("sort") || "newest";
  const limitRaw = Number(params.get("limit") || 25);
  const offsetRaw = Number(params.get("offset") || 0);

  const where = [];
  const values = [];
  function add(value) {
    values.push(value);
    return "$" + values.length;
  }

  if (dayRaw !== null && dayRaw !== "") {
    const day = logic.parseDay(dayRaw);
    if (day === null) {
      sendJson(res, 400, { error: "Bad day filter." });
      return;
    }
    where.push("day = " + add(day));
  }
  if (monthRaw !== null && monthRaw !== "") {
    const month = logic.parseMonth(monthRaw);
    if (month === null) {
      sendJson(res, 400, { error: "Bad month filter." });
      return;
    }
    where.push("month = " + add(month));
  }
  if (foundRaw === "yes" || foundRaw === "no") {
    where.push("found = " + add(foundRaw === "yes"));
  }

  const orderBy = {
    newest: "looked_up_at DESC, id DESC",
    oldest: "looked_up_at ASC, id ASC",
    date: "month ASC, day ASC, looked_up_at DESC",
  }[sortRaw] || "looked_up_at DESC, id DESC";

  const limit = Math.min(Math.max(Number.isFinite(limitRaw) ? Math.trunc(limitRaw) : 25, 1), 100);
  const offset = Math.max(Number.isFinite(offsetRaw) ? Math.trunc(offsetRaw) : 0, 0);
  const whereSql = where.length ? " WHERE " + where.join(" AND ") : "";

  const totalResult = await pool.query("SELECT COUNT(*)::int AS total FROM lookups" + whereSql, values);
  const rowsResult = await pool.query(
    "SELECT id, day, month, found, looked_up_at, source, session_id FROM lookups" +
      whereSql +
      " ORDER BY " +
      orderBy +
      " LIMIT " +
      add(limit) +
      " OFFSET " +
      add(offset),
    values
  );

  sendJson(res, 200, {
    rows: rowsResult.rows,
    total: totalResult.rows[0].total,
    limit: limit,
    offset: offset,
  });
}

async function handleAdminStats(req, res) {
  const totals = await pool.query(
    "SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE found)::int AS found, COUNT(*) FILTER (WHERE NOT found)::int AS not_found, COUNT(*) FILTER (WHERE looked_up_at >= date_trunc('day', now()))::int AS today FROM lookups"
  );
  const topDates = await pool.query(
    "SELECT day, month, COUNT(*)::int AS count FROM lookups GROUP BY day, month ORDER BY count DESC, month ASC, day ASC LIMIT 8"
  );
  const byDay = await pool.query(
    "SELECT to_char(date_trunc('day', looked_up_at), 'YYYY-MM-DD') AS date, COUNT(*)::int AS count FROM lookups WHERE looked_up_at >= now() - interval '13 days' GROUP BY 1 ORDER BY 1 ASC"
  );
  sendJson(res, 200, {
    summary: totals.rows[0],
    topDates: topDates.rows.map(function (row) {
      return { day: row.day, month: row.month, label: logic.describeDate(row.day, row.month), count: row.count };
    }),
    byDay: byDay.rows,
  });
}

async function route(req, res) {
  const url = new URL(req.url, "http://localhost");
  const pathname = url.pathname;

  /* Public static assets */
  if (req.method === "GET" && pathname.startsWith("/fonts/")) {
    const name = pathname.slice("/fonts/".length);
    if (!/^[a-z0-9-]+\.woff2$/.test(name)) {
      sendJson(res, 404, { error: "Not found" });
      return;
    }
    sendFile(res, path.join(ROOT, "fonts", name), "font/woff2");
    return;
  }
  const publicFile = PUBLIC_FILES[pathname];
  if (req.method === "GET" && publicFile) {
    sendFile(res, path.join(ROOT, publicFile.file), publicFile.type);
    return;
  }

  /* Admin pages: login page without a valid session, dashboard with one. */
  if (req.method === "GET" && (pathname === "/admin" || pathname === "/admin/")) {
    const noIndex = { "X-Robots-Tag": "noindex, nofollow", "Cache-Control": "no-store" };
    if (verifySession(req)) {
      sendFile(res, path.join(ROOT, "admin.html"), "text/html; charset=utf-8", noIndex);
    } else {
      sendFile(res, path.join(ROOT, "admin-login.html"), "text/html; charset=utf-8", noIndex);
    }
    return;
  }

  if (pathname === "/api/lookup") {
    if (req.method !== "POST") {
      sendJson(res, 405, { error: "Method not allowed" });
      return;
    }
    await handlePublicLookup(req, res);
    return;
  }

  if (pathname === "/api/admin/login") {
    if (req.method !== "POST") {
      sendJson(res, 405, { error: "Method not allowed" });
      return;
    }
    const ip = clientIp(req);
    if (isLoginBlocked(ip)) {
      sendJson(res, 429, { error: "Too many attempts. Try again later." });
      return;
    }
    let body;
    try {
      body = await readJsonBody(req, 1024);
    } catch (error) {
      sendJson(res, error.status || 400, { error: error.message });
      return;
    }
    if (!passwordMatches(body.password)) {
      recordLoginFailure(ip);
      sendJson(res, 401, { error: "Wrong password." });
      return;
    }
    const token = signSession(Date.now() + SESSION_TTL_MS);
    sendJson(res, 200, { ok: true }, { "Set-Cookie": cookieHeader(req, SESSION_COOKIE, token, SESSION_TTL_MS / 1000) });
    return;
  }

  if (pathname === "/api/admin/logout") {
    if (req.method !== "POST") {
      sendJson(res, 405, { error: "Method not allowed" });
      return;
    }
    sendJson(res, 200, { ok: true }, { "Set-Cookie": cookieHeader(req, SESSION_COOKIE, "", 0) });
    return;
  }

  if (pathname.startsWith("/api/admin/")) {
    if (!verifySession(req)) {
      sendJson(res, 401, { error: "Unauthorized" });
      return;
    }
    if (pathname === "/api/admin/lookups" && req.method === "GET") {
      await handleAdminList(req, res, url);
      return;
    }
    if (pathname === "/api/admin/stats" && req.method === "GET") {
      await handleAdminStats(req, res);
      return;
    }
    if (pathname === "/api/admin/session" && req.method === "GET") {
      sendJson(res, 200, { ok: true });
      return;
    }
    sendJson(res, 404, { error: "Not found" });
    return;
  }

  sendJson(res, 404, { error: "Not found" });
}

const server = http.createServer(function (req, res) {
  route(req, res).catch(function (error) {
    console.error("Request error:", error.message);
    if (!res.headersSent) {
      sendJson(res, 500, { error: "Server error" });
    } else {
      res.end();
    }
  });
});

async function start() {
  await ensureSchema();
  server.listen(PORT, HOST, function () {
    console.log("Birthday Index running at http://" + HOST + ":" + PORT);
    console.log("Admin panel: http://" + HOST + ":" + PORT + "/admin");
  });
}

start().catch(function (error) {
  console.error("Failed to start:", error.message);
  process.exit(1);
});
