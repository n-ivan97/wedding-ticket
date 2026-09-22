'use strict';

const { app, ready } = require('../server/app');

module.exports = async (req, res) => {
  await ready;
  app(req, res);
};
