// The start script of the test app, run in the app's folder. It loads the built package by its own name.
import { dev } from "electron-effect-ui-devtools";

const args = process.argv.slice(2);
const { APP_PAGE = "demo-app://app/dist/", DEVTOOLS_PORT = "4784" } = process.env;

process.exitCode = await dev({
  page: APP_PAGE,
  args: args.length > 0 ? args : ["."],
  devtools: { port: Number(DEVTOOLS_PORT) },
});
