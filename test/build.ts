import { fileURLToPath } from "node:url";
import { build } from "vite";

/** The built pages of the test app, once for all tests. */
export default async (): Promise<void> => {
  const configFile = fileURLToPath(new URL("fixture/vite.config.ts", import.meta.url));
  await build({ configFile, logLevel: "warn" });
};
