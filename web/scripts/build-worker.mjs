// Extract the schema and catalog from an empty Python desk once at build time.
// Nothing here opens a developer's local database or inherits provider settings.
import { readFileSync, statSync } from "node:fs";
import { resolve, sep } from "node:path";
import { build } from "esbuild";
import { loadPyodide } from "pyodide";

const base = resolve("out/runtime") + sep;
const py = await loadPyodide({
  indexURL: base,
  packages: ["sqlalchemy", "tzdata"],
});
py.unpackArchive(new Uint8Array(readFileSync(base + "voiceflow.zip")), "zip");
const seed = py.runPython(`
import json
from voiceflow.browser import BrowserDesk
from voiceflow.actions import ORDER_TEMPLATES, SERVICE_TIMES
from voiceflow.agent import SUGGESTIONS
from voiceflow.knowledge import PRODUCTS, STOP

desk = BrowserDesk(":memory:")
with desk.store.engine.connect() as db:
    schema = list(db.exec_driver_sql(
        "SELECT sql FROM sqlite_master WHERE type IN ('table','index') AND sql IS NOT NULL ORDER BY type DESC"
    ).scalars())
    articles = [dict(row) for row in db.exec_driver_sql(
        "SELECT slug, title, body, keywords, embedding FROM articles"
    ).mappings()]
    for article in articles:
        article["embedding"] = json.loads(article["embedding"])
json.dumps(dict(schema=schema, articles=articles, products=PRODUCTS,
                stop=sorted(STOP), suggestions=SUGGESTIONS,
                orders=ORDER_TEMPLATES, times=SERVICE_TIMES))
`);

const common = {
  bundle: true,
  platform: "browser",
  format: "iife",
  target: "es2020",
  outdir: base,
};
await build({ ...common, entryPoints: ["demo/worker.js"] });
await build({
  ...common,
  entryPoints: ["demo/quick.ts"],
  minify: true,
  define: { __SEED__: seed },
  // Embed SQLite in the worker to avoid another network round trip.
  banner: {
    js:
      readFileSync("node_modules/sql.js/dist/sql-wasm-inline.js", "utf8") +
      "\n;",
  },
});
const size = statSync(base + "quick.js").size;
console.log("Default worker including SQLite:", size, "bytes");
if (size > 1_100_000)
  throw new Error("Demo worker exceeds the cold-start budget");
