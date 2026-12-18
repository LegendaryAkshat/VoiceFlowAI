import { test, expect, type Page } from "@playwright/test";
import scenarios from "../../voiceflow/scenarios.json";
import type { Conversation } from "../app/data";

test.beforeEach(({ baseURL }) => {
  test.skip(!baseURL?.includes("/VoiceFlowAI/"), "Pages deployment only");
  test.setTimeout(120000);
});

test("cold startup uses only the small worker and saved turns work across engines", async ({
  page,
}) => {
  const assets = new Set<string>();
  page.context().on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path.includes("/runtime/") || path.includes("/speech/"))
      assets.add(path.split("/").at(-1)!);
  });
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await page.goto("./");
  await button("Track an order").click();
  await expect(button("#1042")).toBeVisible();
  expect([...assets]).toEqual(["quick.js"]);
  await page.goto("./?engine=python");
  await expect(page.getByText("Python · WASM")).toBeVisible({ timeout: 60000 });
  await button("#1042").click();
  await expect(page.locator(".bubble").last()).toContainText("NX1042IN");
  await page.goto("./");
  await expect(page.getByText("SQLite · WASM")).toBeVisible();
  await expect(page.locator(".bubble").last()).toContainText("NX1042IN");
  await button("Warranty claim").first().click();
  await expect(page.locator(".bubble").last()).toContainText(
    "still in transit",
  );
});

test("two tabs competing for one slot keep exactly one reservation", async ({
  page,
  context,
}) => {
  const other = await context.newPage();
  await page.goto("./");
  await page.getByRole("button", { name: "Book a visit" }).click();
  await expect(page.locator(".choices button").first()).toBeVisible();
  await other.goto("./");
  await other.getByRole("button", { name: "New session" }).click();
  await other
    .getByRole("main")
    .getByRole("button", { name: "Book a visit" })
    .click();
  const first = page.locator(".choices button").first();
  const second = other.locator(".choices button").first();
  await expect(second).toHaveText((await first.textContent())!);
  await Promise.all([first.click(), second.click()]);
  await Promise.all(
    [page, other].map((p) =>
      p.getByRole("button", { name: "Confirm booking" }).click(),
    ),
  );
  await expect
    .poll(async () =>
      Promise.all(
        [page, other].map((p) => p.locator(".bubble").last().innerText()),
      ).then((t) => t.join(" ")),
    )
    .toMatch(
      /confirmed for.*no longer available|no longer available.*confirmed for/s,
    );
  await other.close();
});

// Exercise the actual published workers without UI polling. Each page has
// separate origin storage, so neither run influences the other's calendar.
async function run(page: Page, script: string) {
  await page.goto("./icon.svg");
  return page.evaluate(
    async ({ script, scenarios }) => {
      const worker = new Worker("./runtime/" + script);
      function request<T>(path: string, secret?: string, body?: object) {
        return new Promise<T>((resolve, reject) => {
          worker.onerror = (e) => reject(new Error(e.message));
          worker.onmessage = ({ data }) =>
            data.fatal || data.error
              ? reject(new Error(data.error || "Worker failed"))
              : resolve(data.result);
          worker.postMessage({
            id: crypto.randomUUID(),
            payload: { path, secret, body },
          });
        });
      }
      try {
        const reports = [];
        for (const turns of Object.values(scenarios)) {
          const { id, secret } = await request<{ id: string; secret: string }>(
            "threads",
            undefined,
            {},
          );
          const path = "threads/" + id + "/messages";
          for (const [text, intent, fact] of turns) {
            const body = { text, request_id: crypto.randomUUID() };
            const snapshot = await request<Conversation>(path, secret, body);
            const reply = snapshot.messages.at(-1)!;
            if (reply.details.intent !== intent || !reply.text.includes(fact))
              throw new Error(text + " → " + reply.text);
            if (intent === "confirm_claim" || intent === "confirm_booking") {
              const repeated = await request<Conversation>(path, secret, body);
              if (
                repeated.messages.length !== snapshot.messages.length ||
                repeated.cases.length !== 1
              )
                throw new Error("Retry duplicated a transaction");
            }
            reports.push({
              text: reply.text,
              details: { ...reply.details, latency_ms: 0 },
              status: snapshot.status,
              cases: snapshot.cases.map((c) => [c.kind, c.subject, c.status]),
              events: snapshot.events.map((e) => [
                e.actor,
                e.action,
                e.data.tool,
              ]),
            });
          }
        }
        // References are random and intentionally unique for each session.
        return JSON.stringify(reports).replace(
          /\b([AWH])-[0-9A-F]{8}\b/g,
          "$1-ID",
        );
      } finally {
        worker.terminate();
      }
    },
    { script, scenarios },
  );
}

test("browser replies, choices, sources, side effects and routes match Python on the server evaluation set", async ({
  browser,
  page,
  baseURL,
}) => {
  const other = await browser.newPage({ baseURL });
  try {
    const [quick, python] = await Promise.all([
      run(page, "quick.js"),
      run(other, "worker.js"),
    ]);
    expect(JSON.parse(quick)).toEqual(JSON.parse(python));
  } finally {
    await other.close();
  }
});
