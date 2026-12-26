"use strict";
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("demo", {
  processes: () => ipcRenderer.invoke("processes"),
  exit: (code) => ipcRenderer.invoke("exit", code),
});
