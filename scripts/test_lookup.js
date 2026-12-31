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
  [3, 10, "_.chxndrika.03"],
  [12, 12, "kira_08_12"],
];

// Old dates that were removed from the sheet. They must not resolve.
const REMOVED = [
  [17, 10],
  [21, 5],
  [5, 3],
  [3, 5],
  [15, 5],
  [29, 2],
  [27, 3],
  [13, 7],
  [6, 5],
  [5, 6],
  [23, 7],
  [19, 3],
  [1, 9],
  [9, 1],
  [7, 8],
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

test("data.js contains exactly the 2 rows from the Excel sheet", () => {
  assert.equal(entries.length, 2);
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

test("3 October returns _.chxndrika.03", () => {
  const result = lookup(entries, "3", "10");
  assert.equal(result.status, "found");
  assert.equal(result.entry.id, "_.chxndrika.03");
});

test("12 December returns kira_08_12", () => {
  const result = lookup(entries, "12", "12");
  assert.equal(result.status, "found");
  assert.equal(result.entry.id, "kira_08_12");
});

test("removed old dates return not-found", () => {
  for (const [day, month] of REMOVED) {
    const result = lookup(entries, String(day), String(month));
    assert.equal(result.status, "error", `expected no match for ${day}/${month}`);
    assert.equal(result.code, "not-found", `${day}/${month} should be not-found`);
  }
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
  const result = lookup(entries, " 12 ", " 12 ");
  assert.equal(result.status, "found");
  assert.equal(result.entry.id, "kira_08_12");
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
console.log(`All ${passed} lookup tests passed (2 birthdays checked).`);
