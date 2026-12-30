"use strict";

const { handleApi } = require("../../lib/app");

module.exports = async function handler(req, res) {
  await handleApi(req, res);
};
