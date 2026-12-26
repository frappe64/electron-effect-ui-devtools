"use strict";
// A small app with a scheme of its own. It knows nothing of the devtools.
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

// Set by the tests.
const { APP_HIDDEN, APP_LOG, APP_PARTITION, APP_POLICY = "default-src 'self'" } = process.env;

const scheme = "demo-app";
const dist = path.join(__dirname, "dist");
const log = (line) => {
  if (APP_LOG !== undefined) fs.appendFileSync(APP_LOG, `${line}\n`);
};

exports.run = ({ app, BrowserWindow, ipcMain, net, protocol, session }) => {
  log(`argv ${JSON.stringify(process.argv.slice(1))}`);
  log(
    `devtools in env ${Object.keys(process.env).some((name) => name.includes("EFFECT_UI_DEVTOOLS"))}`,
  );

  // Only the app's own page gets an answer.
  const answer = (channel, handler) =>
    ipcMain.handle(channel, (event, ...args) => {
      const url = event.senderFrame?.url ?? "";
      if (!url.startsWith(`${scheme}://app/dist/`)) throw new Error(`Not our page: ${url}`);
      return handler(...args);
    });
  answer("processes", () => app.getAppMetrics().map(({ pid }) => pid));
  answer("exit", (code) => app.exit(code));
  app.on("quit", () => log("quit"));
  app.on("window-all-closed", () => app.quit());

  const serve = async (request) => {
    const name = decodeURIComponent(new URL(request.url).pathname);
    log(`asked ${name}`);
    // No file: the app writes it.
    if (name === "/dist/from-app.js")
      return new Response("document.documentElement.dataset.fromApp = 'yes';", {
        headers: { "content-type": "text/javascript" },
      });
    // An address without a file name is one of the page's router.
    const file = path.join(__dirname, path.extname(name) === "" ? "dist/index.html" : name);
    if (!file.startsWith(dist + path.sep) || !fs.existsSync(file))
      return new Response("", { status: 404 });
    const found = await net.fetch(pathToFileURL(file).href);
    const headers = new Headers(found.headers);
    if (file.endsWith(".html") && APP_POLICY !== "")
      headers.set("content-security-policy", APP_POLICY);
    return new Response(found.body, { status: found.status, headers });
  };

  void app.whenReady().then(() => {
    // As most apps do it, or for a session of its own.
    const own = APP_PARTITION === undefined ? undefined : session.fromPartition(APP_PARTITION);
    (own?.protocol ?? protocol).handle(scheme, serve);
    const window = new BrowserWindow({
      width: 640,
      height: 480,
      show: false,
      webPreferences: {
        preload: path.join(__dirname, "preload.cjs"),
        ...(own && { session: own }),
      },
    });
    // The keyboard stays where it was.
    if (APP_HIDDEN === undefined) window.once("ready-to-show", () => window.showInactive());
    return window.loadURL(`${scheme}://app/dist/index.html`);
  });
};

exports.scheme = scheme;
