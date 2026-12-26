// The same app with an ESM main process.
import { join } from "node:path";
import { app, BrowserWindow, ipcMain, net, protocol, session } from "electron";
import { run, scheme } from "./app.cjs";

app.setPath("userData", join(import.meta.dirname, ".data"));
protocol.registerSchemesAsPrivileged([{ scheme, privileges: { standard: true, secure: true } }]);
run({ app, BrowserWindow, ipcMain, net, protocol, session });
