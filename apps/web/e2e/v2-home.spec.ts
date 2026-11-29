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

function list(page: Page, title: string) {
  return page.getByRole("region", { name: title, exact: true });
}

test.describe("v2 home on desktop", () => {
  test.use({ viewport: { height: 900, width: 1_440 } });

  test("v2 home shows two review counts, what is due today and what needs attention", async ({
    page,
  }) => {
    const response = await page.goto("/v2");
    expect(response?.status()).toBe(200);
    await expect(page).toHaveTitle(home.documentTitle);
    await expect(
      page.getByRole("heading", { level: 1, name: home.title }),
    ).toBeVisible();

    const candidates = card(page, home.cards.candidates.label);
    await expect(candidates.getByText("7", { exact: true })).toBeVisible();
    await expect(
      candidates.getByText("3 strong · 2 maybe · 2 second looks"),
    ).toBeVisible();
    await expect(
      candidates.getByRole("link", { name: home.cards.candidates.action }),
    ).toHaveAttribute("href", "/v2/sourcing?view=queue");

    const messages = card(page, home.cards.messages.label);
    await expect(messages.getByText("3", { exact: true })).toBeVisible();
    await expect(
      messages.getByText("2 held replies · 1 held outreach email"),
    ).toBeVisible();
    await expect(
      messages.getByRole("link", { name: home.cards.messages.action }),
    ).toHaveAttribute("href", "/v2/triage?view=held");

    for (const removed of ["Client decisions", "Approvals", "Active roles"]) {
      await expect(page.getByText(removed, { exact: true })).toHaveCount(0);
    }
    await expect(page.getByRole("table")).toHaveCount(0);

    const due = list(page, home.due.title);
    await expect(due.getByRole("listitem")).toHaveCount(4);
    await expect(due.getByText("4 tasks")).toBeVisible();
    await expect(due.getByText(home.due.tags.overdue)).toBeVisible();
    await expect(
      due.getByText("Founding Engineer · String · 4 business days"),
    ).toBeVisible();

    const attention = list(page, home.attention.title);
    await expect(attention.getByRole("listitem")).toHaveCount(5);
    await expect(attention.getByText("5 alerts")).toBeVisible();
    await expect(attention.getByText(home.attention.tags.error)).toHaveCount(2);
    await expect(
      attention.getByText("Lumen connector disconnected"),
    ).toBeVisible();
  });

  test("v2 home lists overdue tasks and errors first, side by side", async ({
    page,
  }) => {
    await page.goto("/v2");

    await expect(
      list(page, home.due.title).getByRole("listitem").first(),
    ).toContainText(home.due.tags.overdue);
    await expect(
      list(page, home.attention.title).getByRole("listitem").first(),
    ).toContainText(home.attention.tags.error);

    const [due, attention, candidates, messages] = await Promise.all([
      list(page, home.due.title).boundingBox(),
      list(page, home.attention.title).boundingBox(),
      card(page, home.cards.candidates.label).boundingBox(),
      card(page, home.cards.messages.label).boundingBox(),
    ]);
    expect(due?.y).toBe(attention?.y);
    expect(due?.x).toBeLessThan(attention?.x ?? 0);
    expect(candidates?.y).toBe(messages?.y);
  });

  test("v2 home opens Sourcing on the paused role from a Needs attention row", async ({
    page,
  }) => {
    await page.goto("/v2");
    await page
      .getByRole("link", {
        name: new RegExp(
          `^${home.attention.tags.warning}\\s*Sourcing paused`,
          "u",
        ),
      })
      .click();

    // Sourcing adds its default view to the address once it opens.
    await expect(page).toHaveURL(
      /\/v2\/sourcing\?company=string&role=pe(?:&view=queue)?$/u,
    );
  });

  test("v2 home opens Candidates on the overdue chase from a Due today row", async ({
    page,
  }) => {
    await page.goto("/v2");
    await page
      .getByRole("link", { name: /^Overdue\s*Chase client decision/u })
      .click();

    await expect(page).toHaveURL("/v2/candidates?company=string&role=fe");
  });

  test("v2 home shows zeros and empty lists with ?state=empty", async ({
    page,
  }) => {
    await page.goto("/v2?state=empty");

    for (const label of [
      home.cards.candidates.label,
      home.cards.messages.label,
    ]) {
      const scoped = card(page, label);
      await expect(scoped.getByText("0", { exact: true })).toBeVisible();
      await expect(scoped.getByRole("link")).toHaveCount(0);
    }
    await expect(page.getByText(home.due.empty)).toBeVisible();
    await expect(page.getByText(home.attention.empty)).toBeVisible();
  });

  test("v2 home keeps skeletons up with ?state=loading", async ({ page }) => {
    await page.goto("/v2?state=loading");

    await expect(
      page.getByRole("heading", { level: 1, name: home.title }),
    ).toBeVisible();
    await expect(page.locator('[aria-busy="true"]')).toHaveCount(4);
    for (const title of [home.due.title, home.attention.title]) {
      await expect(list(page, title).getByRole("listitem")).toHaveCount(0);
    }
    await expect(page.getByText("7", { exact: true })).toHaveCount(0);
  });

  test("v2 home fails both lists with ?state=error and retries each", async ({
    page,
  }) => {
    await page.goto("/v2?state=error");

    const due = list(page, home.due.title);
    const attention = list(page, home.attention.title);
    await expect(due.getByRole("alert")).toHaveText(home.status.error);
    await expect(attention.getByRole("alert")).toHaveText(home.status.error);
    await expect(
      card(page, home.cards.candidates.label).getByText("7", { exact: true }),
    ).toBeVisible();

    await attention
      .getByRole("button", { name: `Try again: ${home.attention.title}` })
      .click();
    await expect(attention.getByRole("listitem")).toHaveCount(5);
    await expect(due.getByRole("alert")).toHaveText(home.status.error);

    await due
      .getByRole("button", { name: `Try again: ${home.due.title}` })
      .click();
    await expect(due.getByRole("listitem")).toHaveCount(4);
  });
});

test.describe("v2 home on a phone", () => {
  test.use({ viewport: { height: 844, width: 390 } });

  test("v2 home stacks the cards and lists without sideways scroll", async ({
    page,
  }) => {
    await page.goto("/v2");
    await expect(
      page.getByRole("heading", { level: 1, name: home.title }),
    ).toBeVisible();

    const boxes = await Promise.all([
      card(page, home.cards.candidates.label).boundingBox(),
      card(page, home.cards.messages.label).boundingBox(),
      list(page, home.due.title).boundingBox(),
      list(page, home.attention.title).boundingBox(),
    ]);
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
