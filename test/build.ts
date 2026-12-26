import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { build } from "vite";

/** Once before the tests, because they run side by side. */
export default async (): Promise<void> => {
  // On its first use Electron unpacks itself, and several starts at once would break that.
  createRequire(import.meta.url)("electron");
  const configFile = fileURLToPath(new URL("fixture/vite.config.ts", import.meta.url));
  await build({ configFile, logLevel: "warn" });
};
