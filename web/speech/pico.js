// SVOX Pico runs off the UI thread. Only generated 16 kHz PCM leaves this worker.
import SvoxPico from "./svoxpico.js";

function check(code) {
  if (code !== 0) throw new Error("Pico status " + code);
}

async function init() {
  const [p, ...files] = await Promise.all([
    SvoxPico(),
    ...["en-US_ta.bin", "en-US_lh0_sg.bin"].map(async (name) => {
      const response = await fetch("./" + name);
      if (!response.ok) throw new Error("Voice data unavailable");
      return [name, new Uint8Array(await response.arrayBuffer())];
    }),
  ]);
  const memory = 4 * 1024 * 1024;
  const ptr = p._malloc(16);
  const cString = (str) => {
    const bytes = new TextEncoder().encode(str + "\0");
    const address = p._malloc(bytes.length);
    p.HEAPU8.set(bytes, address);
    return address;
  };
  check(p._pico_initialize(p._malloc(memory), memory, ptr));
  const system = p.HEAPU32[ptr / 4];
  const voice = cString("english");
  check(p._pico_createVoiceDefinition(system, voice));
  for (const [name, data] of files) {
    p.FS.writeFile("/" + name, data);
    check(p._pico_loadResource(system, cString("/" + name), ptr + 4));
    const resourceName = p._malloc(200);
    check(
      p._pico_getResourceName(system, p.HEAPU32[ptr / 4 + 1], resourceName),
    );
    check(p._pico_addResourceToVoiceDefinition(system, voice, resourceName));
  }
  check(p._pico_newEngine(system, voice, ptr + 8));
  const engine = p.HEAPU32[ptr / 4 + 2];
  const count = ptr + 12;
  const output = p._malloc(4096);
  return (text) => {
    const bytes = new TextEncoder().encode(text.replace(/[<>]/g, " ") + "\0");
    const input = p._malloc(bytes.length);
    p.HEAPU8.set(bytes, input);
    let offset = 0;
    const chunks = [];
    try {
      while (offset < bytes.length) {
        check(
          p._pico_putTextUtf8(
            engine,
            input + offset,
            bytes.length - offset,
            count,
          ),
        );
        const consumed = p.HEAP16[count / 2];
        if (consumed <= 0) throw new Error("Empty input");
        offset += consumed;
        for (;;) {
          const status = p._pico_getData(
            engine,
            output,
            4096,
            count,
            count + 2,
          );
          const samples = p.HEAP16[count / 2] / 2;
          if (samples > 0)
            chunks.push(p.HEAP16.slice(output / 2, output / 2 + samples));
          if (status === 200) break;
          if (status !== 201) throw new Error("Pico output failed");
        }
      }
      const pcm = new Float32Array(
        chunks.reduce((n, chunk) => n + chunk.length, 0),
      );
      let i = 0;
      for (const chunk of chunks)
        for (const sample of chunk) pcm[i++] = sample / 32768;
      if (!pcm.length) throw new Error("No speech");
      return pcm;
    } finally {
      p._free(input);
    }
  };
}
let synth;
self.onmessage = async ({ data }) => {
  try {
    const render = await (synth ??= init());
    const pcm = render(data);
    self.postMessage(pcm, [pcm.buffer]);
  } catch (error) {
    console.error("Voice playback", error);
    self.postMessage(null);
  }
};
