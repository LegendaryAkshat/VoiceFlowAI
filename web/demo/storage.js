// Both runtimes own the same database. Read the latest snapshot inside the
// writer lock so changes made in another tab are visible before each turn.
async function openDatabase() {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("voiceflow.pages.v1", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("sqlite");
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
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

export function serve(initialize) {
  let runtime;
  let version;
  let queue = Promise.resolve();
  let desk;
  async function execute([openDesk, db], payload) {
    const record = await snapshot(db);
    if (!desk || record?.version !== version) {
      desk?.close();
      desk = openDesk(record?.bytes);
      version = record?.version;
    }
    const answer = await desk.request(payload);
    if (payload.body && !answer.error) {
      const next = { version: crypto.randomUUID(), bytes: desk.export() };
      await snapshot(db, next);
      version = next.version;
    }
    return answer;
  }
  self.onmessage = ({ data: { id, payload } }) => {
    queue = queue.then(async () => {
      try {
        const loaded = await (runtime ??= Promise.all([
          initialize(),
          openDatabase(),
        ]));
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
}
