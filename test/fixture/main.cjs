"use strict";
const electron = require("electron");
const path = require("node:path");
const { run, scheme } = require("./app.cjs");

// Its data stays in its own folder, not in %APPDATA%.
electron.app.setPath("userData", path.join(__dirname, ".data"));
electron.protocol.registerSchemesAsPrivileged([
  { scheme, privileges: { standard: true, secure: true } },
]);
run(electron);
