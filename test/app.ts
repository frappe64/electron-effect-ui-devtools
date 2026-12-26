import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  mkdirSync,
} from "node:fs";
import { createServer } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { type Browser, chromium, type Page } from "playwright-core";

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export const freePort = async (): Promise<number> => {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  server.close();
  await once(server, "close");
  if (address === null || typeof address === "string") throw new Error("No port to listen on.");
  return address.port;
};

/** A copy of the test app, because the tests change its files. */
export const copyApp = (to = ""): { readonly folder: string; readonly app: string } => {
  const folder = mkdtempSync(here(".app-"));
  const app = join(folder, to);
  cpSync(here("fixture"), app, {
    recursive: true,
    filter: (path) => !/[\\/](?:\.data|node_modules)$/.test(path),
  });
  return { folder, app };
};

/** Windows needs a moment to let go of the files of a process that has ended. */
export const remove = (folder: string): void =>
  rmSync(folder, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });

export interface Change {
  readonly file: string;
  readonly from: string | RegExp;
  readonly to: string;
}

export interface Options {
  /** What Electron starts. */
  readonly main?: string;
  readonly env?: Record<string, string>;
  readonly devtoolsPort?: number;
  /** Files that are there before it starts. */
  readonly files?: Readonly<Record<string, string>>;
  /** Changes to the app's files before it starts. */
  readonly changes?: ReadonlyArray<Change>;
}

/** What the tests put in front of the app's own arguments. */
export const flags: ReadonlyArray<string> = [
  "--remote-debugging-port=0",
  // As Playwright does it: many Linux machines don't let Chromium have its sandbox.
  ...(process.platform === "linux" ? ["--no-sandbox"] : []),
];

export interface Run extends AsyncDisposable {
  /** Its copy of the app. */
  readonly folder: string;
  /** The start script. Electron is its child. */
  readonly start: ChildProcess;
  readonly devtoolsPort: number;
  readonly output: () => string;
  /** What the app wrote down. */
  readonly log: () => ReadonlyArray<string>;
  readonly change: (change: Change) => void;
}

/** The start script on a copy of the test app, stopped when it goes out of scope. */
export const run = async ({
  main = ".",
  env = {},
  devtoolsPort,
  files = {},
  changes = [],
}: Options = {}): Promise<Run> => {
  const { folder } = copyApp();
  const change = ({ file, from, to }: Change) => {
    const path = join(folder, file);
    const before = readFileSync(path, "utf8");
    const after = before.replace(from, () => to);
    if (after === before) throw new Error(`Nothing to change in ${file}.`);
    writeFileSync(path, after);
  };
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, file)), { recursive: true });
    writeFileSync(join(folder, file), text);
  }
  for (const each of changes) change(each);

  const logFile = join(folder, "log.txt");
  const port = devtoolsPort ?? (await freePort());
  // Effect UI's plugin switches itself off when it sees this variable.
  const { VITEST: _, ...inherited } = process.env;
  const start = spawn(process.execPath, [here("start.mjs"), ...flags, main], {
    cwd: folder,
    env: { ...inherited, APP_HIDDEN: "1", APP_LOG: logFile, DEVTOOLS_PORT: `${port}`, ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  for (const stream of [start.stdout, start.stderr])
    stream.setEncoding("utf8").on("data", (text: string) => (output += text));
  return {
    folder,
    start,
    devtoolsPort: port,
    output: () => output,
    log: () => (existsSync(logFile) ? readFileSync(logFile, "utf8").trim().split("\n") : []),
    change,
    [Symbol.asyncDispose]: async () => {
      start.kill();
      if (start.exitCode === null && start.signalCode === null) await once(start, "exit");
      remove(folder);
    },
  };
};

export interface App extends Run {
  readonly page: Page;
}

/** The same, with the app's window open. */
export const startApp = async (options?: Options): Promise<App> => {
  const app = await run(options);
  let browser: Browser | undefined;
  const dispose = async () => {
    await browser?.close();
    await app[Symbol.asyncDispose]();
  };
  try {
    const until = async <Value>(what: string, find: () => Value | undefined): Promise<Value> => {
      const found = find();
      if (found !== undefined) return found;
      if (app.start.exitCode !== null)
        throw new Error(`The app ended before ${what}.\n${app.output()}`);
      await new Promise((resolve) => setTimeout(resolve, 50));
      return until(what, find);
    };
    const address = await until(
      "it listened",
      () => /DevTools listening on (ws:\S+)/.exec(app.output())?.[1],
    );
    browser = await chromium.connectOverCDP(address);
    const [context] = browser.contexts();
    const page = await until("its window was open", () => context?.pages()[0]);
    return { ...app, page, [Symbol.asyncDispose]: dispose };
  } catch (error) {
    await dispose();
    throw error;
  }
};
