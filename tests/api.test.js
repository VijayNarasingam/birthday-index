"use strict";

/*
 * Integration tests for the lookup logging API and admin panel.
 * Starts the real server on a test port and uses the real Neon database.
 * Test rows are removed at the end (rows inserted after the test started).
 * Run: npm test
 */

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { Pool } = require("pg");

const ROOT = path.resolve(__dirname, "..");

function loadEnv() {
  const env = {};
  const text = fs.readFileSync(path.join(ROOT, ".env"), "utf8");
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    env[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
  }
  return env;
}

const env = loadEnv();
const PORT = 5617;
const BASE = "http://127.0.0.1:" + PORT;
let serverProcess;
let pool;
let startMaxId = 0;
let startMaxFbId = 0;
let adminCookie = "";
const TEST_SESSION = "11111111-2222-4333-8444-555555555555";
const testCookie = "bi_sid=" + TEST_SESSION;
let baseline = { total: 0, found: 0, not_found: 0 };

function sleep(ms) {
  return new Promise(function (resolve) { setTimeout(resolve, ms); });
}

async function waitForServer() {
  for (let i = 0; i < 60; i += 1) {
    try {
      const res = await fetch(BASE + "/");
      if (res.status === 200) return;
    } catch (error) {
      /* not ready yet */
    }
    await sleep(250);
  }
  throw new Error("Server did not start in time.");
}

test.before(async function () {
  pool = new Pool({ connectionString: env.DATABASE_URL });
  await pool.query("CREATE TABLE IF NOT EXISTS lookups (id BIGSERIAL PRIMARY KEY, day SMALLINT NOT NULL, month SMALLINT NOT NULL, found BOOLEAN NOT NULL, looked_up_at TIMESTAMPTZ NOT NULL DEFAULT now(), source TEXT NOT NULL DEFAULT 'web', session_id TEXT)");
  const maxRow = await pool.query("SELECT COALESCE(MAX(id), 0)::bigint AS max FROM lookups");
  startMaxId = Number(maxRow.rows[0].max);
  await pool.query("CREATE TABLE IF NOT EXISTS feedback (id BIGSERIAL PRIMARY KEY, answer TEXT NOT NULL CHECK (answer IN ('like', 'dislike')), meter SMALLINT NOT NULL CHECK (meter BETWEEN 0 AND 100), reason TEXT NOT NULL DEFAULT '', created_at TIMESTAMPTZ NOT NULL DEFAULT now(), session_id TEXT)");
  const maxFb = await pool.query("SELECT COALESCE(MAX(id), 0)::bigint AS max FROM feedback");
  startMaxFbId = Number(maxFb.rows[0].max);

  serverProcess = spawn(process.execPath, ["server.js"], {
    cwd: ROOT,
    env: Object.assign({}, process.env, env, { PORT: String(PORT), HOST: "127.0.0.1" }),
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stderr = "";
  serverProcess.stderr.on("data", function (chunk) { stderr += chunk.toString(); });
  try {
    await waitForServer();
  } catch (error) {
    throw new Error(error.message + " stderr: " + stderr);
  }
});

test.after(async function () {
  if (pool) {
    await pool.query("DELETE FROM lookups WHERE id > $1", [startMaxId]);
    await pool.query("DELETE FROM feedback WHERE id > $1", [startMaxFbId]);
    await pool.end();
  }
  if (serverProcess) {
    serverProcess.kill();
    await sleep(200);
  }
});

test("public pages load and server files are not exposed", async function () {
  assert.equal((await fetch(BASE + "/")).status, 200);
  assert.equal((await fetch(BASE + "/data.js")).status, 200);
  assert.equal((await fetch(BASE + "/admin.js")).status, 200);
  assert.equal((await fetch(BASE + "/admin-login.js")).status, 200);
  assert.equal((await fetch(BASE + "/.env")).status, 404);
  assert.equal((await fetch(BASE + "/server.js")).status, 404);
  assert.equal((await fetch(BASE + "/package.json")).status, 404);
  assert.equal((await fetch(BASE + "/db.js")).status, 404);
});

test("admin API rejects requests without a session", async function () {
  const list = await fetch(BASE + "/api/admin/lookups");
  assert.equal(list.status, 401);
  const stats = await fetch(BASE + "/api/admin/stats");
  assert.equal(stats.status, 401);
  const session = await fetch(BASE + "/api/admin/session");
  assert.equal(session.status, 401);
  const feedback = await fetch(BASE + "/api/admin/feedback");
  assert.equal(feedback.status, 401);
});

test("admin page shows login form (not the dashboard) without a session", async function () {
  const res = await fetch(BASE + "/admin");
  assert.equal(res.status, 200);
  assert.match(res.headers.get("x-robots-tag") || "", /noindex/);
  const html = await res.text();
  assert.match(html, /Admin login/);
  assert.doesNotMatch(html, /lookupTable/);
  assert.doesNotMatch(html, /statTotal/);
});

test("admin login with a wrong password fails", async function () {
  const res = await fetch(BASE + "/api/admin/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password: "definitely-wrong-password" }),
  });
  assert.equal(res.status, 401);
});

test("public lookup endpoint saves valid lookups and rejects invalid input", async function () {
  const before = await pool.query("SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE found)::int AS found, COUNT(*) FILTER (WHERE NOT found)::int AS not_found FROM lookups");
  baseline = before.rows[0];

  const found = await fetch(BASE + "/api/lookup", {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: testCookie },
    body: JSON.stringify({ day: 12, month: 12 }),
  });
  assert.equal(found.status, 204);

  const removedOld = await fetch(BASE + "/api/lookup", {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: testCookie },
    body: JSON.stringify({ day: 17, month: 10 }),
  });
  assert.equal(removedOld.status, 204);

  const notFound = await fetch(BASE + "/api/lookup", {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: testCookie },
    body: JSON.stringify({ day: 14, month: 2 }),
  });
  assert.equal(notFound.status, 204);

  const invalid = await fetch(BASE + "/api/lookup", {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: testCookie },
    body: JSON.stringify({ day: 31, month: 4 }),
  });
  assert.equal(invalid.status, 400);

  const badMonth = await fetch(BASE + "/api/lookup", {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: testCookie },
    body: JSON.stringify({ day: 5, month: 13 }),
  });
  assert.equal(badMonth.status, 400);

  const badJson = await fetch(BASE + "/api/lookup", {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: testCookie },
    body: "{bad",
  });
  assert.equal(badJson.status, 400);

  /* Server decides found from its own index, not from the client body. */
  const spoof = await fetch(BASE + "/api/lookup", {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: testCookie },
    body: JSON.stringify({ day: 14, month: 2, found: true }),
  });
  assert.equal(spoof.status, 204);
});

test("admin login works and the admin API shows the saved lookups", async function () {
  const login = await fetch(BASE + "/api/admin/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password: env.ADMIN_PASSWORD }),
  });
  assert.equal(login.status, 200);
  const setCookie = login.headers.get("set-cookie") || "";
  assert.match(setCookie, /bi_admin=/);
  assert.match(setCookie, /HttpOnly/i);
  adminCookie = setCookie.split(";")[0];

  const page = await fetch(BASE + "/admin", { headers: { Cookie: adminCookie } });
  const html = await page.text();
  assert.match(html, /lookupTable/);
  assert.match(page.headers.get("x-robots-tag") || "", /noindex/);

  const listRes = await fetch(BASE + "/api/admin/lookups?day=14&month=2&sort=newest", {
    headers: { Cookie: adminCookie },
  });
  assert.equal(listRes.status, 200);
  const list = await listRes.json();
  const testRows = list.rows.filter(function (row) { return row.session_id === TEST_SESSION; });
  assert.equal(testRows.length, 2, "saved 14 Feb twice (plain + spoofed found:true)");
  assert.ok(testRows.every(function (row) { return row.day === 14 && row.month === 2; }));
  assert.ok(testRows.every(function (row) { return row.found === false; }), "spoofed found:true must still store false");
  assert.ok(testRows[0].looked_up_at);

  const foundList = await fetch(BASE + "/api/admin/lookups?day=12&month=12&found=yes", { headers: { Cookie: adminCookie } });
  const foundData = await foundList.json();
  const foundRows = foundData.rows.filter(function (row) { return row.session_id === TEST_SESSION; });
  assert.equal(foundRows.length, 1);
  assert.equal(foundRows[0].day, 12);
  assert.equal(foundRows[0].month, 12);
  assert.equal(foundRows[0].found, true);

  const oldList = await fetch(BASE + "/api/admin/lookups?day=17&month=10&found=no", { headers: { Cookie: adminCookie } });
  const oldData = await oldList.json();
  const oldRows = oldData.rows.filter(function (row) { return row.session_id === TEST_SESSION; });
  assert.equal(oldRows.length, 1, "removed 17 October date is logged as not found");
  assert.equal(oldRows[0].found, false);

  const statsRes = await fetch(BASE + "/api/admin/stats", { headers: { Cookie: adminCookie } });
  assert.equal(statsRes.status, 200);
  const stats = await statsRes.json();
  assert.equal(stats.summary.total, baseline.total + 4);
  assert.equal(stats.summary.found, baseline.found + 1);
  assert.equal(stats.summary.not_found, baseline.not_found + 3);
  const topFeb = stats.topDates.find(function (item) { return item.label === "14 February"; });
  assert.ok(topFeb && topFeb.count >= 2);
});

test("public feedback endpoint saves feedback and admin API lists it", async function () {
  const before = await pool.query("SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE answer = 'like')::int AS like_count, COUNT(*) FILTER (WHERE answer = 'dislike')::int AS dislike_count FROM feedback");
  const base = before.rows[0];

  const like = await fetch(BASE + "/api/feedback", {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: testCookie },
    body: JSON.stringify({ answer: "like", meter: 90, reason: "Kind and funny" }),
  });
  assert.equal(like.status, 201);

  const dislike = await fetch(BASE + "/api/feedback", {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: testCookie },
    body: JSON.stringify({ answer: "dislike", meter: 10, reason: "" }),
  });
  assert.equal(dislike.status, 201);

  const badAnswer = await fetch(BASE + "/api/feedback", {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: testCookie },
    body: JSON.stringify({ answer: "maybe", meter: 50, reason: "" }),
  });
  assert.equal(badAnswer.status, 400);

  const badMeter = await fetch(BASE + "/api/feedback", {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: testCookie },
    body: JSON.stringify({ answer: "like", meter: 150, reason: "" }),
  });
  assert.equal(badMeter.status, 400);

  const allRes = await fetch(BASE + "/api/admin/feedback?limit=100", { headers: { Cookie: adminCookie } });
  assert.equal(allRes.status, 200);
  const all = await allRes.json();
  assert.equal(all.summary.total, base.total + 2);
  assert.equal(all.summary.like_count, base.like_count + 1);
  assert.equal(all.summary.dislike_count, base.dislike_count + 1);
  const mine = all.rows.filter(function (row) { return row.session_id === TEST_SESSION; });
  assert.equal(mine.length, 2);
  const liked = mine.find(function (row) { return row.answer === "like"; });
  assert.equal(liked.meter, 90);
  assert.equal(liked.reason, "Kind and funny");
  assert.ok(liked.created_at);
  const disliked = mine.find(function (row) { return row.answer === "dislike"; });
  assert.equal(disliked.meter, 10);
  assert.equal(disliked.reason, "");

  const likeRes = await fetch(BASE + "/api/admin/feedback?answer=like&limit=100", { headers: { Cookie: adminCookie } });
  const likeData = await likeRes.json();
  assert.ok(likeData.rows.every(function (row) { return row.answer === "like"; }));
  assert.ok(likeData.rows.some(function (row) { return row.session_id === TEST_SESSION && row.reason === "Kind and funny"; }));
});

test("tampered admin cookie is rejected", async function () {
  const res = await fetch(BASE + "/api/admin/lookups", { headers: { Cookie: "bi_admin=9999999999999.invalidsignature" } });
  assert.equal(res.status, 401);
  const adminPage = await fetch(BASE + "/admin", { headers: { Cookie: "bi_admin=9999999999999.invalidsignature" } });
  const html = await adminPage.text();
  assert.match(html, /Admin login/);
});

test("logout clears the admin session", async function () {
  const res = await fetch(BASE + "/api/admin/logout", { method: "POST", headers: { Cookie: adminCookie } });
  assert.equal(res.status, 200);
  assert.match(res.headers.get("set-cookie") || "", /Max-Age=0/);
});
