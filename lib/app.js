"use strict";

/*
 * Shared API + admin page logic.
 * Used by server.js (local Node server) and by the Vercel functions in api/.
 */

const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const crypto = require("node:crypto");

const ROOT = path.resolve(__dirname, "..");
const logic = require(path.join(ROOT, "lookup.js"));
const { getPool, ensureSchema } = require("./db");

/* Load the birthday index from data.js the same way the browser does. */
function loadEntries() {
  const sandbox = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, "data.js"), "utf8"), sandbox);
  return Array.isArray(sandbox.window.BIRTHDAY_INDEX) ? sandbox.window.BIRTHDAY_INDEX : [];
}
const entries = loadEntries();

const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const SESSION_COOKIE = "bi_admin";

function adminPassword() {
  return process.env.ADMIN_PASSWORD || "";
}

function sessionKey() {
  return crypto.createHash("sha256").update("bi-admin-session:" + adminPassword()).digest();
}

/* ------------------------------------------------------------------ helpers */

function securityHeaders(res) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "same-origin");
}

function sendJson(res, status, data, extraHeaders) {
  securityHeaders(res);
  res.writeHead(
    status,
    Object.assign({ "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }, extraHeaders || {})
  );
  res.end(JSON.stringify(data));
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
    if (key) {
      try {
        out[key] = decodeURIComponent(value);
      } catch (error) {
        out[key] = value;
      }
    }
  }
  return out;
}

function isSecureRequest(req) {
  return (
    req.headers["x-forwarded-proto"] === "https" ||
    Boolean(req.socket && req.socket.encrypted) ||
    Boolean(process.env.VERCEL)
  );
}

function appendSetCookie(res, cookie) {
  const existing = res.getHeader("Set-Cookie");
  if (!existing) {
    res.setHeader("Set-Cookie", cookie);
    return;
  }
  const list = Array.isArray(existing) ? existing : [String(existing)];
  list.push(cookie);
  res.setHeader("Set-Cookie", list);
}

function cookieHeader(req, name, value, maxAgeSeconds, sameSite) {
  const parts = [
    name + "=" + encodeURIComponent(value),
    "Path=/",
    "HttpOnly",
    "SameSite=" + (sameSite || "Strict"),
    "Max-Age=" + maxAgeSeconds,
  ];
  if (isSecureRequest(req)) parts.push("Secure");
  return parts.join("; ");
}

function signSession(exp) {
  const payload = String(exp);
  const sig = crypto.createHmac("sha256", sessionKey()).update(payload).digest("base64url");
  return payload + "." + sig;
}

function verifySession(req) {
  if (!adminPassword()) return false;
  const token = parseCookies(req)[SESSION_COOKIE];
  if (!token) return false;
  const dot = token.indexOf(".");
  if (dot === -1) return false;
  const payload = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = crypto.createHmac("sha256", sessionKey()).update(payload).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
  const exp = Number(payload);
  return Number.isFinite(exp) && exp > Date.now();
}

function passwordMatches(candidate) {
  if (typeof candidate !== "string" || candidate.length === 0 || candidate.length > 512) return false;
  if (!adminPassword()) return false;
  const a = crypto.createHash("sha256").update(candidate).digest();
  const b = crypto.createHash("sha256").update(adminPassword()).digest();
  return crypto.timingSafeEqual(a, b);
}

/* Session id cookie for anonymous lookups (one per browser). */
function ensureSessionId(req, res) {
  const existing = parseCookies(req).bi_sid;
  if (existing && /^[a-f0-9-]{36}$/i.test(existing)) return existing;
  const id = crypto.randomUUID();
  appendSetCookie(res, cookieHeader(req, "bi_sid", id, 60 * 60 * 24 * 365, "Lax"));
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
  return (req.socket && req.socket.remoteAddress) || "unknown";
}

/* ------------------------------------------------------------------ handlers */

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
    sendJson(res, 400, { error: "Invalid date or month." });
    return;
  }

  const result = logic.lookup(entries, String(day), String(month));
  if (result.status === "error" && result.code !== "not-found") {
    sendJson(res, 400, { error: "Invalid date or month." });
    return;
  }
  const found = result.status === "found";

  await ensureSchema();
  const sessionId = ensureSessionId(req, res);
  await getPool().query(
    "INSERT INTO lookups (day, month, found, source, session_id) VALUES ($1, $2, $3, $4, $5)",
    [day, month, found, "web", sessionId]
  );
  securityHeaders(res);
  res.writeHead(204, { "Cache-Control": "no-store" });
  res.end();
}

async function handlePublicFeedback(req, res) {
  let body;
  try {
    body = await readJsonBody(req, 4096);
  } catch (error) {
    sendJson(res, error.status || 400, { error: error.message });
    return;
  }

  const answer = body.answer === "like" || body.answer === "dislike" ? body.answer : null;
  const meter = Number(body.meter);
  if (answer === null || !Number.isInteger(meter) || meter < 0 || meter > 100) {
    sendJson(res, 400, { error: "Invalid feedback." });
    return;
  }
  const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 500) : "";

  await ensureSchema();
  const sessionId = ensureSessionId(req, res);
  await getPool().query(
    "INSERT INTO feedback (answer, meter, reason, session_id) VALUES ($1, $2, $3, $4)",
    [answer, meter, reason, sessionId]
  );
  sendJson(res, 201, { ok: true });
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
      sendJson(res, 400, { error: "Bad date filter." });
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

  await ensureSchema();
  const p = getPool();
  const totalResult = await p.query("SELECT COUNT(*)::int AS total FROM lookups" + whereSql, values);
  const rowsResult = await p.query(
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
  await ensureSchema();
  const p = getPool();
  const totals = await p.query(
    "SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE found)::int AS found, COUNT(*) FILTER (WHERE NOT found)::int AS not_found, COUNT(*) FILTER (WHERE looked_up_at >= date_trunc('day', now()))::int AS today FROM lookups"
  );
  const topDates = await p.query(
    "SELECT day, month, COUNT(*)::int AS count FROM lookups GROUP BY day, month ORDER BY count DESC, month ASC, day ASC LIMIT 8"
  );
  const byDay = await p.query(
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

async function handleAdminFeedback(req, res, url) {
  const params = url.searchParams;
  const answerRaw = params.get("answer");
  const limitRaw = Number(params.get("limit") || 25);
  const offsetRaw = Number(params.get("offset") || 0);

  const where = [];
  const values = [];
  function add(value) {
    values.push(value);
    return "$" + values.length;
  }

  if (answerRaw === "like" || answerRaw === "dislike") {
    where.push("answer = " + add(answerRaw));
  }
  const whereSql = where.length ? " WHERE " + where.join(" AND ") : "";
  const limit = Math.min(Math.max(Number.isFinite(limitRaw) ? Math.trunc(limitRaw) : 25, 1), 100);
  const offset = Math.max(Number.isFinite(offsetRaw) ? Math.trunc(offsetRaw) : 0, 0);

  await ensureSchema();
  const p = getPool();
  const summary = await p.query(
    "SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE answer = 'like')::int AS like_count, COUNT(*) FILTER (WHERE answer = 'dislike')::int AS dislike_count, COALESCE(ROUND(AVG(meter)::numeric, 1), 0)::float AS avg_meter FROM feedback"
  );
  const totalResult = await p.query("SELECT COUNT(*)::int AS total FROM feedback" + whereSql, values);
  const rowsResult = await p.query(
    "SELECT id, answer, meter, reason, created_at, session_id FROM feedback" +
      whereSql +
      " ORDER BY created_at DESC, id DESC LIMIT " +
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
    summary: summary.rows[0],
  });
}

/* All /api/* routes. Works with a normal Node request and a Vercel function request. */
async function handleApi(req, res) {
  const url = new URL(req.url, "http://localhost");
  const pathname = url.pathname;

  if (pathname === "/api/lookup") {
    if (req.method !== "POST") {
      sendJson(res, 405, { error: "Method not allowed" });
      return;
    }
    await handlePublicLookup(req, res);
    return;
  }

  if (pathname === "/api/feedback") {
    if (req.method !== "POST") {
      sendJson(res, 405, { error: "Method not allowed" });
      return;
    }
    await handlePublicFeedback(req, res);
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
    if (pathname === "/api/admin/feedback" && req.method === "GET") {
      await handleAdminFeedback(req, res, url);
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

/* Serves the login page without a valid admin session, else the dashboard. */
function handleAdminPage(req, res) {
  const noIndex = { "X-Robots-Tag": "noindex, nofollow", "Cache-Control": "no-store" };
  const file = verifySession(req) ? "admin.html" : "admin-login.html";
  fs.readFile(path.join(ROOT, file), "utf8", function (error, html) {
    securityHeaders(res);
    if (error) {
      sendJson(res, 500, { error: "Page not found" });
      return;
    }
    res.writeHead(200, Object.assign({ "Content-Type": "text/html; charset=utf-8" }, noIndex));
    res.end(html);
  });
}

module.exports = { handleApi, handleAdminPage };
