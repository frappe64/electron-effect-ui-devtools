# electron-effect-ui-devtools

[Effect UI](https://github.com/Effect-TS/effect)'s devtools for [Electron](https://www.electronjs.org) windows with a scheme of their own, such as `my-app://app/`. While you develop, you get:

- **An inspector on the page.** It lists every message, what it changed and what caused it, and can show the page as it was at any step.
- **An MCP server for agents**, with the same answers.
- **Live edits** that keep a component's state, with no build in between.

A packaged app gets nothing.

> Not on npm yet. Effect UI is still marked experimental, so an Effect update can break this package.

## Why it exists

Effect UI's Vite plugin does all this for a page that comes from Vite's address. If your app loads `http://localhost:5173` in development, that plugin is all you need.

[Electron's security guide](https://www.electronjs.org/docs/latest/tutorial/security) recommends a scheme of your own instead of `file://`. Your preload, your CSP and your check of the sender then depend on that address, and a window that moves to Vite's address in development tests something else. With this package the window keeps its address. Only the files behind it come from Vite, and no file of your app changes.

## Install

Your app serves its pages with [`protocol.handle`](https://www.electronjs.org/docs/latest/api/protocol#protocolhandlescheme-handler) and builds them with Vite 8.

```sh
pnpm add -D electron-effect-ui-devtools @effect/ui-devtools @effect/platform-node
```

```js
// scripts/dev.mjs
import { dev } from "electron-effect-ui-devtools";

process.exitCode = await dev({
  // The folder of your built pages, as the window sees it.
  page: "my-app://app/dist/",
});
```

Build your pages once, because the page's headers still come from the built one. Then run `node scripts/dev.mjs` in your app's folder instead of `electron .`, and click the button in the bottom right corner of the window. The script ends when the app does, with the same exit code.

## Agents

Point the agent at `http://127.0.0.1:4774/mcp`. In Claude Code:

```sh
claude mcp add --transport http effect-ui http://127.0.0.1:4774/mcp
```

Every window is its own session. The tools use the newest one unless told otherwise, so with several windows start with `list_sessions` and pass `session` to the others.

## Options

| Option       | Default                    | What it does                                                                                                                                              |
| ------------ | -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `page`       | required                   | The folder of your built pages. For a window that opens `my-app://app/dist/index.html` it is `my-app://app/dist/`.                                        |
| `configFile` | Vite looks for one         | The Vite config of your pages.                                                                                                                            |
| `args`       | `["."]`                    | What you would write after `electron`.                                                                                                                    |
| `env`        | `process.env`              | Electron's whole environment, as in Node's `spawn`.                                                                                                       |
| `devtools`   | `{ port: 4774 }` and so on | The options of Effect UI's `DevToolsVite.plugin`. [Its README](https://github.com/Effect-TS/effect/tree/main/packages/ui/devtools) describes all of them. |

In `devtools` you are most likely to need `port`, because every project needs its own, and `dispatch: true`, which lets agents send messages to a component.

Relative paths start in the folder you run the script in. `vite`, `electron` and `@effect/ui-devtools` are found from there too.

## Good to know

- **Your CSP stays.** Vite's address, `ws://127.0.0.1` with a free port, is added to `connect-src`, in a `<meta>` tag and in a header. Nothing else changes.
- **A CSP that forbids inline styles hides the inspector.** It uses `<style>` tags, and so does Vite for sheets that a module imports. Without `'unsafe-inline'` in `style-src` the inspector stays blank and those sheets don't apply. Agents still work.
- **What Vite doesn't have comes from your app**, for example a script that your handler writes itself.
- **Port already taken?** The plugin prints a warning and the inspector still works, but agents can't connect. The page doesn't talk to whatever is using that port.
- **`DevToolsVite.plugin()` in your own Vite config?** Take it out, `dev` brings it.
- **Edits of the main process still need a restart.**
- **Typed text is readable in the log.** Mark private fields with `Schema.Redacted`.
- **Not supported:** `file://`, Electron's older `protocol.register…` methods, Electron Forge and electron-vite.

## Development

```sh
pnpm install
pnpm test
pnpm check
pnpm demo
```

The tests build the package and run it with a small app in a real Electron. `pnpm demo` opens that app. Tested on Windows and Linux with Electron 45.8.2, Effect 4.2.2 and Vite 8.4.

## License

MIT
