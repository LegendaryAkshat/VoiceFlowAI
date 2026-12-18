import { expect, test, type Page } from "@playwright/test";

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });

test.beforeEach(async ({ page }) => {
  await page.goto("./");
  await expect(button(page, "Start voice call")).toBeVisible({
    timeout: 45000,
  });
});

test("a failed native call switches to real English recognition and playback, then listens again", async ({
  page,
}) => {
  test.setTimeout(140000);
  await page.evaluate(() => {
    // Exercise the no-speech error followed by end that Chrome emits on failure.
    class Silent {
      onerror?: (event: { error: string }) => void;
      onend?: () => void;
      start() {
        queueMicrotask(() => {
          this.onerror?.({ error: "no-speech" });
          this.onend?.();
        });
      }
      abort() {}
    }
    Object.defineProperty(window, "SpeechRecognition", { value: Silent });
    Object.defineProperty(window, "speechSynthesis", {
      value: {
        speak: (u: SpeechSynthesisUtterance) =>
          queueMicrotask(() => u.dispatchEvent(new Event("error"))),
        cancel: () => {},
      },
    });

    let mic: AudioContext;
    let plays = 0;
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      if (
        this.context !== mic &&
        this.buffer &&
        this.buffer.duration > 0.5 &&
        this.buffer.getChannelData(0).some((v) => Math.abs(v) > 0.01)
      ) {
        document.body.dataset.plays = String(++plays);
      }
      start.apply(this, args);
    };
    // Use a Web Audio stream instead of a physical microphone. The worklet,
    // speech workers, support engine, and speaker run normally.
    navigator.mediaDevices.getUserMedia = async () => {
      mic = new AudioContext();
      await mic.resume();
      const destination = mic.createMediaStreamDestination();
      const track = destination.stream.getAudioTracks()[0];
      const stop = track.stop.bind(track);
      track.stop = () => {
        stop();
        document.body.dataset.mic = track.readyState;
        void mic.close();
      };
      window.addEventListener("test-speak", () => {
        const worker = new Worker("./speech/pico.js", { type: "module" });
        worker.onmessage = ({ data }) => {
          worker.terminate();
          const node = mic.createBufferSource();
          node.buffer = mic.createBuffer(1, data.length, 16000);
          node.buffer.getChannelData(0).set(data);
          node.connect(destination);
          node.start(mic.currentTime + 0.35);
        };
        worker.postMessage("Track my order.");
      });
      return destination.stream;
    };
  });
  await button(page, "Start voice call").click();
  const state = page.locator(".call b");
  const body = page.locator("body");
  await expect(state).toHaveText("Listening on device", { timeout: 105000 });
  await expect(body).toHaveAttribute("data-plays", "1");
  await page.evaluate(() => window.dispatchEvent(new Event("test-speak")));
  await expect(page.locator(".customer .bubble")).toContainText(/order/i);
  await expect(button(page, "#1042")).toBeVisible();
  await expect(body).toHaveAttribute("data-plays", "2");
  await expect(state).toHaveText("Listening on device", { timeout: 30000 });
  await expect(page.locator(".customer .bubble")).toHaveCount(1);
  await button(page, "#1042").click();
  await expect(page.locator(".bubble").last()).toContainText("In transit");
  await expect(body).toHaveAttribute("data-plays", "3");
  await button(page, "End call").click();
  await expect(body).toHaveAttribute("data-mic", "ended");
  await expect(state).toHaveCount(0);
});

test("microphone denial leaves chat and play/stop controls available", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.evaluate(() => {
    Object.defineProperty(window, "SpeechRecognition", { value: undefined });
    Object.defineProperty(window, "webkitSpeechRecognition", {
      value: undefined,
    });
    Object.defineProperty(window, "speechSynthesis", { value: undefined });
    navigator.mediaDevices.getUserMedia = async () => {
      throw new DOMException("Permission denied", "NotAllowedError");
    };
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      document.body.dataset.playing = String(this.buffer?.length);
      start.apply(this, args);
    };
  });
  await button(page, "Use microphone").click();
  await expect(page.locator(".warning[role=alert]")).toContainText(
    "Allow microphone access",
    { timeout: 35000 },
  );
  await expect(page.locator(".call")).toHaveCount(0);
  await button(page, "Track an order").click();
  await page.evaluate(() => delete document.body.dataset.playing);
  await button(page, "Play reply").click();
  await expect(page.locator("body")).toHaveAttribute(
    "data-playing",
    /^\d{5,}$/,
  );
  await button(page, "Stop playback").click();
  await expect(button(page, "Play reply")).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(360);
});
