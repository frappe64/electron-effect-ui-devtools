import { defineConfig, type ViteUserConfig } from "vite-plus";

const generated = ["dist/**", "test/fixture/dist/**", "test/.app-*/**"];

const config: ViteUserConfig = defineConfig({
  pack: [
    {
      entry: ["src/index.ts"],
      format: "esm",
      platform: "node",
      dts: { generator: "oxc" },
      publint: true,
    },
    // `electron -r` loads this one, before the app's own code.
    { entry: ["src/register.ts"], format: "cjs", platform: "node", dts: false },
  ],
  test: {
    include: ["test/**/*.test.ts"],
    globalSetup: ["test/build.ts"],
    // Every test starts Vite and Electron.
    testTimeout: 60_000,
    hookTimeout: 60_000,
    expect: { poll: { timeout: 10_000 } },
  },
  lint: {
    plugins: ["typescript", "unicorn", "import", "node", "vitest"],
    categories: { correctness: "error", suspicious: "error", perf: "warn" },
    ignorePatterns: generated,
    options: { typeAware: true, typeCheck: true },
  },
  fmt: { ignorePatterns: [...generated, "pnpm-lock.yaml"] },
});

export default config;
