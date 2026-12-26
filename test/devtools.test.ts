import { spawn } from "node:child_process";
import { once } from "node:events";
import { linkSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { createRequire } from "node:module";
import { dirname, extname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import type { Page } from "playwright-core";
import { describe, test } from "vitest";
import { connect } from "./agent.ts";
import { type App, copyApp, flags, freePort, remove, run, startApp } from "./app.ts";

declare global {
  interface Window {
    /** From the test app's preload. */
    readonly demo: {
      readonly processes: () => Promise<ReadonlyArray<number>>;
      readonly exit: (code: number) => Promise<void>;
    };
  }
}

interface Session {
  readonly app: string;
  readonly connected: boolean;
}
interface Entries {
  readonly rows: ReadonlyArray<{ readonly seq: number; readonly label: string }>;
}

const inspector = (page: Page) =>
  page.locator("iframe[title='Effect UI inspector']").waitFor({ state: "attached" });
/** An earlier step is painted next to the live page, which is hidden meanwhile. */
const button = (page: Page) => page.locator("button:visible");

/** Vite's address, where the page looks for the devtools. */
const viteOf = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const tag = document.querySelector<HTMLMetaElement>("meta[name='effect-ui-devtools']");
    return JSON.parse(tag?.content ?? "").url;
  });

describe.concurrent("the window", () => {
  test.for([
    { name: "a CommonJS main process", main: "." },
    { name: "an ESM main process", main: "main.mjs" },
    { name: "a session of its own", main: ".", env: { APP_PARTITION: "persist:own" } },
  ])(
    "keeps its address, its preload and the check of the sender: $name",
    async (options, { expect }) => {
      await using app = await startApp(options);
      await inspector(app.page);
      expect(app.page.url()).toBe("demo-app://app/dist/index.html");
      // The main process answers its own page only.
      expect(await app.page.evaluate(() => window.demo.processes())).not.toEqual([]);
      // The app sees nothing of the devtools in the way it was started.
      expect(app.log()).toContain(`argv ${JSON.stringify([...flags, options.main])}`);
      expect(app.log()).toContain("devtools in env false");
    },
  );

  test("an agent follows a component and shows the page at an earlier step", async ({ expect }) => {
    await using app = await startApp();
    await inspector(app.page);
    await button(app.page).click();
    await button(app.page).click();

    const agent = await connect(app.devtoolsPort);
    await expect
      .poll(() => agent.call<ReadonlyArray<Session>>("list_sessions"))
      .toEqual([expect.objectContaining({ app: "Counter", connected: true })]);
    const clicks = async () =>
      (await agent.call<Entries>("list_entries")).rows.filter(({ label }) => label === "Clicked");
    await expect.poll(async () => (await clicks()).length).toBe(2);

    const [first] = await clicks();
    await agent.call("show_entry", { seq: first?.seq });
    await expect.poll(() => button(app.page).allTextContents()).toEqual(["Clicked 1"]);
    await agent.call("resume");
    await expect.poll(() => button(app.page).allTextContents()).toEqual(["Clicked 2"]);
  });

  test("an edited component keeps its state, and so does the page with an edited sheet", async ({
    expect,
  }) => {
    await using app = await startApp();
    await inspector(app.page);
    await button(app.page).click();
    await button(app.page).click();
    await app.page.evaluate(() => (document.title = "the same page"));

    app.change({ file: "page/Counter.ts", from: "Clicked ${", to: "Pressed ${" });
    await expect.poll(() => button(app.page).allTextContents()).toEqual(["Pressed 2"]);
    app.change({ file: "page/style.css", from: "rgb(250, 250, 250)", to: "rgb(1, 2, 3)" });
    await expect
      .poll(() => app.page.evaluate(() => getComputedStyle(document.body).backgroundColor))
      .toBe("rgb(1, 2, 3)");
    expect(await app.page.title()).toBe("the same page");
  });

  test("a file that only the app has still comes from the app", async ({ expect }) => {
    await using app = await startApp();
    await inspector(app.page);
    expect(await app.page.evaluate(() => document.documentElement.dataset["fromApp"])).toBe("yes");
    // The app is asked for its page too, for the headers, and for nothing else that Vite has.
    expect(app.log().filter((line) => line.startsWith("asked"))).toEqual([
      "asked /dist/index.html",
      "asked /dist/from-app.js",
    ]);

    // A page that Vite doesn't know is no address of the router.
    writeFileSync(join(app.folder, "dist/built.html"), "<title>only the app has it</title>");
    await app.page.goto("demo-app://app/dist/built.html");
    expect(await app.page.title()).toBe("only the app has it");
  });

  test("the packages that another Vite server of the app has bundled stay", async ({ expect }) => {
    const file = "node_modules/.vite/deps/_metadata.json";
    await using app = await startApp({ files: { [file]: "{}" } });
    await inspector(app.page);
    expect(readFileSync(join(app.folder, file), "utf8")).toBe("{}");
  });

  test("an address of the page's router gets the page from Vite", async ({ expect }) => {
    await using app = await startApp();
    await inspector(app.page);
    await app.page.evaluate(() => history.pushState(null, "", "settings/5"));
    await app.page.reload();
    await inspector(app.page);
    await button(app.page).waitFor();
    expect(app.page.url()).toBe("demo-app://app/dist/settings/5");
  });
});

describe.concurrent("the page keeps its policies and may connect to Vite", () => {
  test.for([
    {
      name: "a header that says nothing of connections, a tag that forbids them",
      header: "default-src 'self'; img-src data:",
      tag: `<meta http-equiv="Content-Security-Policy" content="default-src 'self'; connect-src 'none'" />`,
      policies: [
        "default-src 'self'; img-src data:; connect-src 'self' VITE",
        "default-src 'self'; connect-src VITE",
      ],
    },
    {
      name: "two policies in one header, a tag with its content first",
      header: "connect-src 'none', default-src 'none'; script-src 'self'; Connect-Src 'self'",
      tag: `<meta content="default-src 'self' https://example.com;" http-equiv="content-security-policy">`,
      policies: [
        "connect-src VITE",
        "default-src 'none'; script-src 'self'; connect-src 'self' VITE",
        "default-src 'self' https://example.com; connect-src 'self' https://example.com VITE",
      ],
    },
    {
      name: "no rule for connections at all",
      header: "",
      tag: `<meta http-equiv="Content-Security-Policy" content="script-src 'self'" />`,
      policies: [],
    },
  ])("$name", async ({ header, tag, policies }, { expect }) => {
    await using app = await startApp({
      env: { APP_POLICY: header },
      changes: [{ file: "page/index.html", from: /<meta\s+http-equiv[^>]*>/, to: tag }],
    });
    await inspector(app.page);
    // The browser names its policies when it refuses an address.
    const refused = await app.page.evaluate(async () => {
      const found: Array<string> = [];
      document.addEventListener("securitypolicyviolation", ({ originalPolicy }) =>
        found.push(originalPolicy),
      );
      await fetch("http://127.0.0.1:1/").catch(() => undefined);
      await new Promise((resolve) => setTimeout(resolve, 100));
      return found;
    });
    const vite = (await viteOf(app.page)).replace("http", "ws");
    expect(refused.map((policy) => policy.replaceAll(vite, "VITE"))).toEqual(policies);
    // With them, the page reaches the devtools.
    const agent = await connect(app.devtoolsPort);
    await expect.poll(() => agent.call<ReadonlyArray<Session>>("list_sessions")).toHaveLength(1);
  });
});

describe.concurrent("the devtools", () => {
  test("a port taken by another program is left alone", async ({ expect }) => {
    const calls: Array<string | undefined> = [];
    const other = createServer(({ url }, response) => {
      calls.push(url);
      response.end();
    });
    other.on("upgrade", ({ url }, socket) => {
      calls.push(url);
      socket.destroy();
    });
    const devtoolsPort = await freePort();
    other.listen(devtoolsPort, "127.0.0.1");
    await once(other, "listening");
    try {
      await using app = await startApp({ devtoolsPort });
      await inspector(app.page);
      await app.page.waitForTimeout(500);
      expect(app.output()).toContain("Give DevToolsVite.plugin another port.");
      expect(calls).toEqual([]);
    } finally {
      other.close();
    }
  });

  test("only the app's own page gets to them through Vite", async ({ expect }) => {
    await using app = await startApp();
    await inspector(app.page);
    const vite = await viteOf(app.page);
    const knock = (path: string, origin: string) =>
      new Promise<number | undefined>((resolve, reject) => {
        const headers = {
          connection: "Upgrade",
          upgrade: "websocket",
          "sec-websocket-version": "13",
          "sec-websocket-key": "AAAAAAAAAAAAAAAAAAAAAA==",
          origin,
        };
        request(vite + path, { headers })
          .on("upgrade", ({ statusCode }, socket) => {
            socket.destroy();
            resolve(statusCode);
          })
          .on("response", (response) => {
            response.resume();
            resolve(response.statusCode);
          })
          .on("error", reject)
          .end();
      });
    expect(await knock("/log", "demo-app://app")).toBe(101);
    expect(await knock("/log", "https://example.com")).toBe(404);
    expect(await knock("/control", "https://example.com")).toBe(404);
  });
});

const isAlive = (id: number) => {
  try {
    return process.kill(id, 0);
  } catch {
    return false;
  }
};

describe.concurrent("the end", () => {
  test.for([
    { name: "the window is closed", end: ({ page }: App) => page.close(), code: 0 },
    {
      name: "the app ends itself",
      // The page is gone before it gets an answer.
      end: ({ page }: App) => page.evaluate(() => window.demo.exit(3)).catch(() => undefined),
      code: 3,
    },
    {
      name: "the start script is stopped",
      end: async ({ start }: App) => void start.kill(),
      // Vite answers this signal with 143. Windows gives nobody the time for an answer.
      code: process.platform === "win32" ? null : 143,
    },
  ])("nothing is left when $name", async ({ end, code }, { expect }) => {
    await using app = await startApp();
    await inspector(app.page);
    const processes = await app.page.evaluate(() => window.demo.processes());
    expect(processes.filter(isAlive).length).toBeGreaterThan(2);
    // An agent that is still connected does not hold it.
    await connect(app.devtoolsPort);

    const ended = once(app.start, "exit");
    await end(app);
    const [exitCode] = await ended;
    expect(exitCode).toBe(code);
    await expect.poll(() => processes.filter(isAlive), { timeout: 5_000 }).toEqual([]);
    await expect(fetch(`http://127.0.0.1:${app.devtoolsPort}`)).rejects.toThrow("fetch failed");
  });
});

describe.concurrent("it refuses", () => {
  test.for([
    { name: "a page that is no folder", env: { APP_PAGE: "demo-app://app/dist" }, changes: [] },
    { name: "a page without a host", env: { APP_PAGE: "file:///C:/app/dist/" }, changes: [] },
    {
      name: "a second DevToolsVite.plugin()",
      message: "Take DevToolsVite.plugin() out of your Vite config.",
      env: {},
      changes: [
        {
          file: "vite.config.ts",
          from: 'import { defineConfig } from "vite";',
          to: 'import { defineConfig } from "vite";\nimport { DevToolsVite } from "@effect/ui-devtools/node";',
        },
        {
          file: "vite.config.ts",
          from: "base: ",
          to: "plugins: [DevToolsVite.plugin()],\n  base: ",
        },
      ],
    },
  ])(
    "$name, and says what to do",
    async ({ message = '"page" is a folder', env, changes }, { expect }) => {
      await using app = await run({ env, changes });
      const [code] = await once(app.start, "close");
      expect(app.output()).toContain(message);
      expect(code).toBe(1);
      // Electron was not started.
      expect(app.log()).toEqual([]);
    },
  );

  // An app on a Mac is a folder of another shape.
  test.skipIf(process.platform === "darwin")("a packaged app", async ({ expect }) => {
    const { folder, app } = copyApp("resources/app");
    try {
      // Electron with a name of its own is what "packaged" means.
      const electron: string = createRequire(import.meta.url)("electron");
      const program = `demo${extname(electron)}`;
      for (const entry of readdirSync(dirname(electron), {
        recursive: true,
        withFileTypes: true,
      })) {
        if (!entry.isFile()) continue;
        const from = join(entry.parentPath, entry.name);
        const to = join(folder, from === electron ? program : relative(dirname(electron), from));
        mkdirSync(dirname(to), { recursive: true });
        linkSync(from, to);
      }
      const register = fileURLToPath(new URL("../dist/register.cjs", import.meta.url));
      writeFileSync(
        join(app, "main.cjs"),
        `const { app } = require("electron");
        let said = "nothing";
        try { require(${JSON.stringify(register)}); } catch ({ message }) { said = message; }
        require("node:fs").writeFileSync(require("node:path").join(__dirname, "said.txt"), said);
        app.exit();`,
      );
      await once(spawn(join(folder, program), flags, { stdio: "ignore" }), "exit");
      expect(readFileSync(join(app, "said.txt"), "utf8")).toContain("for development only");
    } finally {
      remove(folder);
    }
  });
});
