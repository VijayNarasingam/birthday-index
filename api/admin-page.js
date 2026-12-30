"use strict";

const { handleAdminPage } = require("../lib/app");

module.exports = function handler(req, res) {
  handleAdminPage(req, res);
};
