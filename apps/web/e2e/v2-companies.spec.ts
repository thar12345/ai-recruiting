import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";

const v2 = englishMessages.V2.Companies;
const product = englishMessages.Product.Companies;
const create = product.create;

function cards(page: Page): Locator {
  return page.getByRole("article");
}

function newCompanyButton(page: Page): Locator {
  return page.getByRole("button", { name: create.trigger });
}

async function openModal(page: Page): Promise<Locator> {
  await newCompanyButton(page).click();
  const dialog = page.getByRole("dialog", { name: create.title });
  await expect(dialog).toBeVisible();

  return dialog;
}

async function fillForm(dialog: Locator, name: string, domain: string) {
  await dialog.getByRole("textbox", { name: create.name }).fill(name);
  await dialog.getByRole("textbox", { name: create.domain }).fill(domain);
}

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => ({
    client: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));

  expect(overflow.scroll).toBeLessThanOrEqual(overflow.client);
}

test.describe("v2 companies on desktop", () => {
  test.use({ viewport: { height: 900, width: 1_440 } });

  test("v2 companies lays three active cards in a row and Harbor dashed below", async ({
    page,
  }) => {
    const response = await page.goto("/v2/companies");
    expect(response?.status()).toBe(200);
    await expect(page).toHaveTitle(v2.documentTitle);
    await expect(
      page.getByRole("heading", { level: 1, name: v2.title }),
    ).toBeVisible();

    await expect(cards(page)).toHaveCount(4);
    const boxes = await Promise.all(
      [0, 1, 2, 3].map((index) => cards(page).nth(index).boundingBox()),
    );
    expect(boxes[0]?.y).toBe(boxes[1]?.y);
    expect(boxes[1]?.y).toBe(boxes[2]?.y);
    expect(boxes[3]?.y).toBeGreaterThan(
      (boxes[0]?.y ?? 0) + (boxes[0]?.height ?? 0),
    );
    await expect(cards(page).nth(3).locator("> *").first()).toHaveCSS(
      "border-top-style",
      "dashed",
    );
    await expect(
      cards(page).nth(0).getByRole("heading", { level: 2 }),
    ).toHaveCSS("font-family", /Fraunces/iu);
  });

  test("v2 companies opens Sourcing for a company from its name", async ({
    page,
  }) => {
    await page.goto("/v2/companies");

    await cards(page).nth(0).getByRole("link", { name: "String" }).click();

    await expect(page).toHaveURL("/v2/sourcing?company=string");
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: englishMessages.V2.Sourcing.title,
      }),
    ).toBeVisible();
  });

  test("v2 companies filters by name or domain and says when nothing matches", async ({
    page,
  }) => {
    await page.goto("/v2/companies");
    const search = page.getByRole("searchbox", { name: v2.search.label });

    await search.fill("north");
    await expect(cards(page)).toHaveCount(1);
    await expect(cards(page).first()).toContainText("Northwind");

    await search.fill("lumen.example");
    await expect(cards(page)).toHaveCount(1);
    await expect(cards(page).first()).toContainText("Lumen");

    await search.fill("zzz");
    await expect(cards(page)).toHaveCount(0);
    await expect(page.getByText(v2.search.noResults.title)).toBeVisible();
  });

  test("v2 companies keeps focus in the dialog and returns it on Escape", async ({
    page,
  }) => {
    await page.goto("/v2/companies");
    const dialog = await openModal(page);

    for (let step = 0; step < 8; step += 1) {
      await page.keyboard.press("Tab");
      // Base UI's focus guards hold focus for a frame before sending it back in.
      await expect
        .poll(
          () =>
            page.evaluate(
              () => document.activeElement?.closest('[role="dialog"]') != null,
            ),
          { message: `Tab ${step + 1}` },
        )
        .toBe(true);
    }

    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(newCompanyButton(page)).toBeFocused();
  });

  test("v2 companies creates a company in the browser only", async ({
    page,
  }) => {
    await page.goto("/v2/companies");
    const dialog = await openModal(page);

    await dialog.getByRole("button", { name: create.submit }).click();
    await expect(dialog.getByRole("alert")).toHaveText(create.errors.invalid);
    await expect(
      dialog.getByRole("textbox", { name: create.name }),
    ).toBeFocused();
    await expect(
      dialog.getByRole("textbox", { name: create.name }),
    ).toHaveAttribute("aria-invalid", "true");

    await fillForm(dialog, "Ridgeway", "ridgeway.example");
    await expect(dialog.getByRole("alert")).toHaveCount(0);
    await dialog.getByRole("button", { name: create.submit }).click();
    await expect(
      dialog.getByRole("button", { name: create.pending }),
    ).toBeVisible();

    await expect(dialog).toBeHidden();
    await expect(page.getByRole("status")).toContainText(
      v2.create.toast.replace("{name}", "Ridgeway"),
    );
    await expect(cards(page)).toHaveCount(5);
    await expect(cards(page).first()).toContainText("Ridgeway");
    await expect(cards(page).first()).toContainText("ridgeway.example");
    await expect(cards(page).first().getByRole("link")).toHaveCount(0);
    await expect(newCompanyButton(page)).toBeFocused();

    await page.reload();
    await expect(cards(page)).toHaveCount(4);
  });

  test("v2 companies shows the duplicate and unavailable errors and keeps the form", async ({
    page,
  }) => {
    await page.goto("/v2/companies");
    const dialog = await openModal(page);

    await fillForm(dialog, "String", "");
    await dialog.getByRole("button", { name: create.submit }).click();
    await expect(dialog.getByRole("alert")).toHaveText(create.errors.duplicate);
    await expect(dialog).toBeVisible();

    await fillForm(dialog, "Ridgeway", "unavailable.example");
    await expect(dialog.getByRole("alert")).toHaveCount(0);
    await dialog.getByRole("button", { name: create.submit }).click();
    await expect(dialog.getByRole("alert")).toHaveText(
      create.errors.unavailable,
    );
    await expect(dialog).toBeVisible();
    // The page behind a modal is hidden from the role tree.
    await expect(
      page.getByRole("article", { includeHidden: true }),
    ).toHaveCount(4);
  });

  test("v2 companies reaches the empty and unavailable states from the address", async ({
    page,
  }) => {
    await page.goto("/v2/companies?state=empty");
    await expect(page.getByText(product.empty.title)).toBeVisible();
    await expect(page.getByText(product.empty.description)).toBeVisible();
    await expect(cards(page)).toHaveCount(0);
    await expect(newCompanyButton(page)).toBeEnabled();

    await page.goto("/v2/companies?state=unavailable");
    await expect(page.getByText(product.unavailable.title)).toBeVisible();
    await expect(page.getByText(product.unavailable.description)).toBeVisible();
    await expect(cards(page)).toHaveCount(0);
    await expect(newCompanyButton(page)).toBeEnabled();
  });
});

test.describe("v2 companies on a phone", () => {
  test.use({ viewport: { height: 844, width: 390 } });

  test("v2 companies stacks the cards and fits the dialog in the screen", async ({
    page,
  }) => {
    await page.goto("/v2/companies");
    await expect(cards(page)).toHaveCount(4);

    const boxes = await Promise.all(
      [0, 1, 2, 3].map((index) => cards(page).nth(index).boundingBox()),
    );
    for (const box of boxes) expect(box?.x).toBe(boxes[0]?.x);
    await expectNoHorizontalOverflow(page);

    const dialog = await openModal(page);
    const box = await dialog.boundingBox();
    expect(box?.x).toBeGreaterThanOrEqual(0);
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(390);
    await expect(
      dialog.getByRole("button", { name: create.submit }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });
});

for (const viewport of [
  { height: 900, label: "1440px", width: 1_440 },
  { height: 844, label: "390px", width: 390 },
] as const) {
  for (const scheme of ["light", "dark"] as const) {
    test.describe(`v2 companies at ${viewport.label} in ${scheme}`, () => {
      test.use({ colorScheme: scheme, viewport });

      test(`v2 companies has no axe violations at ${viewport.label} in ${scheme}`, async ({
        page,
      }, testInfo) => {
        await page.goto("/v2/companies");
        await expect(cards(page)).toHaveCount(4);
        if (scheme === "dark") {
          await expect(page.locator("html")).toHaveClass(/dark/u);
        }

        await expectNoAccessibilityViolations({
          attachmentName: `v2-companies-${viewport.label}-${scheme}-axe-results`,
          page,
          testInfo,
        });
        await testInfo.attach(`v2-companies-${viewport.label}-${scheme}`, {
          body: await page.screenshot({ fullPage: true }),
          contentType: "image/png",
        });

        const dialog = await openModal(page);
        await dialog.getByRole("button", { name: create.submit }).click();
        await expect(dialog.getByRole("alert")).toBeVisible();
        await expectNoAccessibilityViolations({
          attachmentName: `v2-companies-modal-${viewport.label}-${scheme}-axe-results`,
          page,
          testInfo,
        });
        await testInfo.attach(
          `v2-companies-modal-${viewport.label}-${scheme}`,
          {
            body: await page.screenshot(),
            contentType: "image/png",
          },
        );
      });
    });
  }
}
