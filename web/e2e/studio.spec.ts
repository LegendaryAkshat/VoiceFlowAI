import { expect, test, type Page } from "@playwright/test";

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
async function say(page: Page, q: string) {
  const field = page.getByRole("textbox", { name: "Message", exact: true });
  await field.fill(q);
  await field.press("Enter");
}
async function shot(page: Page, name: string) {
  if (process.env.PORTFOLIO_SHOTS)
    await page.screenshot({
      path: "../docs/" + name + ".png",
      animations: "disabled",
    });
}

test.beforeEach(async ({ page }) => {
  await page.goto("./");
  await expect(page.getByText("How can I help you?")).toBeVisible({
    timeout: 45000,
  });
});

test("desktop catalog, order status, activity and persistent sessions", async ({
  page,
}) => {
  await page.evaluate(() => document.fonts.ready);
  await shot(page, "studio");
  await button(page, "Explore products").click();
  await expect(page.locator(".sources")).toContainText("Arc Pro");
  await say(page, "Track order 1042");
  await expect(page.locator(".bubble").last()).toContainText("In transit");
  await page.getByRole("button", { name: /Activity/ }).click();
  await expect(page.getByText("tool · track_order")).toBeVisible();
  await shot(page, "conversation");
  await button(page, "New session").click();
  await expect(page.getByText("How can I help you?")).toBeVisible();
  await button(page, "Browse products").click();
  await expect(page.locator(".bubble").last()).toContainText("In transit");
  await page.reload();
  await expect(page.locator(".bubble").last()).toContainText("In transit");
});

test("customer claim and specialist approval", async ({ page }) => {
  await button(page, "Warranty claim").click();
  await button(page, "#1038").click();
  await button(page, "The left earbud stopped working").click();
  await button(page, "Confirm claim").click();
  await expect(page.locator(".bubble").last()).toContainText(
    "pending specialist review",
  );
  const ref = (await page.locator(".bubble").last().innerText()).split(" ")[2];
  await button(page, "Operator desk").click();
  await page.locator(".ticket").filter({ hasText: ref }).click();
  await expect(button(page, "Approve")).toBeVisible();
  await shot(page, "operator");
  await button(page, "Approve").click();
  await expect(page.locator(".caseTitle")).toContainText("approved");
  await button(page, "Support studio").click();
  await expect(page.locator(".bubble").last()).toContainText("approved");
});

test("service booking, reschedule and cancellation", async ({ page }) => {
  await button(page, "Book a visit").click();
  await page.locator(".choices button").first().click();
  await button(page, "Confirm booking").click();
  await expect(page.locator(".bubble").last()).toContainText("confirmed");
  await page.locator("nav").getByText("My requests").click();
  await button(page, "Reschedule").click();
  await page.locator(".choices button").nth(1).click();
  await button(page, "Confirm booking").click();
  await expect(page.locator(".bubble").last()).toContainText("confirmed");
  await say(page, "Cancel appointment");
  await button(page, "Confirm cancellation").click();
  await expect(page.locator(".bubble").last()).toContainText("cancelled");
});

test("handoff stops automation until operator replies and resolves", async ({
  page,
}) => {
  await button(page, "Talk to a human").click();
  await expect(page.locator(".bubble").last()).toContainText("specialist");
  const ref = (await page.locator(".bubble").last().innerText()).match(
    /H-[A-F0-9]+/,
  )![0];
  await button(page, "Open desk").click();
  await page.locator(".ticket").filter({ hasText: ref }).click();
  await button(page, "Accept").click();
  await expect(page.locator(".caseTitle")).toContainText("assigned");
  await page.getByLabel("Operator message").fill("I can help.");
  await button(page, "Reply").click();
  await expect(page.locator(".bubble").last()).toContainText("I can help.");
  await button(page, "Resolve").click();
  await expect(page.locator(".caseTitle")).toContainText("resolved");
  await button(page, "Support studio").click();
  await expect(page.locator(".bubble").last()).toContainText("available again");
});

test("mobile navigation, knowledge search and responsive layout", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await expect(button(page, "Track an order")).toBeVisible();
  await shot(page, "mobile");
  expect(
    await page.evaluate(() => document.body.scrollWidth),
  ).toBeLessThanOrEqual(390);
  await button(page, "Open navigation").click();
  await button(page, "Knowledge base").click();
  await page.getByPlaceholder("Search guides").fill("pairing");
  await expect(page.locator("article")).toHaveCount(1);
  await button(page, "Ask Nova").click();
  await expect(page.locator(".bubble").last()).toContainText("Bluetooth");
});

test("browser speech passes a recognized turn to the API and reads the reply", async ({
  page,
}) => {
  await page.evaluate(() => {
    class Speech {
      onresult?: (e: unknown) => void;
      onstart?: () => void;
      onend?: () => void;
      start() {
        this.onstart?.();
        this.onresult?.({
          results: [{ 0: { transcript: "Track order" }, isFinal: false }],
        });
        window.addEventListener(
          "test-finish",
          () => {
            this.onresult?.({
              results: [
                {
                  0: { transcript: "Track order one zero for to" },
                  isFinal: true,
                },
              ],
            });
            this.onend?.();
          },
          { once: true },
        );
      }
      abort() {}
    }
    Object.defineProperty(window, "SpeechRecognition", { value: Speech });
    Object.defineProperty(window, "speechSynthesis", {
      value: {
        speak: (speech: SpeechSynthesisUtterance) => {
          if (speech.text.startsWith("Hi,")) {
            queueMicrotask(() =>
              speech.onend?.(
                new SpeechSynthesisEvent("end", {
                  utterance: speech,
                  elapsedTime: 2,
                }),
              ),
            );
            return;
          }
          document.body.dataset.spoken = speech.text;
        },
        cancel: () => {},
      },
    });
  });
  await button(page, "Start voice call").click();
  await expect(page.locator(".heard")).toHaveText("Track order");
  await expect(page.locator(".bubble")).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event("test-finish")));
  await expect(page.locator(".customer .bubble")).toHaveText(
    "Track order 1042",
  );
  await expect(page.locator("body")).toHaveAttribute(
    "data-spoken",
    /In transit/,
  );
  await button(page, "End call").click();
  await expect(page.locator(".call")).toHaveCount(0);
});
