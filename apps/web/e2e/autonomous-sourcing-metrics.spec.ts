import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test as authenticatedTest } from "./authenticated-test";
import { archiveRole } from "./autonomous-sourcing-fixture";
import {
  createAutonomousSourcingMetricsFixture,
  readAutonomousSourcingMetricsEvidence,
  type AutonomousSourcingMetricsFixture,
} from "./autonomous-sourcing-metrics-fixture";
import type { AutonomousSourcingReviewRole } from "./autonomous-sourcing-review-fixture";
import { expectHydrated } from "./hydration";
import { waitForLandmark, workspaceMain } from "./landmarks";

const autonomous = englishMessages.Product.AutonomousSourcing;
const metrics = autonomous.metrics;
const role = autonomous.role;
const listRoute = "/beta/autonomous-sourcing";
const acrossRoute = `${listRoute}/metrics`;

const test = authenticatedTest.extend<{
  fixture: AutonomousSourcingMetricsFixture;
}>({
  fixture: async ({ syntheticSession }, provide) => {
    const created = await createAutonomousSourcingMetricsFixture(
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

const metricsPath = (target: { roleId: string }) =>
  `${listRoute}/${target.roleId}/metrics`;

async function openMetrics(
  page: Page,
  target: { roleId: string; roleTitle: string },
  query = "",
): Promise<Locator> {
  await page.goto(`${metricsPath(target)}${query}`);
  await waitForLandmark(
    page.getByRole("heading", { level: 1, name: target.roleTitle }),
  );
  await waitForLandmark(
    page.getByRole("heading", { level: 2, name: metrics.roleTitle }),
  );
  return workspaceMain(page);
}

async function openAcross(page: Page, query = ""): Promise<Locator> {
  await page.goto(`${acrossRoute}${query}`);
  await waitForLandmark(
    page.getByRole("heading", { level: 1, name: metrics.title }),
  );
  return workspaceMain(page);
}

async function expectFitsViewport(page: Page): Promise<void> {
  const overflow = await page
    .locator('[data-slot="sidebar-inset"]')
    .evaluate((element) => element.scrollWidth - element.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}

/** A group of the page by its heading, which names its landmark. */
const group = (scope: Locator, name: string): Locator =>
  scope.getByRole("region", { exact: true, name });

/** One figure of a group's stat row, by its label. */
const tile = (scope: Locator, label: string): Locator =>
  scope.getByText(label, { exact: true }).locator("xpath=..");

/** The body rows of a table of a group, by the table's own name. */
const rows = (scope: Locator, name: string): Locator =>
  scope
    .getByRole("region", { exact: true, name })
    .getByRole("row")
    .filter({ hasNot: scope.page().getByRole("columnheader") });

/** The first group of a page, whichever split it is drawn for. */
const firstGroup = (scope: Locator): Locator =>
  scope.locator('section[aria-labelledby^="metrics-group-"]').first();

const allCycles = metrics.groups.all;
const tooFew = (decided: number) =>
  `Too few decisions to show a rate: ${decided} decided, 10 needed.`;

test.describe("a Role's review metrics", () => {
  test("shows each rate with the two numbers behind it", async ({
    fixture,
    page,
  }) => {
    await page.setViewportSize({ height: 1000, width: 1280 });
    const main = await openMetrics(page, fixture.ratesRole);
    const all = group(main, allCycles);

    const queue = tile(all, metrics.stats.queue);
    await expect(queue.getByText("60%", { exact: true })).toBeVisible();
    await expect(
      queue.getByText("6 of 10 approved", { exact: true }),
    ).toBeVisible();
    await expect(
      queue.getByText("10 of 12 decided", { exact: true }),
    ).toBeVisible();

    const [cycle] = await rows(all, `Approval by cycle, ${allCycles}`).all();
    await expect(cycle!.getByText("Cycle 1")).toBeVisible();
    await expect(
      cycle!.getByText(role.activity.cycles.statuses.completed),
    ).toBeVisible();
    await expect(
      cycle!.getByText("6 of 10 approved (60%)", { exact: true }),
    ).toBeVisible();
    await expect(
      cycle!.getByText("10 of 12 decided", { exact: true }),
    ).toBeVisible();

    const companyRows = rows(all, `Approval by company group, ${allCycles}`);
    await expect(companyRows).toHaveCount(4);
    await expect(companyRows.nth(0)).toContainText(
      role.companies.groups.mentioned,
    );
    await expect(companyRows.nth(0)).toContainText("6 of 10 approved (60%)");
    await expect(companyRows.nth(1)).toContainText("0 of 0 decided");

    const signalRows = rows(all, `Approval by market signal, ${allCycles}`);
    await expect(signalRows).toHaveCount(16);
    await expect(signalRows.nth(0)).toContainText(
      englishMessages.Product.MarketSignals.kinds.layoffs,
    );
    await expect(signalRows.nth(0)).toContainText("6 of 10 approved (60%)");
    await expect(signalRows.nth(6)).toContainText(
      englishMessages.Product.MarketSignals.kinds.acquired,
    );
    await expect(signalRows.nth(6)).toContainText("6 of 10 approved (60%)");
    await expect(signalRows.nth(10)).toContainText(
      englishMessages.Product.MarketSignals.kinds.leadership_arrival,
    );
    await expect(signalRows.nth(11)).toContainText(
      englishMessages.Product.MarketSignals.kinds.tender_offer,
    );
    await expect(signalRows.nth(11)).toContainText(
      englishMessages.Product.MarketSignals.coverage.tender_offer,
    );
    await expect(signalRows.nth(12)).toContainText(
      englishMessages.Product.MarketSignals.kinds.recent_raise,
    );
    await expect(signalRows.nth(13)).toContainText(
      englishMessages.Product.MarketSignals.kinds.hiring_slowdown,
    );
    await expect(
      main.getByRole("cell", {
        exact: true,
        name: englishMessages.Product.MarketSignals.kinds.function_shrinking,
      }),
    ).toHaveCount(0);
    await expect(signalRows.nth(15)).toContainText(metrics.signals.untracked);
    await expect(signalRows.nth(15)).toContainText("0 of 0 decided");
    await expect(main.getByText(metrics.tables.signal.note)).toBeVisible();
  });

  test("a replaced decision counts once, as its replacement", async ({
    fixture,
    page,
  }) => {
    const evidence = await readAutonomousSourcingMetricsEvidence(
      fixture.ratesRole.roleId,
    );
    // Thirteen decisions are stored: the queue's ten results with one replaced, and two of the sample.
    expect(evidence).toEqual({
      currentApproved: 6,
      currentRejected: 4,
      decisionRows: 13,
    });

    await page.setViewportSize({ height: 1000, width: 1280 });
    const main = await openMetrics(page, fixture.ratesRole);
    const queue = tile(group(main, allCycles), metrics.stats.queue);

    // Ten results are decided, not eleven, and the replaced approval is not an approval.
    await expect(
      queue.getByText("10 of 12 decided", { exact: true }),
    ).toBeVisible();
    await expect(
      queue.getByText("6 of 10 approved", { exact: true }),
    ).toBeVisible();
    const verdicts = rows(
      group(main, allCycles),
      `Approval by judge verdict, ${allCycles}`,
    );
    await expect(verdicts.nth(0)).toContainText(role.review.verdict.strong);
    await expect(verdicts.nth(0)).toContainText("6 of 6 decided");
    await expect(verdicts.nth(1)).toContainText(role.review.verdict.maybe);
    await expect(verdicts.nth(1)).toContainText("4 of 6 decided");
    await expect(verdicts.nth(1)).toContainText(tooFew(4));
  });

  test("AI-rejected checks are reported apart from the queue", async ({
    fixture,
    page,
  }) => {
    await page.setViewportSize({ height: 1000, width: 1280 });
    const main = await openMetrics(page, fixture.ratesRole);
    const all = group(main, allCycles);

    const sample = tile(all, metrics.stats.sample);
    await expect(
      sample.getByText(metrics.rate.tooFewHeadline, { exact: true }),
    ).toBeVisible();
    await expect(
      sample.getByText("2 decided, 10 needed.", { exact: true }),
    ).toBeVisible();
    await expect(
      sample.getByText("2 of 3 decided", { exact: true }),
    ).toBeVisible();
    await expect(sample.getByText("%")).toHaveCount(0);
    // The sample's decisions, one approved with a long dwell, change nothing in the queue.
    await expect(
      tile(all, metrics.stats.queue).getByText("10 of 12 decided", {
        exact: true,
      }),
    ).toBeVisible();
    const verdictRows = rows(all, `Approval by judge verdict, ${allCycles}`);
    await expect(verdictRows.nth(0)).toContainText("6 of 6 decided");
    await expect(verdictRows.nth(1)).toContainText("4 of 6 decided");
    // The decision time is the queue's own: the median of 1 to 10 seconds, with no sample time.
    const median = tile(all, metrics.stats.median);
    await expect(median.getByText("5 s", { exact: true })).toBeVisible();
    await expect(
      median.getByText("10 decisions timed", { exact: true }),
    ).toBeVisible();
    await expect(
      tile(all, metrics.stats.slowest).getByText("9 s", { exact: true }),
    ).toBeVisible();
    await expect(main.getByText(metrics.cautions.sample)).toBeVisible();
  });

  test("below ten decisions the page says so and shows no rate", async ({
    fixture,
    page,
  }) => {
    await page.setViewportSize({ height: 1000, width: 1280 });
    const main = await openMetrics(page, fixture.fewRole);
    const all = group(main, allCycles);

    const queue = tile(all, metrics.stats.queue);
    await expect(
      queue.getByText(metrics.rate.tooFewHeadline, { exact: true }),
    ).toBeVisible();
    await expect(
      queue.getByText("3 decided, 10 needed.", { exact: true }),
    ).toBeVisible();
    await expect(
      queue.getByText("3 of 4 decided", { exact: true }),
    ).toBeVisible();
    await expect(queue.getByText("%")).toHaveCount(0);
    const median = tile(all, metrics.stats.median);
    await expect(
      median.getByText(metrics.stats.timeTooFew, { exact: true }),
    ).toBeVisible();
    await expect(
      median.getByText("3 timed, 10 needed.", { exact: true }),
    ).toBeVisible();
    // No table of the group draws a percentage either.
    await expect(all.getByRole("table").getByText("%")).toHaveCount(0);
  });

  test("a Role that never ran a cycle says so and keeps its controls", async ({
    fixture,
    page,
  }) => {
    await page.setViewportSize({ height: 1000, width: 1280 });
    const main = await openMetrics(page, fixture.emptyRole);

    await expect(main.getByText(metrics.empty.title)).toBeVisible();
    await expect(
      main.getByText(
        "This Role has no cycle in this window (90 days). Choose a longer window to see earlier cycles.",
      ),
    ).toBeVisible();
    await expect(main.getByRole("table")).toHaveCount(0);
    await expect(
      main.getByRole("link", { name: metrics.controls.windows.all }),
    ).toBeVisible();
  });

  test("splits every figure by judge prompt version and the groups add up", async ({
    fixture,
    page,
  }) => {
    await page.setViewportSize({ height: 1000, width: 1280 });
    const main = await openMetrics(page, fixture.splitRole);

    await expect(
      tile(group(main, allCycles), metrics.stats.queue).getByText(
        "3 of 5 decided",
        { exact: true },
      ),
    ).toBeVisible();
    await expectHydrated(
      main.getByRole("link", { name: metrics.controls.splits.judge_prompt }),
    );
    await main
      .getByRole("link", { name: metrics.controls.splits.judge_prompt })
      .click();
    await expect(page).toHaveURL(/[?&]split=judge_prompt/u);
    await expect(
      main.getByRole("link", { name: metrics.controls.splits.judge_prompt }),
    ).toHaveAttribute("aria-current", "true");

    const second = group(main, "Judge prompt version 2");
    const first = group(main, "Judge prompt version 1");
    await expect(second).toBeVisible();
    await expect(first).toBeVisible();
    await expect(
      tile(second, metrics.stats.queue).getByText("1 of 2 decided", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      tile(first, metrics.stats.queue).getByText("2 of 3 decided", {
        exact: true,
      }),
    ).toBeVisible();
    const secondCycles = rows(
      second,
      "Approval by cycle, Judge prompt version 2",
    );
    await expect(secondCycles).toHaveCount(1);
    await expect(secondCycles.nth(0)).toContainText("Cycle 2");
    const firstCycles = rows(
      first,
      "Approval by cycle, Judge prompt version 1",
    );
    await expect(firstCycles).toHaveCount(1);
    await expect(firstCycles.nth(0)).toContainText("Cycle 1");
    // Each table of the two groups has a name of its own.
    const names = await main
      .getByRole("region")
      .evaluateAll((regions) =>
        regions.map((region) => region.getAttribute("aria-label") ?? ""),
      );
    const tableNames = names.filter((name) => name !== "");
    expect(new Set(tableNames).size).toBe(tableNames.length);
    expect(tableNames).toHaveLength(8);
  });

  test("a longer window is a link that the page marks current", async ({
    fixture,
    page,
  }) => {
    await page.setViewportSize({ height: 1000, width: 1280 });
    const main = await openMetrics(page, fixture.fewRole);
    const link = main.getByRole("link", { name: metrics.controls.windows.all });

    await expect(
      main.getByRole("link", { name: metrics.controls.windows[90] }),
    ).toHaveAttribute("aria-current", "true");
    await expect(link).not.toHaveAttribute("aria-current");
    await link.click();
    await expect(page).toHaveURL(/[?&]window=all/u);
    await expect(
      main.getByRole("link", { name: metrics.controls.windows.all }),
    ).toHaveAttribute("aria-current", "true");
  });

  test("is reached from the Metrics tab of the Role", async ({
    fixture,
    page,
  }) => {
    await page.setViewportSize({ height: 1000, width: 1280 });
    await page.goto(`${listRoute}/${fixture.fewRole.roleId}/review`);
    await waitForLandmark(
      page.getByRole("heading", {
        level: 1,
        name: fixture.fewRole.roleTitle,
      }),
    );
    const tab = page
      .getByRole("navigation", { name: role.nav.label })
      .getByRole("link", { name: role.nav.metrics });
    await expectHydrated(tab);
    await tab.click();

    await expect(page).toHaveURL(
      new RegExp(`${metricsPath(fixture.fewRole)}$`, "u"),
    );
    await expect(
      page.getByRole("heading", { level: 2, name: metrics.roleTitle }),
    ).toBeVisible();
    await expect(
      page
        .getByRole("navigation", { name: role.nav.label })
        .getByRole("link", { name: role.nav.metrics }),
    ).toHaveAttribute("aria-current", "page");
  });
});

test.describe("the review metrics across Roles", () => {
  const roleRow = (scope: Locator, target: AutonomousSourcingReviewRole) =>
    scope
      .getByRole("region", { exact: true, name: metrics.roles.label })
      .getByRole("row")
      .filter({
        has: scope
          .page()
          .getByRole("link", { exact: true, name: target.roleTitle }),
      });

  test("lists every Role's counts, and the Role links to its own page", async ({
    fixture,
    page,
  }) => {
    await page.setViewportSize({ height: 1000, width: 1280 });
    const main = await openAcross(page, "?window=all");

    const rates = roleRow(main, fixture.ratesRole);
    await expect(rates).toHaveCount(1);
    await expect(rates).toContainText("6 of 10 approved (60%)");
    await expect(rates).toContainText("10 of 12 decided");
    await expect(rates).toContainText(tooFew(2));
    await expect(rates).toContainText("2 of 3 decided");
    const few = roleRow(main, fixture.fewRole);
    await expect(few).toContainText(tooFew(3));
    await expect(few).toContainText("3 of 4 decided");
    await expect(few).not.toContainText("%");
    const split = roleRow(main, fixture.splitRole);
    await expect(split).toContainText(tooFew(3));
    await expect(split).toContainText("3 of 5 decided");
    // A Role that never ran a cycle is not in the list.
    await expect(
      main.getByRole("link", {
        exact: true,
        name: fixture.emptyRole.roleTitle,
      }),
    ).toHaveCount(0);
    await expect(main.getByText(metrics.cautions.crossRole)).toBeVisible();

    await rates
      .getByRole("link", { exact: true, name: fixture.ratesRole.roleTitle })
      .click();
    await expect(page).toHaveURL(
      new RegExp(`${metricsPath(fixture.ratesRole)}$`, "u"),
    );
  });

  test("groups the cycles by number with the number of Roles that ran each", async ({
    fixture,
    page,
  }) => {
    void fixture;
    await page.setViewportSize({ height: 1000, width: 1280 });
    const main = await openAcross(page, "?window=all");

    const cycles = rows(
      group(main, allCycles),
      `Approval by cycle, ${allCycles}`,
    );
    // The first cycle of each Role is the first row, and the second cycle of the split Role is the second.
    await expect(cycles.nth(0)).toContainText("Cycle 1");
    await expect(cycles.nth(0)).toContainText(/\d+ Roles/u);
    await expect(cycles.nth(1)).toContainText("Cycle 2");
    await expect(cycles.nth(0)).not.toContainText(
      role.activity.cycles.statuses.completed,
    );
  });

  test("is reached from the Beta home", async ({ fixture, page }) => {
    void fixture;
    await page.setViewportSize({ height: 1000, width: 1280 });
    await page.goto(listRoute);
    await waitForLandmark(
      page.getByRole("heading", { level: 1, name: autonomous.title }),
    );
    const link = page.getByRole("link", { name: autonomous.metricsLink });
    await expect(
      page.getByRole("region", { name: autonomous.settings.title }),
    ).not.toContainText(autonomous.metricsLink);
    await link.click();

    await expect(page).toHaveURL(new RegExp(`${acrossRoute}$`, "u"));
    await expect(
      page.getByRole("heading", { level: 1, name: metrics.title }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: metrics.back }),
    ).toHaveAttribute("href", listRoute);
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
  ["rates", "ratesRole", ""],
  ["too-few", "fewRole", ""],
  ["split", "splitRole", "?split=judge_prompt"],
] as const;
const acrossStates = [
  ["rates", "?window=all"],
  ["split", "?window=all&split=judge_prompt"],
] as const;

/**
 * The page across Roles holds a row for every Role of the database, so each state is its own
 * story with its own time: the scan and the two pictures of one state, the figures of the first
 * group and the top of the table by Role.
 */
async function checkAcross(
  page: Page,
  testInfo: Parameters<typeof expectNoAccessibilityViolations>[0]["testInfo"],
  state: string,
  query: string,
  width: number,
  scheme: "light" | "dark",
): Promise<void> {
  const main = await openAcross(page, query);

  await expectFitsViewport(page);
  await expectNoAccessibilityViolations({
    attachmentName: `autonomous-sourcing-metrics-across-${state}-${scheme}-${width}`,
    page,
    testInfo,
  });
  await attachScreenshot(
    firstGroup(main),
    testInfo,
    `metrics-across-${state}-${width}-${scheme}`,
  );
  await main
    .getByRole("heading", { exact: true, name: metrics.roles.heading })
    .scrollIntoViewIfNeeded();
  await attachScreenshot(
    page,
    testInfo,
    `metrics-across-${state}-roles-${width}-${scheme}`,
  );
}

async function checkRole(
  page: Page,
  testInfo: Parameters<typeof expectNoAccessibilityViolations>[0]["testInfo"],
  fixture: AutonomousSourcingMetricsFixture,
  width: number,
  scheme: "light" | "dark",
): Promise<void> {
  for (const [state, which, query] of roleStates) {
    const main = await openMetrics(page, fixture[which], query);

    await expectFitsViewport(page);
    await expectNoAccessibilityViolations({
      attachmentName: `autonomous-sourcing-metrics-role-${state}-${scheme}-${width}`,
      page,
      testInfo,
    });
    await attachScreenshot(
      main,
      testInfo,
      `metrics-role-${state}-${width}-${scheme}`,
    );
  }
}

test.describe("on a phone and a desktop", () => {
  for (const width of [320, 390, 1280] as const) {
    test(`a Role's metrics fit ${width} px and pass axe in every state`, async ({
      fixture,
      page,
    }, testInfo) => {
      await page.setViewportSize({ height: 900, width });
      await checkRole(page, testInfo, fixture, width, "light");
    });

    for (const [state, query] of acrossStates) {
      test(`the metrics across Roles fit ${width} px and pass axe: ${state}`, async ({
        fixture,
        page,
      }, testInfo) => {
        void fixture;
        await page.setViewportSize({ height: 900, width });
        await checkAcross(page, testInfo, state, query, width, "light");
      });
    }
  }

  test.describe("in dark mode", () => {
    test.use({ colorScheme: "dark" });

    for (const width of [320, 390, 1280] as const) {
      test(`a Role's metrics pass axe at ${width} px`, async ({
        fixture,
        page,
      }, testInfo) => {
        await page.setViewportSize({ height: 900, width });
        await checkRole(page, testInfo, fixture, width, "dark");
      });

      for (const [state, query] of acrossStates) {
        test(`the metrics across Roles pass axe at ${width} px: ${state}`, async ({
          fixture,
          page,
        }, testInfo) => {
          void fixture;
          await page.setViewportSize({ height: 900, width });
          await checkAcross(page, testInfo, state, query, width, "dark");
        });
      }
    }
  });
});
