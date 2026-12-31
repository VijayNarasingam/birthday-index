/*
 * Pure lookup logic for The Birthday Index.
 * Runs in the browser (window.BirthdayLookup) and in Node (module.exports).
 * A date is matched on day + month only; the year is never needed.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.BirthdayLookup = factory();
  }
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const MONTHS = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
  ];

  // February gets 29 days because no year is involved: 29 February is a valid birthday.
  const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

  function parseDay(raw) {
    const text = String(raw == null ? "" : raw).trim();
    if (!/^\d{1,2}$/.test(text)) return null;
    const day = Number(text);
    return day >= 1 && day <= 31 ? day : null;
  }

  function parseMonth(raw) {
    const text = String(raw == null ? "" : raw).trim();
    if (!/^\d{1,2}$/.test(text)) return null;
    const month = Number(text);
    return month >= 1 && month <= 12 ? month : null;
  }

  function describeDate(day, month) {
    return day + " " + MONTHS[month - 1];
  }

  /**
   * Look up a birthday. Always returns an object, never throws.
   *   { status: "found", entry, day, month, label }
   *   { status: "error", code, message }
   */
  function lookup(entries, rawDay, rawMonth) {
    const day = parseDay(rawDay);
    if (day === null) {
      return { status: "error", code: "invalid-day", message: "Enter a date between 1 and 31." };
    }
    const month = parseMonth(rawMonth);
    if (month === null) {
      return { status: "error", code: "invalid-month", message: "Pick a month from the list." };
    }
    if (day > DAYS_IN_MONTH[month - 1]) {
      return {
        status: "error",
        code: "invalid-date",
        message: describeDate(day, month) + " isn't a real date. Check the date and month.",
      };
    }
    const list = Array.isArray(entries) ? entries : [];
    const match = list.find(function (item) {
      return item && item.day === day && item.month === month;
    });
    if (!match) {
      return {
        status: "error",
        code: "not-found",
        message: "Unoda date of birth unnak theriyalayea?",
      };
    }
    return { status: "found", entry: match, day: day, month: month, label: describeDate(day, month) };
  }

  return {
    MONTHS: MONTHS,
    DAYS_IN_MONTH: DAYS_IN_MONTH,
    parseDay: parseDay,
    parseMonth: parseMonth,
    describeDate: describeDate,
    lookup: lookup,
  };
});
