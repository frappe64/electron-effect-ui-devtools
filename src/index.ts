import { spawn } from "node:child_process";
import { once } from "node:events";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { DevToolsVite } from "@effect/ui-devtools/node";

export interface Options {
  /**
   * The folder of the built pages, as the window sees it: `my-app://app/dist/` for a window
   * that opens `my-app://app/dist/index.html`.
   */
  readonly page: string;
  /** The Vite config of the pages. By default Vite looks for one in the current folder. */
  readonly configFile?: string | undefined;
  /** What you would write after `electron`. `["."]` by default. */
  readonly args?: ReadonlyArray<string> | undefined;
  /** Electron's whole environment, as in Node's `spawn`. `process.env` by default. */
  readonly env?: Readonly<Record<string, string | undefined>> | undefined;
  /** The options of Effect UI's own Vite plugin. */
  readonly devtools?: DevToolsVite.Options | undefined;
}

/** Vite has to know its port before it starts, because the page is told about it. */
const freePort = async (): Promise<number> => {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  server.close();
  await once(server, "close");
  if (address === null || typeof address === "string") throw new Error("No port to listen on.");
  return address.port;
};

/**
 * Starts the app in Electron with Effect UI's devtools: the inspector on the page, the MCP
 * server for agents and live edits. The window keeps its address, only the files behind it
 * come from Vite. Ends when the app ends, with its exit code.
 */
export const dev = async (options: Options): Promise<number> => {
  const { page, configFile, args = ["."], env = process.env, devtools } = options;
  const { protocol, host, pathname: base } = new URL(page);
  const origin = `${protocol}//${host}`;
  if (host === "" || !base.endsWith("/"))
    throw new TypeError(`"page" is a folder, such as my-app://app/dist/. This is not: ${page}`);

  // The app's own packages, found from its folder and not from this one.
  const app = createRequire(resolve("package.json"));
  const load = async (name: string) => import(pathToFileURL(app.resolve(name)).href);
  // Electron comes first: on its first use it may still have to download itself.
  const electron: string = app("electron");
  const vite: typeof import("vite") = await load("vite");
  const effect: typeof import("@effect/ui-devtools/node") = await load("@effect/ui-devtools/node");

  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const plugin = effect.DevToolsVite.plugin(devtools);
  const server = await vite.createServer({
    ...(configFile !== undefined && { configFile }),
    base,
    // What Vite does not have is a 404 and not index.html, so that the app is asked for it.
    appType: "mpa",
    clearScreen: false,
    // Not the usual one: another Vite server of the app may be running on that.
    cacheDir: resolve("node_modules/.vite/electron-effect-ui-devtools"),
    server: {
      host: "127.0.0.1",
      port,
      strictPort: true,
      open: false,
      // The page can't tell Vite's address from its own.
      hmr: { protocol: "ws", host: "127.0.0.1", port, clientPort: port },
      // The devtools' server takes pages from this computer only, and a scheme is none. So
      // the page's two sockets go through Vite, which lets the app's own page in and no other.
      proxy: {
        "^/(log|control)$": {
          target: effect.DevToolsServer.url(devtools),
          ws: true,
          rewriteWsOrigin: true,
          bypass: ({ headers }) => (headers.origin === origin ? undefined : false),
        },
      },
    },
    // Found only once a page is open, it would make Vite reload that page.
    optimizeDeps: { include: ["@effect/ui-devtools"] },
    plugins: [
      {
        ...plugin,
        transformIndexHtml: async () =>
          (await plugin.transformIndexHtml()).map((tag) =>
            tag.tag === "meta"
              ? {
                  ...tag,
                  attrs: {
                    ...tag.attrs,
                    content: JSON.stringify({ ...JSON.parse(tag.attrs["content"] ?? ""), url }),
                  },
                }
              : tag,
          ),
      },
    ],
  });

  try {
    if (server.config.plugins.filter(({ name }) => name === plugin.name).length > 1)
      throw new Error(
        'Take DevToolsVite.plugin() out of your Vite config. dev() brings it, with the options in "devtools".',
      );
    await server.listen();

    const register = fileURLToPath(new URL("./register.cjs", import.meta.url));
    const child = spawn(electron, ["-r", register, ...args], {
      env: {
        ...env,
        ELECTRON_EFFECT_UI_DEVTOOLS: JSON.stringify({ page: origin + base, vite: url }),
      },
      stdio: "inherit",
    });
    // On Windows both end by themselves, whatever ends one of them. Elsewhere a signal may be for
    // this process only, so Electron gets it too. A terminal has already told both, and a second
    // time would cut Electron off while it quits.
    const pass = (signal: NodeJS.Signals) => {
      if (signal === "SIGTERM" || !process.stdin.isTTY) child.kill(signal);
    };
    const signals = process.platform === "win32" ? [] : (["SIGINT", "SIGTERM", "SIGHUP"] as const);
    for (const signal of signals) process.on(signal, pass);
    try {
      const [code] = await once(child, "exit");
      return code ?? 1;
    } finally {
      for (const signal of signals) process.off(signal, pass);
    }
  } finally {
    await server.close();
  }
};
