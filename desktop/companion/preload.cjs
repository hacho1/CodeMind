const { contextBridge, ipcRenderer } = require("electron");

if (process.isMainFrame) {
  contextBridge.exposeInMainWorld("mindy", {
    state: () => ipcRenderer.invoke("codemind:mindy:state"),
    open: () => ipcRenderer.invoke("codemind:mindy:open"),
    menu: () => ipcRenderer.invoke("codemind:mindy:menu"),
    subscribe: (callback) => ipcRenderer.on("codemind:mindy:status", (_event, state) => callback(state)),
  });
}
