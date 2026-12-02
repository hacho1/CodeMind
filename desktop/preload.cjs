const { contextBridge, ipcRenderer } = require("electron");

if (process.isMainFrame) {
  contextBridge.exposeInMainWorld("codeMind", {
    request: async (method, input = {}) => {
      const reply = await ipcRenderer.invoke("codemind:request", method, input);
      if (reply.error) throw new Error(reply.error);
      return reply.value;
    },
    subscribe: (callback) => ipcRenderer.on("codemind:state", (_event, state) => callback(state)),
    onCompanionOpen: (callback) => ipcRenderer.on("codemind:companion-open", (_event, route) => callback(route)),
  });
}
