import type { InitSqlJsStatic } from "sql.js";
import { turn } from "./agent";
import { Customer, Desk, DeskError, digest } from "./desk";
import { serve } from "./storage.js";

declare const initSqlJs: InitSqlJsStatic;
type Payload = { path: string; secret?: string; body?: Record<string, string> };

function dispatch(desk: Desk, { path, secret = "", body }: Payload) {
  if (path === "health")
    return {
      status: "ok",
      voice: "browser",
      storage: "sqlite",
      classifier: "local",
      demo_access: true,
      runtime: "sqlite",
    };
  if (path === "catalog")
    return desk.rows("SELECT slug,title,body FROM articles ORDER BY slug");
  if (path === "threads" && body) return desk.start();
  const [group, id, operation] = path.split("/");
  const customer = new Customer(desk, id);
  if (group === "desk") {
    if (secret !== "demo-operator")
      throw new DeskError("Operator access required");
    if (!id) return desk.queue();
    if (operation && body) customer.decide(operation, body.action, body.note);
  } else if (group === "threads" && id) {
    if (customer.thread()?.secret_hash !== digest(secret))
      throw new DeskError(
        "This session is no longer available. Start a new session.",
      );
    if (operation === "messages" && body)
      turn(customer, body.text, body.request_id, body.channel);
  } else throw new DeskError("Unsupported operation");
  return customer.snapshot();
}

// Compile WebAssembly as soon as this file arrives, even before hydration.
const sqlite = initSqlJs();
serve(async () => {
  const SQL = await sqlite;
  return (bytes?: Uint8Array) => {
    const db = new SQL.Database(bytes);
    const desk = new Desk(db);
    return {
      request(payload: Payload) {
        // Export closes and reopens the SQLite connection, resetting its pragmas.
        if (payload.body) db.run("PRAGMA foreign_keys=ON; BEGIN IMMEDIATE");
        try {
          const result = dispatch(desk, payload);
          if (payload.body) db.run("COMMIT");
          return { result };
        } catch (error) {
          if (payload.body) db.run("ROLLBACK");
          if (error instanceof DeskError) return { error: error.message };
          throw error;
        }
      },
      export: () => db.export(),
      close: () => db.close(),
    };
  };
});
