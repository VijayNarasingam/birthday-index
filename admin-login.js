"use strict";

(function () {
  var form = document.getElementById("loginForm");
  var input = document.getElementById("password");
  var errorEl = document.getElementById("loginError");
  var button = document.getElementById("loginBtn");

  form.addEventListener("submit", function (event) {
    event.preventDefault();
    errorEl.hidden = true;
    var password = input.value;
    if (!password) {
      errorEl.textContent = "Enter the password.";
      errorEl.hidden = false;
      input.focus();
      return;
    }
    button.disabled = true;
    button.textContent = "Signing in...";
    fetch("/api/admin/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ password: password }),
    })
      .then(function (response) {
        if (response.ok) {
          window.location.href = "/admin";
          return;
        }
        return response.json().then(function (data) {
          throw new Error((data && data.error) || "Login failed.");
        });
      })
      .catch(function (error) {
        errorEl.textContent = error.message || "Login failed.";
        errorEl.hidden = false;
        button.disabled = false;
        button.textContent = "Sign in";
        input.select();
      });
  });
})();
