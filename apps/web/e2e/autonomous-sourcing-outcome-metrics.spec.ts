import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test as authenticatedTest } from "./authenticated-test";
import { archiveRole } from "./autonomous-sourcing-fixture";
import {
  createAutonomousSourcingOutcomeMetricsFixture,
  type AutonomousSourcingOutcomeMetricsFixture,
} from "./autonomous-sourcing-outcome-metrics-fixture";
import { waitForLandmark, workspaceMain } from "./landmarks";

const autonomous = englishMessages.Product.AutonomousSourcing;
const metrics = autonomous.metrics;
const cost = metrics.cost;
const outcomes = metrics.outcomes;
const listRoute = "/beta/autonomous-sourcing";
const acrossRoute = `${listRoute}/metrics`;

const test = authenticatedTest.extend<{
  fixture: AutonomousSourcingOutcomeMetricsFixture;
}>({
  fixture: async ({ syntheticSession }, provide) => {
    const created = await createAutonomousSourcingOutcomeMetricsFixture(
      syntheticSession.ids.memberId,
    );
    await provide(created);
    // An archived Role leaves the list the other stories open.
    for (const target of [
      created.ratesRole,
      created.fewRole,
      created.splitRole,
      created.emptyRole,
    ]) {
      await archiveRole(target.roleId);
    }
  },
});

async function openMetrics(
  page: Page,
  target: { roleId: string; roleTitle: string },
  query = "",
): Promise<Locator> {
  await page.goto(`${listRoute}/${target.roleId}/metrics${query}`);
  await waitForLandmark(
    page.getByRole("heading", { level: 1, name: target.roleTitle }),
  );
  await waitForLandmark(
    page.getByRole("heading", { level: 2, name: metrics.roleTitle }),
  );
  await waitForLandmark(
    page.getByRole("region", { exact: true, name: cost.heading }),
  );
  return workspaceMain(page);
}

async function openAcross(page: Page, query = ""): Promise<Locator> {
  await page.goto(`${acrossRoute}${query}`);
  await waitForLandmark(
    page.getByRole("heading", { level: 1, name: metrics.title }),
  );
  await waitForLandmark(
    page.getByRole("region", { exact: true, name: cost.heading }),
  );
  return workspaceMain(page);
}

async function expectFitsViewport(page: Page): Promise<void> {
  const overflow = await page
    .locator('[data-slot="sidebar-inset"]')
    .evaluate((element) => element.scrollWidth - element.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}

const region = (scope: Locator, name: string): Locator =>
  scope.getByRole("region", { exact: true, name });

/** The body row of a table of a region that holds the given text. */
const rowWith = (scope: Locator, text: string): Locator =>
  scope.getByRole("row").filter({ hasText: text });

/** Whole cents as the page writes money: the copy's `usd` format. */
const usd = (cents: number): string =>
  new Intl.NumberFormat("en-US", { currency: "USD", style: "currency" }).format(
    cents / 100,
  );
const perApproved = (cents: number): string => `${usd(cents)} per approved`;

const needed = "A rate needs at least 10.";

test.describe("cost per approved candidate on a Role's page", () => {
  test("shows cost per approved for the engine and for chat, each with its unknown count", async ({
    fixture,
    page,
  }) => {
    await page.setViewportSize({ height: 1200, width: 1280 });
    const main = await openMetrics(page, fixture.ratesRole);
    const engine = region(main, cost.engine.heading);

    await expect(engine.getByText("7 approvals by Members")).toBeVisible();
    await expect(
      engine.getByText(perApproved(fixture.ratesPerApprovedCents), {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      engine.getByText(
        `${perApproved(fixture.ratesPerApprovedCents)} counted against the monthly cap`,
        { exact: true },
      ),
    ).toBeVisible();
    await expect(
      engine.getByText(perApproved(fixture.ratesPerApprovedCents + 1), {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      engine.getByText("No unknown costs", { exact: true }),
    ).toHaveCount(2);
    await expect(
      engine.getByText("Only 7 approvals, so this may move a lot."),
    ).toHaveCount(2);
    await expect(
      engine.getByText(
        "No replays in this window: $0.00 known and no unknown costs. Replay spend is counted on its own and is part of neither figure.",
      ),
    ).toBeVisible();

    const chat = region(main, cost.chat.heading);
    await expect(
      chat.getByText("1 Exa run and no Crustdata runs"),
    ).toBeVisible();
    await expect(chat.getByText("2 approvals on Exa runs")).toBeVisible();
    await expect(
      chat.getByText("$0.03 per approved", { exact: true }),
    ).toBeVisible();
    await expect(
      chat.getByText("$0.08 per approved", { exact: true }),
    ).toBeVisible();
    await expect(
      chat.getByText("No unknown costs", { exact: true }),
    ).toHaveCount(2);
    await expect(
      region(main, cost.cautions.heading).getByText(cost.cautions.floor),
    ).toBeVisible();
  });

  test("a Role whose chat runs were all on Crustdata shows not comparable, and an engine cost that is unknown is never a dollar figure", async ({
    fixture,
    page,
  }) => {
    await page.setViewportSize({ height: 1200, width: 1280 });
    const main = await openMetrics(page, fixture.fewRole);

    const chat = region(main, cost.chat.heading);
    await expect(chat.getByText("Not comparable", { exact: true })).toHaveCount(
      2,
    );
    await expect(
      chat.getByText(cost.figure.notComparableCrustdata),
    ).toHaveCount(2);
    await expect(chat.getByText("per approved")).toHaveCount(0);
    await expect(
      chat.getByText(
        "1 approval on Crustdata runs is not counted in these figures.",
      ),
    ).toBeVisible();

    const engine = region(main, cost.engine.heading);
    await expect(engine.getByText("2 approvals by Members")).toBeVisible();
    await expect(engine.getByText("Unknown", { exact: true })).toHaveCount(2);
    await expect(engine.getByText("1 cost with an unknown amount")).toHaveCount(
      2,
    );
    // The cap counted the unreported 40000, which is shown as such and is not the headline.
    await expect(
      engine.getByText("$0.02 per approved counted against the monthly cap", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(engine.getByText(/^\$[\d.]+ per approved$/u)).toHaveCount(0);
  });

  test("a Role that never ran a cycle says nothing was approved and keeps its controls", async ({
    fixture,
    page,
  }) => {
    await page.setViewportSize({ height: 1000, width: 1280 });
    const main = await openMetrics(page, fixture.emptyRole);

    await expect(main.getByText(cost.empty.title)).toBeVisible();
    await expect(main.getByText(outcomes.empty.title)).toBeVisible();
    await expect(
      main.getByRole("link", { name: metrics.controls.windows.all }),
    ).toBeVisible();
  });
});

test.describe("what came of approval on a Role's page", () => {
  test("shows each origin's counts with a rate only from ten", async ({
    fixture,
    page,
  }) => {
    await page.setViewportSize({ height: 1200, width: 1280 });
    const main = await openMetrics(page, fixture.ratesRole);
    const table = region(main, outcomes.heading);

    const sourcing = rowWith(table, "Chat-driven or imported");
    await expect(sourcing.getByText("10 of 12 approved (83%)")).toBeVisible();
    await expect(sourcing.getByText("4 of 10 contacted (40%)")).toBeVisible();
    await expect(sourcing.getByText("2 of 10 contacted (20%)")).toBeVisible();
    await expect(sourcing.getByText(needed)).toHaveCount(0);
    // Below ten each cell is one statement and the number a rate needs is under it.
    const autonomousRow = rowWith(table, "Autonomously sourced");
    await expect(autonomousRow.getByText("2 of 3 approved")).toBeVisible();
    await expect(autonomousRow.getByText("1 of 2 contacted")).toHaveCount(2);
    await expect(autonomousRow.getByText(needed)).toHaveCount(3);
    await expect(autonomousRow).not.toContainText("%");

    const labels = region(main, outcomes.labels.heading);
    await expect(
      labels.getByText(
        "Replied: 1 labelled by the classifier, 2 labelled by a Member, 1 not labelled.",
      ),
    ).toBeVisible();
    await expect(
      labels.getByText(
        "Interested: 1 labelled by the classifier, 1 labelled by a Member.",
      ),
    ).toBeVisible();
    await expect(
      labels.getByText(
        "Replied: 1 labelled by the classifier, 0 labelled by a Member, 0 not labelled.",
      ),
    ).toBeVisible();
  });

  test("below ten contacted shows counts only", async ({ fixture, page }) => {
    await page.setViewportSize({ height: 1200, width: 1280 });
    const main = await openMetrics(page, fixture.fewRole);
    const table = region(main, outcomes.heading);

    const sourcing = rowWith(table, "Chat-driven or imported");
    await expect(sourcing.getByText("9 of 9 approved")).toBeVisible();
    await expect(sourcing.getByText("2 of 9 contacted")).toHaveCount(2);
    await expect(sourcing.getByText(needed)).toHaveCount(3);
    await expect(sourcing).not.toContainText("%");
  });
});

test.describe("cost per approved candidate across Roles", () => {
  test("the cross-Role page sums the Roles that used the engine and lists each with its own figures", async ({
    fixture,
    page,
  }) => {
    await page.setViewportSize({ height: 1200, width: 1280 });
    const main = await openAcross(page);
    const table = region(main, cost.roles.label);

    // The Role's row is found by its own figure: no search of the database cost the same when the
    // fixture chose it. The home lists at most 500 active Roles, and a Role it does not list is
    // named "Role not listed".
    // "$68.52" is never the tail of a longer amount, because the amount begins at its dollar sign.
    const rates = rowWith(table, perApproved(fixture.ratesPerApprovedCents));
    await expect(rates).toHaveCount(1);
    await expect(rates.getByText("7", { exact: true })).toBeVisible();
    await expect(rates.getByText("$0.03 per approved")).toBeVisible();
    await expect(
      main.getByRole("heading", { level: 2, name: cost.heading }),
    ).toBeVisible();
    await expect(
      main.getByRole("heading", { level: 2, name: outcomes.heading }),
    ).toBeVisible();
    // A Role that never ran a cycle is not in the list.
    await expect(
      table.getByRole("link", {
        exact: true,
        name: fixture.emptyRole.roleTitle,
      }),
    ).toHaveCount(0);
  });
});

/** Attaches a screenshot of a region or of the visible page, for review of the drawn states. */
async function attachScreenshot(
  target: Locator | Page,
  testInfo: Parameters<typeof expectNoAccessibilityViolations>[0]["testInfo"],
  name: string,
): Promise<void> {
  const path = testInfo.outputPath(`${name}.png`);
  await target.screenshot({ path });
  await testInfo.attach(name, { contentType: "image/png", path });
}

const roleStates = [
  ["ready", "ratesRole"],
  ["unknown-and-not-comparable", "fewRole"],
  ["no-approvals", "emptyRole"],
] as const;

async function checkRole(
  page: Page,
  testInfo: Parameters<typeof expectNoAccessibilityViolations>[0]["testInfo"],
  fixture: AutonomousSourcingOutcomeMetricsFixture,
  width: number,
  scheme: "light" | "dark",
): Promise<void> {
  for (const [state, which] of roleStates) {
    const main = await openMetrics(page, fixture[which]);

    await expectFitsViewport(page);
    await expectNoAccessibilityViolations({
      attachmentName: `autonomous-sourcing-outcome-metrics-role-${state}-${scheme}-${width}`,
      page,
      testInfo,
    });
    await attachScreenshot(
      region(main, cost.heading),
      testInfo,
      `outcome-cost-role-${state}-${width}-${scheme}`,
    );
    await attachScreenshot(
      region(main, outcomes.heading),
      testInfo,
      `outcome-rates-role-${state}-${width}-${scheme}`,
    );
  }
}

async function checkAcross(
  page: Page,
  testInfo: Parameters<typeof expectNoAccessibilityViolations>[0]["testInfo"],
  width: number,
  scheme: "light" | "dark",
): Promise<void> {
  await openAcross(page);

  await expectFitsViewport(page);
  await expectNoAccessibilityViolations({
    attachmentName: `autonomous-sourcing-outcome-metrics-across-${scheme}-${width}`,
    page,
    testInfo,
  });
}

async function captureAcross(
  page: Page,
  testInfo: Parameters<typeof expectNoAccessibilityViolations>[0]["testInfo"],
  width: number,
  scheme: "light" | "dark",
): Promise<void> {
  const main = await openAcross(page);

  await expectFitsViewport(page);
  await attachScreenshot(
    region(main, cost.heading),
    testInfo,
    `outcome-cost-across-${width}-${scheme}`,
  );
  await attachScreenshot(
    region(main, outcomes.heading),
    testInfo,
    `outcome-rates-across-${width}-${scheme}`,
  );
}

test.describe("on a phone and a desktop", () => {
  for (const width of [320, 390, 1280] as const) {
    test(`a Role's cost and outcome sections fit ${width} px and pass axe in every state`, async ({
      fixture,
      page,
    }, testInfo) => {
      await page.setViewportSize({ height: 900, width });
      await checkRole(page, testInfo, fixture, width, "light");
    });

    test(`the cost and outcome sections across Roles fit ${width} px and pass axe`, async ({
      fixture,
      page,
    }, testInfo) => {
      void fixture;
      await page.setViewportSize({ height: 900, width });
      await checkAcross(page, testInfo, width, "light");
    });
  }

  test.describe("in dark mode", () => {
    test.use({ colorScheme: "dark" });

    for (const width of [320, 390, 1280] as const) {
      test(`a Role's cost and outcome sections pass axe at ${width} px`, async ({
        fixture,
        page,
      }, testInfo) => {
        await page.setViewportSize({ height: 900, width });
        await checkRole(page, testInfo, fixture, width, "dark");
      });

      test(`the cost and outcome sections across Roles pass axe at ${width} px`, async ({
        fixture,
        page,
      }, testInfo) => {
        void fixture;
        await page.setViewportSize({ height: 900, width });
        await checkAcross(page, testInfo, width, "dark");
      });
    }
  });
});

// Historical Roles remain in the cross-Role tables. Full-page axe and encoding
// screenshots of those tall tables each run in their own browser story.
test.describe("visual evidence of cost and outcomes across Roles", () => {
  for (const scheme of ["light", "dark"] as const) {
    test.describe(`in ${scheme} mode`, () => {
      test.use({ colorScheme: scheme });

      for (const width of [320, 390, 1280] as const) {
        test(`captures the cost and outcome sections across Roles at ${width} px`, async ({
          fixture,
          page,
        }, testInfo) => {
          void fixture;
          await page.setViewportSize({ height: 900, width });
          await captureAcross(page, testInfo, width, scheme);
        });
      }
    });
  }
});
