// The entire demo runs off the UI thread, with no network API or credentials.
importScripts("./pyodide.js");

const dbFile = "/home/pyodide/support.db";
let version;
let desk;
let runtime;

async function initialize() {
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
  const db = await new Promise((resolve, reject) => {
    const open = indexedDB.open("voiceflow.pages.v1", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("sqlite");
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  return { py, db };
}

async function snapshot(db, next) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction("sqlite", next ? "readwrite" : "readonly");
    const store = tx.objectStore("sqlite");
    const op = next ? store.put(next, "main") : store.get("main");
    tx.oncomplete = () => resolve(op.result);
    tx.onabort = () => reject(tx.error);
  });
}

async function execute({ py, db }, payload) {
  // Another tab may have just committed a specialist reply or booked a slot.
  const record = await snapshot(db);
  if (!desk || record?.version !== version) {
    if (desk) {
      py.runPython("desk.store.engine.dispose()");
      desk.destroy();
    }
    if (record) py.FS.writeFile(dbFile, record.bytes);
    py.runPython("desk = BrowserDesk('/home/pyodide/support.db')");
    desk = py.globals.get("desk");
    version = record?.version;
  }
  const answer = JSON.parse(await desk.request(JSON.stringify(payload)));
  if (payload.body && !answer.error) {
    const next = {
      version: crypto.randomUUID(),
      bytes: py.FS.readFile(dbFile),
    };
    await snapshot(db, next);
    version = next.version;
  }
  return answer;
}

let queue = Promise.resolve();
self.onmessage = ({ data: { id, payload } }) => {
  queue = queue.then(async () => {
    try {
      const loaded = await (runtime ??= initialize());
      const task = () => execute(loaded, payload);
      const answer = navigator.locks
        ? await navigator.locks.request("voiceflow.pages.writer", task)
        : await task();
      self.postMessage({ id, ...answer });
    } catch (error) {
      console.error("VoiceFlow demo", error);
      self.postMessage({ id, fatal: true });
    }
  });
};
