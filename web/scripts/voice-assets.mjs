// Self-host both fallbacks. No speech assets are needed to open the studio.
import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { createGzip } from "node:zlib";
import { unzipSync } from "fflate";
import tar from "tar-stream";

const cache = process.env.VOICE_ASSET_CACHE || "node_modules/.cache/voiceflow";
const out = "public/speech";
await Promise.all([cache, out].map((dir) => mkdir(dir, { recursive: true })));

async function verified(url, expected) {
  const file = join(cache, new URL(url).pathname.split("/").pop());
  const valid = (data) =>
    data && createHash("sha256").update(data).digest("hex") === expected;
  const saved = await readFile(file).catch(() => null);
  if (valid(saved)) return saved;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const response = await fetch(url, {
        signal: AbortSignal.timeout(120000),
      });
      if (!response.ok) throw new Error(url + " returned " + response.status);
      const bytes = Buffer.from(await response.arrayBuffer());
      if (!valid(bytes)) throw new Error("Checksum mismatch for " + url);
      await writeFile(file, bytes);
      return bytes;
    } catch (error) {
      if (attempt === 3) throw error;
      await new Promise((resolve) => setTimeout(resolve, attempt * 1000));
    }
  }
}

const lang =
  "https://raw.githubusercontent.com/naggety/picotts/21089d223e177ba3cb7e385db8613a093dff74b5/pico/lang/";
const [zip, ta, sg] = await Promise.all([
  verified(
    "https://alphacephei.com/vosk/models/vosk-model-small-en-us-0.15.zip",
    "30f26242c4eb449f948e42cb302dd7a686cb29a3423a8367f99ff41780942498",
  ),
  verified(
    lang + "en-US_ta.bin",
    "3a2a4d23de2a44dbbff50f69dcb9486be53b6d0a871d77cdc35f45c3e25e82aa",
  ),
  verified(
    lang + "en-US_lh0_sg.bin",
    "d6946526696d9eb085f7b23b1fbdf7a9986caca658b645e9eb73c6514fd4789d",
  ),
]);
await writeFile(join(out, "en-US_ta.bin"), ta);
await writeFile(join(out, "en-US_lh0_sg.bin"), sg);
for (const [dir, files] of [
  [
    "node_modules/@echogarden/svoxpico-wasm",
    ["svoxpico.js", "svoxpico.wasm", "LICENSE"],
  ],
  [
    "node_modules/@lichess-org/vosk-browser/dist",
    ["vosk.worker.js", "vosk.wasm"],
  ],
  ["speech", ["pico.js", "capture.js", "NOTICE.txt"]],
]) {
  for (const file of files) await copyFile(join(dir, file), join(out, file));
}
// Vosk strips the archive's first directory and caches the extracted model in IndexedDB.
const pack = tar.pack();
const done = pipeline(
  pack,
  createGzip(),
  createWriteStream(join(out, "english-0.15.tar.gz")),
);
for (const [name, bytes] of Object.entries(unzipSync(zip))) {
  if (name.endsWith("/")) continue;
  pack.entry(
    { name, size: bytes.length, mtime: new Date(0) },
    Buffer.from(bytes),
  );
}
pack.finalize();
await done;
console.log("Verified and packaged English speech assets");
