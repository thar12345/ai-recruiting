import { expect, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";

const home = englishMessages.V2.Home;

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => ({
    client: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));

  expect(overflow.scroll).toBeLessThanOrEqual(overflow.client);
}

function card(page: Page, label: string) {
  return page
    .locator('[data-slot="v2-card"]')
    .filter({ has: page.getByText(label, { exact: true }) });
}

test.describe("v2 home on desktop", () => {
  test.use({ viewport: { height: 900, width: 1_440 } });

  test("v2 home shows the counts, the active roles and what is due today", async ({
    page,
  }) => {
    const response = await page.goto("/v2");
    expect(response?.status()).toBe(200);
    await expect(page).toHaveTitle(home.documentTitle);
    await expect(
      page.getByRole("heading", { level: 1, name: home.title }),
    ).toBeVisible();

    const candidates = card(page, home.cards.candidates.label);
    await expect(candidates.getByText("24", { exact: true })).toBeVisible();
    await expect(
      candidates.getByText("14 strong · 7 maybe · 3 second looks"),
    ).toBeVisible();
    await expect(
      candidates.getByRole("link", { name: home.cards.candidates.action }),
    ).toHaveAttribute("href", "/v2/sourcing?view=queue");

    const held = card(page, home.cards.held.label);
    await expect(held.getByText("2", { exact: true })).toBeVisible();
    await expect(
      held.getByRole("link", { name: home.cards.held.action }),
    ).toHaveAttribute("href", "/v2/triage?view=held");

    const decisions = card(page, home.cards.decisions.label);
    await expect(decisions.getByText("1 past its chase date")).toBeVisible();
    await expect(
      decisions.getByRole("link", { name: home.cards.decisions.action }),
    ).toHaveAttribute("href", "/v2/candidates");

    await expect(
      card(page, home.cards.approvals.label).getByRole("link", {
        name: home.cards.approvals.action,
      }),
    ).toHaveAttribute("href", "/v2/outreach");

    const roles = page.getByRole("region", {
      name: home.roles.title,
      exact: true,
    });
    await expect(roles.getByRole("row")).toHaveCount(4);
    await expect(roles.getByText(home.roles.progress.reached)).toBeVisible();

    const due = page.getByRole("region", { name: home.due.title });
    await expect(due.getByRole("listitem")).toHaveCount(4);
    await expect(due.getByText(home.due.overdue)).toBeVisible();
    await expect(
      due.getByText("Founding Engineer · String · 4 business days"),
    ).toBeVisible();
  });

  test("v2 home opens All roles from the active roles card", async ({
    page,
  }) => {
    await page.goto("/v2");
    await page.getByRole("link", { name: home.roles.allRoles }).click();

    await expect(page).toHaveURL("/v2/clients");
  });

  test("v2 home shows zeros and empty lists with ?state=empty", async ({
    page,
  }) => {
    await page.goto("/v2?state=empty");

    for (const label of [
      home.cards.candidates.label,
      home.cards.held.label,
      home.cards.decisions.label,
      home.cards.approvals.label,
    ]) {
      const scoped = card(page, label);
      await expect(scoped.getByText("0", { exact: true })).toBeVisible();
      await expect(scoped.getByRole("link")).toHaveCount(0);
    }
    await expect(page.getByText(home.roles.empty)).toBeVisible();
    await expect(page.getByText(home.due.empty)).toBeVisible();
  });

  test("v2 home keeps skeletons up with ?state=loading", async ({ page }) => {
    await page.goto("/v2?state=loading");

    await expect(
      page.getByRole("heading", { level: 1, name: home.title }),
    ).toBeVisible();
    await expect(page.locator('[aria-busy="true"]')).toHaveCount(6);
    await expect(page.getByText("24", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("table")).toHaveCount(0);
  });

  test("v2 home fails two sections with ?state=error and retries them", async ({
    page,
  }) => {
    await page.goto("/v2?state=error");

    const decisions = card(page, home.cards.decisions.label);
    await expect(decisions.getByRole("alert")).toHaveText(home.status.error);
    await expect(
      card(page, home.cards.candidates.label).getByText("24", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("region", { name: home.roles.title }).getByRole("row"),
    ).toHaveCount(4);

    await decisions.getByRole("button", { name: /Try again/u }).click();
    await expect(
      card(page, home.cards.decisions.label).getByText("3", { exact: true }),
    ).toBeVisible();

    const due = page.getByRole("region", { name: home.due.title });
    await due.getByRole("button", { name: /Try again/u }).click();
    await expect(due.getByRole("listitem")).toHaveCount(4);
  });
});

test.describe("v2 home on a phone", () => {
  test.use({ viewport: { height: 844, width: 390 } });

  test("v2 home stacks the cards without sideways scroll", async ({ page }) => {
    await page.goto("/v2");
    await expect(
      page.getByRole("heading", { level: 1, name: home.title }),
    ).toBeVisible();

    const boxes = await Promise.all(
      [
        home.cards.candidates.label,
        home.cards.held.label,
        home.cards.decisions.label,
        home.cards.approvals.label,
      ].map((label) => card(page, label).boundingBox()),
    );
    for (const [index, box] of boxes.entries()) {
      expect(box).not.toBeNull();
      expect(box?.x).toBe(boxes[0]?.x);
      if (index > 0) {
        expect(box?.y).toBeGreaterThan(boxes[index - 1]?.y ?? 0);
      }
    }
    await expectNoHorizontalOverflow(page);
  });
});

for (const viewport of [
  { height: 900, label: "1440px", width: 1_440 },
  { height: 844, label: "390px", width: 390 },
] as const) {
  for (const scheme of ["light", "dark"] as const) {
    test.describe(`v2 home at ${viewport.label} in ${scheme}`, () => {
      test.use({ colorScheme: scheme, viewport });

      for (const state of ["default", "empty", "loading", "error"] as const) {
        test(`v2 home ${state} has no axe violations at ${viewport.label} in ${scheme}`, async ({
          page,
        }, testInfo) => {
          await page.goto(state === "default" ? "/v2" : `/v2?state=${state}`);
          await expect(
            page.getByRole("heading", { level: 1, name: home.title }),
          ).toBeVisible();
          if (scheme === "dark") {
            await expect(page.locator("html")).toHaveClass(/dark/u);
          }

          await expectNoHorizontalOverflow(page);
          await expectNoAccessibilityViolations({
            attachmentName: `v2-home-${state}-${viewport.label}-${scheme}-axe-results`,
            page,
            testInfo,
          });
          await testInfo.attach(
            `v2-home-${state}-${viewport.label}-${scheme}`,
            {
              body: await page.screenshot({ fullPage: true }),
              contentType: "image/png",
            },
          );
        });
      }
    });
  }
}
