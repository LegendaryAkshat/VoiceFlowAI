import { serve } from "./storage.js";
importScripts("./pyodide.js");
const dbFile = "/home/pyodide/support.db";

serve(async () => {
  const archive = fetch("./voiceflow.zip").then((response) => {
    if (!response.ok) throw new Error("Python bundle unavailable");
    return response.arrayBuffer();
  });
  const py = await loadPyodide({
    indexURL: new URL("./", self.location.href).href,
    packages: ["sqlalchemy", "tzdata"],
  });
  py.unpackArchive(await archive, "zip");
  py.runPython("from voiceflow.browser import BrowserDesk");

  return (bytes) => {
    if (bytes) py.FS.writeFile(dbFile, bytes);
    py.runPython("desk = BrowserDesk('/home/pyodide/support.db')");
    const desk = py.globals.get("desk");
    return {
      async request(payload) {
        return JSON.parse(await desk.request(JSON.stringify(payload)));
      },
      export: () => py.FS.readFile(dbFile),
      close() {
        py.runPython("desk.store.engine.dispose()");
        desk.destroy();
      },
    };
  };
});
