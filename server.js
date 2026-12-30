"use strict";

const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");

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

if (!process.env.ADMIN_PASSWORD) {
  console.error("Set ADMIN_PASSWORD in .env before starting the server.");
  process.exit(1);
}
if (!process.env.DATABASE_URL) {
  console.error("Set DATABASE_URL in .env before starting the server.");
  process.exit(1);
}

const { handleApi, handleAdminPage } = require("./lib/app");
const { ensureSchema } = require("./lib/db");

const PORT = Number(process.env.PORT) || 5517;
const HOST = process.env.HOST || "127.0.0.1";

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

function securityHeaders(res) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "same-origin");
}

function sendJson(res, status, data) {
  securityHeaders(res);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(data));
}

function sendFile(res, filePath, type) {
  fs.readFile(filePath, function (error, buffer) {
    if (error) {
      sendJson(res, 404, { error: "Not found" });
      return;
    }
    securityHeaders(res);
    res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-cache" });
    res.end(buffer);
  });
}

async function route(req, res) {
  const pathname = new URL(req.url, "http://localhost").pathname;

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

  if (req.method === "GET" && (pathname === "/admin" || pathname === "/admin/")) {
    handleAdminPage(req, res);
    return;
  }

  if (pathname.startsWith("/api/")) {
    await handleApi(req, res);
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
