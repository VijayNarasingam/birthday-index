/*
 * Checks data.js + lookup.js against the rows in date_month_id.xlsx.
 * Run: node scripts/test_lookup.js
 */
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const sandbox = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(root, "data.js"), "utf8"), sandbox);
const entries = sandbox.window.BIRTHDAY_INDEX;
const { lookup, parseDay, parseMonth, MONTHS } = require(path.join(root, "lookup.js"));

// Every row from date_month_id.xlsx: [day, month, instagram id]
const EXPECTED = [
  [17, 10, "_iniii._"],
  [21, 5, "whos.lizz_2105"],
  [5, 3, "swetha._.0503"],
  [3, 5, "swetha._.0503"],
  [15, 5, "yuva_1505"],
  [29, 2, "jus.annn._"],
  [27, 3, "rowdy_baby__0327"],
  [13, 7, "anu_rathika_05"],
  [6, 5, "mamu_seervi_"],
  [5, 6, "mamu_seervi_"],
  [23, 7, "nas_xth_23"],
  [19, 3, "raksthithaaa_27"],
  [1, 9, "annm_riya_"],
  [9, 1, "annm_riya_"],
  [7, 8, "abiithaa_"],
  [3, 10, "_.chxndrika.03"],
];

let passed = 0;
const failures = [];
function test(name, fn) {
  try {
    fn();
    passed += 1;
  } catch (error) {
    failures.push({ name, error });
  }
}

test("data.js contains exactly the 16 rows from the Excel sheet", () => {
  assert.equal(entries.length, 16);
});

test("every Excel row resolves to its Instagram ID", () => {
  for (const [day, month, id] of EXPECTED) {
    const paddedDay = String(day).padStart(2, "0");
    const result = lookup(entries, paddedDay, String(month));
    assert.equal(result.status, "found", `expected a match for ${day}/${month}`);
    assert.equal(result.entry.id, id, `wrong ID for ${day}/${month}`);
    assert.equal(result.label, `${day} ${MONTHS[month - 1]}`);
  }
});

test("single-digit days work without a leading zero", () => {
  const result = lookup(entries, "7", "8");
  assert.equal(result.status, "found");
  assert.equal(result.entry.id, "abiithaa_");
});

test("29 February is valid (no year involved)", () => {
  const result = lookup(entries, "29", "2");
  assert.equal(result.status, "found");
  assert.equal(result.entry.id, "jus.annn._");
});

test("the sheet order does not matter and every entry is reachable", () => {
  for (const entry of entries) {
    const result = lookup(entries, String(entry.day), String(entry.month));
    assert.equal(result.status, "found");
    assert.equal(result.entry.id, entry.id);
  }
});

test("no duplicate day+month pairs, and IDs are well-formed", () => {
  const seen = new Set();
  for (const entry of entries) {
    assert.ok(Number.isInteger(entry.day) && entry.day >= 1 && entry.day <= 31);
    assert.ok(Number.isInteger(entry.month) && entry.month >= 1 && entry.month <= 12);
    const key = `${entry.day}-${entry.month}`;
    assert.ok(!seen.has(key), `duplicate date ${key}`);
    seen.add(key);
    assert.match(entry.id, /^[A-Za-z0-9._]{1,30}$/);
    assert.ok(!entry.id.startsWith("@"), "IDs should be stored without @");
  }
});

test("a real date that is not on file returns not-found with a clear message", () => {
  const result = lookup(entries, "14", "2");
  assert.equal(result.status, "error");
  assert.equal(result.code, "not-found");
  assert.equal(result.message, "Unoda date of birth unnak theriyalayea?");

  const other = lookup(entries, "31", "10");
  assert.equal(other.code, "not-found");
});

test("impossible dates are rejected before lookup", () => {
  for (const [day, month] of [["30", "2"], ["31", "4"], ["31", "6"], ["31", "9"], ["31", "11"]]) {
    const result = lookup(entries, day, month);
    assert.equal(result.status, "error");
    assert.equal(result.code, "invalid-date", `${day}/${month} should be invalid`);
    assert.match(result.message, /isn't a real date/);
  }
});

test("bad day input is rejected", () => {
  for (const day of ["", " ", "0", "32", "99", "abc", "1.5", "-3", "017", "17a"]) {
    const result = lookup(entries, day, "10");
    assert.equal(result.status, "error", `day ${JSON.stringify(day)} should fail`);
    assert.equal(result.code, "invalid-day");
  }
});

test("bad month input is rejected", () => {
  for (const month of ["", " ", "0", "13", "abc", "1.5"]) {
    const result = lookup(entries, "17", month);
    assert.equal(result.status, "error", `month ${JSON.stringify(month)} should fail`);
    assert.equal(result.code, "invalid-month");
  }
});

test("day validation comes before month validation", () => {
  assert.equal(lookup(entries, "", "").code, "invalid-day");
  assert.equal(lookup(entries, "5", "").code, "invalid-month");
});

test("whitespace around inputs is tolerated", () => {
  const result = lookup(entries, " 17 ", " 10 ");
  assert.equal(result.status, "found");
  assert.equal(result.entry.id, "_iniii._");
});

test("parsers expose the raw ranges", () => {
  assert.equal(parseDay("1"), 1);
  assert.equal(parseDay("31"), 31);
  assert.equal(parseDay("32"), null);
  assert.equal(parseMonth("12"), 12);
  assert.equal(parseMonth("13"), null);
});

test("lookup survives a missing entry list instead of throwing", () => {
  const result = lookup(undefined, "17", "10");
  assert.equal(result.status, "error");
  assert.equal(result.code, "not-found");
});

if (failures.length > 0) {
  for (const { name, error } of failures) {
    console.error(`FAIL  ${name}\n      ${error.message.split("\n").join("\n      ")}`);
  }
  console.error(`\n${passed} passed, ${failures.length} failed`);
  process.exit(1);
}
console.log(`All ${passed} lookup tests passed (16 birthdays checked).`);
