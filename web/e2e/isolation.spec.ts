import { expect, test } from "@playwright/test";

test("public operator queues are private to each browser profile", async ({
  page,
  browser,
  baseURL,
}) => {
  test.skip(!baseURL?.includes("/VoiceFlowAI/"), "Pages deployment only");
  test.setTimeout(120000);
  const other = await browser.newPage({ baseURL });
  const network: string[] = [];
  for (const p of [page, other]) {
    p.on("request", (r) => {
      if (r.method() !== "GET" || new URL(r.url()).pathname.startsWith("/api/"))
        network.push(r.url());
    });
  }
  try {
    await page.goto("./");
    await page
      .getByRole("button", { name: "Talk to a human" })
      .click({ timeout: 45000 });
    await expect(page.locator(".bubble").last()).toContainText("specialist");
    await page.getByRole("button", { name: "Open desk" }).click();
    await expect(page.locator(".ticket")).toHaveCount(1);
    await other.goto("./");
    await other
      .getByRole("button", { name: "Operator desk" })
      .click({ timeout: 45000 });
    await expect(other.locator(".stats")).toContainText("conversations");
    await expect(other.locator(".ticket")).toHaveCount(0);
    await expect(other.getByText("No requests here.")).toBeVisible();
    expect(network).toEqual([]);
  } finally {
    await other.close();
  }
});
