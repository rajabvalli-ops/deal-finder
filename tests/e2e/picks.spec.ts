import { expect, test } from "@playwright/test";
import { seedReferenceData, signInAs } from "./helpers";

// "Spotted on Amazon": an editor links to an Amazon product with the Associates tag and no
// price. Amazon itself is never called; only the /go redirect is checked.

test("an editor spots an Amazon product; visitors see it without a price and link out tagged", async ({
  page,
  browser,
  request,
}) => {
  seedReferenceData();
  const title = `Spotted air fryer ${Date.now()}`;
  await signInAs(page, "EDITOR");
  await page.goto("/admin/picks");
  await expect(page.getByRole("heading", { level: 1, name: "Spotted on Amazon" })).toBeVisible();

  await page
    .getByLabel("Amazon product link or ASIN")
    .fill("https://www.amazon.co.uk/x/dp/B0E2EPICK1");
  await page.getByLabel("Title").fill(`${title} £39`);
  await page.getByRole("button", { name: "Add pick" }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "Leave prices and discounts" }),
  ).toBeVisible();

  await page
    .getByLabel("Amazon product link or ASIN")
    .fill("https://www.amazon.co.uk/x/dp/B0E2EPICK1");
  await page.getByLabel("Title").fill(title);
  await page.getByLabel(/Why it's worth a look/).fill("Lightning deal right now");
  await page.getByRole("button", { name: "Add pick" }).click();
  await expect(page.getByRole("status")).toHaveText("Created.");
  const row = page.getByRole("row").filter({ hasText: title });
  await expect(row).toContainText("Live");
  await expect(row.getByRole("link", { name: "Tweet this" })).toHaveAttribute(
    "href",
    /^https:\/\/x\.com\/intent\/post\?text=.*SPOTTED%20ON%20AMAZON/,
  );

  // A visitor's own browser: the editor's has already cached the menu's pages.
  const visitor = await (await browser.newContext()).newPage();
  await visitor.goto("/");
  await expect(
    visitor.getByRole("navigation").getByRole("link", { name: "Spotted" }).first(),
  ).toHaveAttribute("href", "/spotted");
  await visitor.getByRole("navigation").getByRole("link", { name: "Spotted" }).first().click();
  await expect(
    visitor.getByRole("heading", { level: 1, name: "🔎 Spotted on Amazon" }),
  ).toBeVisible();
  const card = visitor.getByRole("article").filter({ hasText: title });
  await expect(card).toContainText("Lightning deal right now");
  await expect(card).not.toContainText("£");
  const link = card.getByRole("link", { name: /See today's price at Amazon UK/ });
  await expect(link).toHaveAttribute("rel", "sponsored nofollow noopener");
  const href = await link.getAttribute("href");
  expect(href).toMatch(/^\/go\/[A-Za-z0-9]+\?p=pick$/);

  const response = await request.get(href!, { maxRedirects: 0 });
  expect(response.status()).toBe(302);
  expect(response.headers()["location"]).toBe(
    "https://www.amazon.co.uk/dp/B0E2EPICK1?tag=e2etest-21",
  );

  // Hidden: gone from the page and the link stops working.
  await page.goto("/admin/picks");
  await page
    .getByRole("row")
    .filter({ hasText: title })
    .getByRole("button", { name: "Hide" })
    .click();
  await expect(page.getByRole("status")).toHaveText("Changes saved.");
  await page.goto("/spotted");
  await expect(page.getByRole("article").filter({ hasText: title })).toHaveCount(0);
  expect((await request.get(href!, { maxRedirects: 0 })).status()).toBe(404);
});
