"use strict";

(function () {
  var MONTHS = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
  ];

  var state = { day: "", month: "", found: "", sort: "newest", offset: 0, limit: 25, total: 0 };

  function byId(id) {
    return document.getElementById(id);
  }

  function formatDate(day, month) {
    return day + " " + (MONTHS[month - 1] || "?");
  }

  function formatTime(value) {
    var date = new Date(value);
    if (isNaN(date.getTime())) return String(value || "");
    return date.toLocaleString(undefined, {
      year: "numeric",
      month: "short",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  }

  function shortId(value) {
    if (!value) return "–";
    return String(value).slice(0, 8);
  }

  function handleUnauthorized(response) {
    if (response.status === 401) {
      window.location.href = "/admin";
      throw new Error("Unauthorized");
    }
    return response;
  }

  function requestJson(url) {
    return fetch(url, { credentials: "same-origin" })
      .then(handleUnauthorized)
      .then(function (response) {
        if (!response.ok) throw new Error("Could not load data.");
        return response.json();
      });
  }

  /* ------------------------------------------------------------ stats/chart */

  function renderStats(stats) {
    var s = stats.summary || {};
    byId("statTotal").textContent = s.total || 0;
    byId("statFound").textContent = s.found || 0;
    byId("statNotFound").textContent = s.not_found || 0;
    byId("statToday").textContent = s.today || 0;

    var chart = byId("topDatesChart");
    chart.textContent = "";
    var top = stats.topDates || [];
    if (top.length === 0) {
      var empty = document.createElement("p");
      empty.className = "empty";
      empty.textContent = "No data yet.";
      chart.appendChild(empty);
      return;
    }
    var max = top.reduce(function (m, item) { return Math.max(m, item.count); }, 0) || 1;
    top.forEach(function (item) {
      var row = document.createElement("div");
      row.className = "bar-row";

      var label = document.createElement("span");
      label.className = "bar-label";
      label.textContent = item.label;

      var track = document.createElement("span");
      track.className = "bar-track";
      var fill = document.createElement("span");
      fill.className = "bar-fill";
      fill.style.width = Math.max(3, Math.round((item.count / max) * 100)) + "%";
      track.appendChild(fill);

      var value = document.createElement("span");
      value.className = "bar-value";
      value.textContent = item.count;

      row.appendChild(label);
      row.appendChild(track);
      row.appendChild(value);
      chart.appendChild(row);
    });
  }

  function loadStats() {
    return requestJson("/api/admin/stats").then(renderStats);
  }

  /* ----------------------------------------------------------------- table */

  function renderRows(rows) {
    var body = byId("lookupBody");
    body.textContent = "";
    byId("emptyList").hidden = rows.length !== 0;
    byId("lookupTable").hidden = rows.length === 0;

    rows.forEach(function (item) {
      var tr = document.createElement("tr");

      var cells = [
        { label: "#", text: String(item.id), mono: true },
        { label: "Date", text: formatDate(item.day, item.month) },
        { label: "Result", badge: item.found },
        { label: "Time", text: formatTime(item.looked_up_at), mono: true },
        { label: "Source", text: item.source || "web", id: true },
        { label: "Session", text: shortId(item.session_id), mono: true, id: true, title: item.session_id || "" },
      ];

      cells.forEach(function (cell) {
        var td = document.createElement("td");
        td.setAttribute("data-label", cell.label);
        if (cell.mono) td.classList.add("mono");
        if (cell.id) td.classList.add("id-cell");
        if (cell.title) td.title = cell.title;

        if (cell.badge !== undefined) {
          var badge = document.createElement("span");
          badge.className = "badge " + (cell.badge ? "badge-yes" : "badge-no");
          badge.textContent = cell.badge ? "Found" : "Not found";
          td.appendChild(badge);
        } else {
          td.textContent = cell.text;
        }
        tr.appendChild(td);
      });

      body.appendChild(tr);
    });
  }

  function loadLookups() {
    var params = new URLSearchParams();
    if (state.day) params.set("day", state.day);
    if (state.month) params.set("month", state.month);
    if (state.found) params.set("found", state.found);
    params.set("sort", state.sort);
    params.set("limit", String(state.limit));
    params.set("offset", String(state.offset));

    return requestJson("/api/admin/lookups?" + params.toString()).then(function (data) {
      state.total = data.total || 0;
      renderRows(data.rows || []);
      byId("listCount").textContent = state.total + " total";
      var from = state.total === 0 ? 0 : state.offset + 1;
      var to = Math.min(state.offset + state.limit, state.total);
      byId("pageInfo").textContent = state.total === 0 ? "0 of 0" : from + "–" + to + " of " + state.total;
      byId("prevBtn").disabled = state.offset <= 0;
      byId("nextBtn").disabled = state.offset + state.limit >= state.total;
    });
  }

  function showListError(message) {
    var el = byId("listError");
    el.textContent = message || "";
    el.hidden = !message;
  }

  function refreshList() {
    showListError("");
    return loadLookups().catch(function (error) {
      if (error.message !== "Unauthorized") showListError(error.message);
    });
  }

  /* ----------------------------------------------------------------- events */

  byId("filterForm").addEventListener("submit", function (event) {
    event.preventDefault();
    var dayRaw = byId("filterDay").value.replace(/\D+/g, "").slice(0, 2);
    byId("filterDay").value = dayRaw;
    state.day = dayRaw;
    state.month = byId("filterMonth").value;
    state.found = byId("filterFound").value;
    state.sort = byId("filterSort").value;
    state.offset = 0;
    refreshList();
  });

  byId("resetBtn").addEventListener("click", function () {
    byId("filterForm").reset();
    state.day = "";
    state.month = "";
    state.found = "";
    state.sort = "newest";
    state.offset = 0;
    refreshList();
  });

  byId("filterDay").addEventListener("input", function () {
    var digits = this.value.replace(/\D+/g, "").slice(0, 2);
    if (digits !== this.value) this.value = digits;
  });

  byId("prevBtn").addEventListener("click", function () {
    state.offset = Math.max(0, state.offset - state.limit);
    refreshList();
  });

  byId("nextBtn").addEventListener("click", function () {
    state.offset += state.limit;
    refreshList();
  });

  byId("logoutBtn").addEventListener("click", function () {
    fetch("/api/admin/logout", { method: "POST", credentials: "same-origin" })
      .finally(function () {
        window.location.href = "/admin";
      });
  });

  /* ------------------------------------------------------------------- init */

  loadStats().catch(function (error) {
    if (error.message !== "Unauthorized") showListError(error.message);
  });
  refreshList();
})();
