// Run the same cold navigation and real two-turn lookup before and after deployment.
import { chromium } from "playwright";

const url = process.env.TEST_ORIGIN || "http://127.0.0.1:4173/VoiceFlowAI/";
const rounds = Number(process.argv[2] || 3);
if (!Number.isSafeInteger(rounds) || rounds < 1 || rounds % 2 === 0)
  throw new Error("Use a positive odd number of runs");
const browser = await chromium.launch({
  channel: process.env.PW_CHANNEL || undefined,
});
const results = [];
try {
  for (let i = 0; i < rounds; i++) {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
    });
    page.setDefaultTimeout(60000);
    page.on("pageerror", (err) => console.error(err.message));
    await page.goto(url, { waitUntil: "commit" });
    const button = (name) => page.getByRole("button", { name, exact: true });
    await button("Track an order").waitFor();
    const now = () => page.evaluate(() => Math.round(performance.now()));
    const readyMs = await now();
    await button("Track an order").click();
    await button("#1042").waitFor();
    const firstReplyMs = await now();
    await button("#1042").click();
    await page
      .getByText(/In transit.*NX1042IN/)
      .first()
      .waitFor();
    const lookupMs = await now();
    const firstPaintMs = await page.evaluate(() =>
      Math.round(
        performance.getEntriesByName("first-contentful-paint")[0]?.startTime ||
          0,
      ),
    );
    const row = { firstPaintMs, readyMs, firstReplyMs, lookupMs };
    results.push(row);
    console.log(JSON.stringify(row));
    await page.close();
  }
  if (results.length) {
    console.log(
      "Median",
      Object.fromEntries(
        Object.keys(results[0]).map((k) => [
          k,
          results.map((r) => r[k]).sort((a, b) => a - b)[
            Math.floor(results.length / 2)
          ],
        ]),
      ),
    );
  }
} finally {
  await browser.close();
}
