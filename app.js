/*
 * The Birthday Index — page behaviour.
 * Data comes from data.js (window.BIRTHDAY_INDEX); rules come from lookup.js (window.BirthdayLookup).
 */
(function () {
  "use strict";

  var logic = window.BirthdayLookup;
  if (!logic) return;

  var entries = Array.isArray(window.BIRTHDAY_INDEX) ? window.BIRTHDAY_INDEX : [];
  var lookup = logic.lookup;

  function byId(id) {
    return document.getElementById(id);
  }

  var el = {
    card: byId("card"),
    form: byId("lookupForm"),
    formView: byId("formView"),
    day: byId("dayInput"),
    month: byId("monthInput"),
    error: byId("formError"),
    errorText: byId("formErrorText"),
    submitBtn: byId("submitBtn"),
    resultView: byId("resultView"),
    resultKicker: byId("resultKicker"),
    resultTitle: byId("resultTitle"),
    handle: byId("handleText"),
    handleReveal: byId("handleReveal"),
    mysteryBox: byId("mysteryBox"),
    giftBox: byId("giftBox"),
    modal: byId("mysteryModal"),
    dialog: byId("mysteryDialog"),
    modalClose: byId("modalClose"),
    stepAsk: byId("stepAsk"),
    stepMeter: byId("stepMeter"),
    yesBtn: byId("yesBtn"),
    noBtn: byId("noBtn"),
    meterKicker: byId("meterKicker"),
    meterQuestion: byId("meterQuestion"),
    meter: byId("meter"),
    meterFill: byId("meterFill"),
    meterRange: byId("meterRange"),
    meterValue: byId("meterValue"),
    revealBtn: byId("revealBtn"),
    meterResult: byId("meterResult"),
    reasonBox: byId("reasonBox"),
    reasonLabel: byId("reasonLabel"),
    reasonInput: byId("reasonInput"),
    reasonActions: byId("reasonActions"),
    reasonSubmit: byId("reasonSubmit"),
    reasonDone: byId("reasonDone"),
    openLink: byId("openLink"),
    copyBtn: byId("copyBtn"),
    copyLabel: byId("copyLabel"),
    stamp: byId("stamp"),
    stampTop: byId("stampTop"),
    stampMain: byId("stampMain"),
    stampBottom: byId("stampBottom"),
    live: byId("liveRegion"),
  };

  if (!el.form || !el.day || !el.month || !el.card) return;

  var dayField = el.day.closest(".field");
  var monthField = el.month.closest(".field");

  var currentHandle = "";
  var copyTimer = null;
  var swapping = false;
  var revealTimers = [];
  var mysteryTimer = null;
  var REVEAL_ID = "_.chxndrika.03";
  var modalMode = "like";
  var returnFocus = null;
  var feedbackSubmitted = false;
  var feedbackSending = false;

  var reduceMotionQuery = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
  function prefersReducedMotion() {
    return !!(reduceMotionQuery && reduceMotionQuery.matches);
  }

  /* ---------------------------------------------------------------- utils */

  function setLive(message) {
    if (!el.live) return;
    el.live.textContent = "";
    window.setTimeout(function () {
      el.live.textContent = message;
    }, 30);
  }

  function restartAnimation(node, className) {
    node.classList.remove(className);
    void node.offsetWidth; /* force reflow so the animation can run again */
    node.classList.add(className);
  }

  /* only one card animation can run at a time, so clear the other first */
  function playCardAnimation(className) {
    el.card.classList.remove("is-shaking", "is-thud");
    if (prefersReducedMotion()) return;
    void el.card.offsetWidth;
    el.card.classList.add(className);
  }

  function clearFieldErrors() {
    dayField.classList.remove("is-invalid");
    monthField.classList.remove("is-invalid");
    el.day.removeAttribute("aria-invalid");
    el.month.removeAttribute("aria-invalid");
  }

  function hideError() {
    clearFieldErrors();
    el.error.hidden = true;
    el.errorText.textContent = "";
    if (el.stamp.classList.contains("is-error")) {
      el.stamp.classList.remove("is-visible", "is-error");
      el.card.classList.remove("is-stamped");
    }
  }

  function slamStamp(success) {
    el.stamp.classList.remove("is-visible");
    el.stamp.classList.toggle("is-ok", success);
    el.stamp.classList.toggle("is-error", !success);
    if (success) {
      /* the unlock stamp is just a casual "ok vaaa" */
      el.stampTop.textContent = "";
      el.stampMain.textContent = "ok vaaa";
      el.stampBottom.textContent = "";
    } else {
      /* error stamp: the whole line is the message, split over three lines */
      el.stampTop.textContent = "Thappa sollatha";
      el.stampMain.textContent = "naa correct DOB ah";
      el.stampBottom.textContent = "kadu pudichitan";
    }
    el.card.classList.add("is-stamped");
    void el.stamp.offsetWidth;
    el.stamp.classList.add("is-visible");
  }

  function resetCopyButton() {
    if (copyTimer) {
      window.clearTimeout(copyTimer);
      copyTimer = null;
    }
    el.copyBtn.classList.remove("is-copied");
    el.copyLabel.textContent = "Copy ID";
  }

  /* --------------------------------------------------------------- errors */

  function showError(result) {
    hideError();

    var invalidDay = result.code === "invalid-day" || result.code === "invalid-date";
    var invalidMonth = result.code === "invalid-month" || result.code === "invalid-date";
    if (invalidDay) {
      dayField.classList.add("is-invalid");
      el.day.setAttribute("aria-invalid", "true");
    }
    if (invalidMonth) {
      monthField.classList.add("is-invalid");
      el.month.setAttribute("aria-invalid", "true");
    }

    el.errorText.textContent = result.message;
    el.error.hidden = false;

    slamStamp(false);
    playCardAnimation("is-shaking");

    if (result.code === "invalid-day") {
      el.day.focus();
    } else if (result.code === "invalid-month") {
      el.month.focus();
    } else {
      /* invalid-date or not-found: let the user retype the day right away */
      el.day.focus();
      el.day.select();
    }
  }

  /* --------------------------------------------------------------- result */

  function showResult(result) {
    if (swapping) return;
    var handle = result.entry.id;

    currentHandle = handle;
    el.resultKicker.textContent = "Found \u00b7 " + result.label;
    el.handle.textContent = "@" + handle;
    el.openLink.href = "https://www.instagram.com/" + encodeURIComponent(handle) + "/";
    resetCopyButton();

    var finish = function () {
      el.formView.hidden = true;
      el.formView.classList.remove("is-leaving", "is-entering");
      el.resultView.hidden = false;
      restartAnimation(el.resultView, "is-entering");
      playCardAnimation("is-thud");
      playHandleReveal(handle);
      slamStamp(true);
      el.resultTitle.focus({ preventScroll: true });
      setLive("Unlocked. @" + handle + " is filed under " + result.label + ".");
      swapping = false;
    };

    if (prefersReducedMotion()) {
      finish();
      return;
    }

    swapping = true;
    el.formView.classList.remove("is-entering");
    el.formView.classList.add("is-leaving");
    window.setTimeout(finish, 140);
  }

  /* ------------------------------------------------- handle reveal (decor) */

  /* Small design-only animation under the handle: c_a_d_i -> chandrika.
     It runs once when the result appears and only for this handle. */
  function clearHandleReveal() {
    revealTimers.forEach(function (id) {
      window.clearTimeout(id);
    });
    revealTimers = [];
    if (mysteryTimer) {
      window.clearTimeout(mysteryTimer);
      mysteryTimer = null;
    }
    resetMystery();
  }

  function resetMystery() {
    if (!el.mysteryBox) return;
    el.mysteryBox.classList.remove("is-visible");
    el.mysteryBox.hidden = true;
  }

  function showMystery() {
    if (!el.mysteryBox) return;
    el.mysteryBox.hidden = false;
    void el.mysteryBox.offsetWidth;
    el.mysteryBox.classList.add("is-visible");
  }

  function playHandleReveal(handle) {
    clearHandleReveal();
    var node = el.handleReveal;
    if (!node) return;
    if (handle !== REVEAL_ID) {
      node.hidden = true;
      node.textContent = "";
      return;
    }

    var word = "chandrika";
    var visible = { 0: true, 2: true, 4: true, 6: true }; /* c, a, d, i */
    node.textContent = "";
    node.hidden = false;

    var spans = [];
    for (var i = 0; i < word.length; i += 1) {
      var span = document.createElement("span");
      span.className = "hr-ch";
      if (visible[i]) {
        span.textContent = word.charAt(i);
        span.classList.add("is-shown");
      } else {
        span.textContent = "_";
        span.classList.add("is-gap");
        if (i >= 7) span.classList.add("is-tail");
        spans.push(span);
      }
      node.appendChild(span);
    }

    if (prefersReducedMotion()) {
      node.textContent = word;
      showMystery();
      return;
    }

    /* reveal the hidden letters one by one after a short hold */
    var hiddenPositions = [1, 3, 5, 7, 8];
    hiddenPositions.forEach(function (pos, order) {
      var timer = window.setTimeout(function () {
        var target = node.children[pos];
        if (!target) return;
        target.textContent = word.charAt(pos);
        target.classList.remove("is-gap", "is-tail");
        target.classList.add("is-shown");
      }, 1000 + order * 400);
      revealTimers.push(timer);
    });

    /* the mystery box appears only after the full word is revealed */
    mysteryTimer = window.setTimeout(function () {
      mysteryTimer = null;
      showMystery();
    }, 3050);
  }

  /* ---------------------------------------------------- mystery box modal */

  function meterText(value) {
    if (modalMode === "like") {
      if (value >= 100) return "Full marks! 100 out of 100 for Vijay.";
      if (value >= 80) return "Almost full marks! Vijay is lucky.";
      if (value >= 60) return "Big like! That is a strong score.";
      if (value >= 40) return "Nice! Vijay is on your good list.";
      if (value >= 20) return "A small like. It still counts!";
      return "Just a tiny bit? We will take it!";
    }
    if (value >= 100) return "Full 100? You two are rivals!";
    if (value > 80) return "Almost full! Careful now.";
    if (value > 60) return "That is a lot of not liking!";
    if (value > 40) return "Half and half. Interesting!";
    if (value > 20) return "A little not-like. Fair enough.";
    if (value > 0) return "Just a tiny bit. Easy to forgive.";
    return "Zero? Then you like him after all.";
  }

  function updateMeter() {
    if (!el.meterRange || !el.meterFill) return;
    var value = Number(el.meterRange.value);
    el.meterFill.style.width = value + "%";
    el.meterValue.textContent = value + " / 100";
    el.meter.dataset.level = value <= 33 ? "low" : value <= 66 ? "mid" : "high";
  }

  function resetReasonBox() {
    if (!el.reasonBox) return;
    el.reasonBox.hidden = true;
    el.reasonDone.hidden = true;
    el.reasonInput.hidden = false;
    el.reasonInput.disabled = false;
    el.reasonActions.hidden = false;
    el.reasonSubmit.disabled = false;
    el.reasonSubmit.textContent = "Send";
  }

  function showReasonBox() {
    if (!el.reasonBox) return;
    el.reasonBox.hidden = false;
    el.reasonLabel.textContent = modalMode === "like" ? "எதனால் பிடிக்கும்?" : "எதனால் பிடிக்காது?";
    if (feedbackSubmitted) {
      el.reasonInput.hidden = true;
      el.reasonActions.hidden = true;
      el.reasonDone.textContent = "Thanks! Sent.";
      el.reasonDone.hidden = false;
    }
  }

  function resetMeter() {
    el.meterRange.value = "50";
    el.meterResult.hidden = true;
    el.meterResult.textContent = "";
    resetReasonBox();
    updateMeter();
  }

  function chooseAnswer(mode) {
    modalMode = mode;
    el.stepAsk.hidden = true;
    el.stepMeter.hidden = false;
    if (mode === "like") {
      el.meterKicker.textContent = "Yes";
      el.meterQuestion.textContent = "How much do you like him?";
      el.meterRange.setAttribute("aria-label", "How much do you like him");
    } else {
      el.meterKicker.textContent = "No";
      el.meterQuestion.textContent = "How much do you not like him?";
      el.meterRange.setAttribute("aria-label", "How much do you not like him");
    }
    resetMeter();
    el.meterRange.focus();
  }

  function openModal() {
    if (!el.modal) return;
    returnFocus = document.activeElement;
    modalMode = "like";
    feedbackSubmitted = false;
    feedbackSending = false;
    el.stepAsk.hidden = false;
    el.stepMeter.hidden = true;
    el.meterResult.hidden = true;
    el.meterResult.textContent = "";
    el.reasonInput.value = "";
    resetReasonBox();
    el.modal.hidden = false;
    document.body.classList.add("modal-open");
    el.yesBtn.focus();
  }

  function closeModal() {
    if (!el.modal || el.modal.hidden) return;
    el.modal.hidden = true;
    document.body.classList.remove("modal-open");
    if (returnFocus && typeof returnFocus.focus === "function") returnFocus.focus();
    returnFocus = null;
  }

  function trapModalFocus(event) {
    if (event.key !== "Tab" || !el.dialog) return;
    var nodes = el.dialog.querySelectorAll("button, input, [href], select, textarea, [tabindex]:not([tabindex='-1'])");
    var list = [];
    for (var i = 0; i < nodes.length; i += 1) {
      var node = nodes[i];
      var hiddenParent = node.closest("[hidden]");
      if (!hiddenParent && node.offsetParent !== null) list.push(node);
    }
    if (!list.length) return;
    var first = list[0];
    var last = list[list.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  if (el.giftBox) {
    el.giftBox.addEventListener("click", openModal);
  }
  if (el.modalClose) el.modalClose.addEventListener("click", closeModal);
  if (el.modal) {
    el.modal.addEventListener("click", function (event) {
      if (event.target === el.modal) closeModal();
    });
  }
  if (el.dialog) {
    el.dialog.addEventListener("keydown", trapModalFocus);
  }
  document.addEventListener("keydown", function (event) {
    if (event.key === "Escape") closeModal();
  });
  if (el.yesBtn) el.yesBtn.addEventListener("click", function () { chooseAnswer("like"); });
  if (el.noBtn) el.noBtn.addEventListener("click", function () { chooseAnswer("dislike"); });
  if (el.meterRange) {
    el.meterRange.addEventListener("input", function () {
      updateMeter();
      if (!el.meterResult.hidden) {
        el.meterResult.hidden = true;
        el.meterResult.textContent = "";
      }
      if (el.reasonBox && !el.reasonBox.hidden) el.reasonBox.hidden = true;
    });
  }
  if (el.revealBtn) {
    el.revealBtn.addEventListener("click", function () {
      el.meterResult.textContent = meterText(Number(el.meterRange.value));
      el.meterResult.hidden = false;
      if (!feedbackSubmitted) {
        el.reasonInput.value = "";
        el.reasonInput.hidden = false;
        el.reasonInput.disabled = false;
        el.reasonActions.hidden = false;
        el.reasonSubmit.disabled = false;
        el.reasonSubmit.textContent = "Send";
        el.reasonDone.hidden = true;
      }
      showReasonBox();
    });
  }
  if (el.reasonSubmit) {
    el.reasonSubmit.addEventListener("click", function () {
      if (feedbackSubmitted || feedbackSending) return;
      feedbackSending = true;
      el.reasonSubmit.disabled = true;
      el.reasonSubmit.textContent = "Sending…";
      var payload = {
        answer: modalMode === "like" ? "like" : "dislike",
        meter: Number(el.meterRange.value),
        reason: el.reasonInput.value.trim(),
      };
      fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(payload),
      })
        .then(function (response) {
          if (!response.ok) throw new Error("Failed");
          feedbackSending = false;
          feedbackSubmitted = true;
          el.reasonInput.disabled = true;
          el.reasonSubmit.disabled = true;
          el.reasonSubmit.textContent = "Sent";
          el.reasonDone.textContent = "Thanks! Sent.";
          el.reasonDone.hidden = false;
          setLive("Feedback sent. Thank you!");
        })
        .catch(function () {
          feedbackSending = false;
          el.reasonSubmit.disabled = false;
          el.reasonSubmit.textContent = "Send";
          el.reasonDone.textContent = "Could not send. Please try again.";
          el.reasonDone.hidden = false;
        });
    });
  }

  /* --------------------------------------------------------------- copy */

  function copyTextFallback(text) {
    var area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.top = "-1000px";
    area.style.left = "0";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    var ok = false;
    try {
      ok = document.execCommand("copy");
    } catch (error) {
      ok = false;
    }
    document.body.removeChild(area);
    return ok;
  }

  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text).then(
        function () {
          return true;
        },
        function () {
          return copyTextFallback(text);
        }
      );
    }
    return Promise.resolve(copyTextFallback(text));
  }

  /* --------------------------------------------------------------- events */

  /* Record a valid day+month lookup on the server (found or not found).
     Fire-and-forget: it never blocks or changes what the user sees. */
  function logLookup(day, month) {
    if (day === null || month === null) return;
    try {
      fetch("/api/lookup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        keepalive: true,
        body: JSON.stringify({ day: day, month: month }),
      }).catch(function () {});
    } catch (error) {
      /* offline or file:// - ignore */
    }
  }

  function submitLookup() {
    if (swapping) return;

    var result = lookup(entries, el.day.value, el.month.value);
    if (result.status === "found") {
      logLookup(result.day, result.month);
      hideError();
      showResult(result);
    } else {
      if (result.code === "not-found" && logic.parseDay && logic.parseMonth) {
        logLookup(logic.parseDay(el.day.value), logic.parseMonth(el.month.value));
      }
      showError(result);
    }
  }

  /* The button is type="button" and Enter is handled here, so the lookup keeps
     working inside sandboxed previews that block native form submission. The
     form's submit event stays wired as a fallback. */
  el.form.addEventListener("submit", function (event) {
    event.preventDefault();
    submitLookup();
  });

  if (el.submitBtn) {
    el.submitBtn.addEventListener("click", submitLookup);
  }

  el.day.addEventListener("keydown", function (event) {
    if (event.key === "Enter" && !event.isComposing) {
      event.preventDefault();
      submitLookup();
    }
  });

  el.day.addEventListener("input", function () {
    var digits = el.day.value.replace(/\D+/g, "").slice(0, 2);
    if (digits !== el.day.value) el.day.value = digits;
    hideError();

    /* after a full two-digit day, jump to the month picker if it is still empty */
    if (digits.length === 2 && !el.month.value) {
      var value = Number(digits);
      if (value >= 1 && value <= 31) el.month.focus();
    }
  });

  el.month.addEventListener("change", function () {
    el.month.dataset.empty = el.month.value === "" ? "true" : "false";
    hideError();
  });

  el.copyBtn.addEventListener("click", function () {
    if (!currentHandle) return;
    var handle = currentHandle;

    copyText(handle).then(function (ok) {
      if (copyTimer) window.clearTimeout(copyTimer);
      if (ok) {
        el.copyBtn.classList.add("is-copied");
        el.copyLabel.textContent = "Copied!";
        setLive("Copied @" + handle + " to clipboard.");
        copyTimer = window.setTimeout(resetCopyButton, 1800);
      } else {
        el.copyLabel.textContent = "Copy failed";
        setLive("Could not copy automatically. Select the handle and copy it by hand.");
        copyTimer = window.setTimeout(resetCopyButton, 1800);
      }
    });
  });

  /* --------------------------------------------------------------- init */

  el.month.dataset.empty = el.month.value === "" ? "true" : "false";
})();
