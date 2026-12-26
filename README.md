# electron-effect-ui-devtools

Use [Effect UI](https://github.com/Effect-TS/effect)'s devtools in an [Electron](https://www.electronjs.org) window that has a scheme of its own, such as `my-app://app/`. No file of your app changes. While you develop, you get:

- **An inspector on the page.** It lists every message, what it changed and what caused it, and can show the page as it was at any step.
- **An MCP server for agents**, with the same answers.
- **Live edits** that keep a component's state, with no build in between.

A packaged app gets nothing.

> Not on npm yet, so you build it yourself for now, see [Install](#install). Effect UI is still marked experimental, so an Effect update can break this package.

## Why it exists

Effect UI's Vite plugin does all this for a page that comes from Vite's address. If your app loads `http://localhost:5173` in development, that plugin is all you need.

[Electron's security guide](https://www.electronjs.org/docs/latest/tutorial/security) recommends a scheme of your own instead of `file://`. Your preload, your CSP and your check of the sender then depend on that address, and a window that moves to Vite's address in development tests something else. With this package the window keeps its address, and only the files behind it come from Vite.

## Install

Your app serves its pages with [`protocol.handle`](https://www.electronjs.org/docs/latest/api/protocol#protocolhandlescheme-handler) and builds them with Vite 8.

Until the package is on npm, build it once. It leaves `electron-effect-ui-devtools-0.1.0.tgz` in its folder:

```sh
git clone https://github.com/frappe64/electron-effect-ui-devtools
cd electron-effect-ui-devtools
pnpm install
pnpm pack
```

Add that file to your app, with the two packages of Effect that it needs:

```sh
pnpm add -D ../electron-effect-ui-devtools/electron-effect-ui-devtools-0.1.0.tgz @effect/ui-devtools @effect/platform-node
```

Then write a script that starts your app:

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

| Option       | Default            | What it does                                                                                                                                              |
| ------------ | ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `page`       | required           | The folder of your built pages. For a window that opens `my-app://app/dist/index.html` it is `my-app://app/dist/`.                                        |
| `configFile` | Vite looks for one | The Vite config of your pages.                                                                                                                            |
| `args`       | `["."]`            | What you would write after `electron`.                                                                                                                    |
| `env`        | `process.env`      | Electron's whole environment, as in Node's `spawn`.                                                                                                       |
| `devtools`   | those of Effect UI | The options of Effect UI's `DevToolsVite.plugin`. [Its README](https://github.com/Effect-TS/effect/tree/main/packages/ui/devtools) describes all of them. |

In `devtools` you are most likely to need `port`, because every project needs its own (the default is 4774), and `dispatch: true`, which lets agents send messages to a component.

Relative paths start in the folder you run the script in. `vite`, `electron` and `@effect/ui-devtools` are found from there too.

## Good to know

- **No inspector in the window?** Then `page` doesn't fit. It has to be the beginning of what `location.href` says in the window's console.
- **Nothing listens to the outside.** Vite and the devtools are on `127.0.0.1` only, and Vite lets no page but your app's own through to the devtools.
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

The tests build the package and run it with a small app in a real Electron. On a machine without a display, run `xvfb-run pnpm test`. `pnpm demo` opens the small app. Tested on Windows, Linux and macOS with Electron 45.8.2, Effect 4.2.2 and Vite 8.4.

## License

MIT
