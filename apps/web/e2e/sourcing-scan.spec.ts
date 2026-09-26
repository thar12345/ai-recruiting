import { expect, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import {
  createSourcingFixture,
  finishSourcingScanRun,
  seedSourcingStrategy,
  settleSourcingScanPage,
  type SourcingRunResultFixtureRow,
} from "./sourcing-fixture";

const sourcing = englishMessages.Product.Role.sourcing;

/**
 * S2 (PRO-301). One `title_held` requirement is enough to make every
 * generated row an unambiguous Match: unlike a duration/count predicate, a
 * membership rule's closeness is only ever `1`, `0` or unverified, so a row
 * whose current employment carries the matched title always passes outright.
 * A second, unrelated `past_title` pool filter exists only so the pool stays
 * non-empty after the "hides on a different version" case removes one filter
 * chip -- checklist pool filters may never end up empty.
 */
const scanChecklistSpec = Object.freeze({
  kind: "checklist" as const,
  schemaVersion: 1 as const,
  filters: Object.freeze([
    Object.freeze({
      companyIds: null,
      field: "current_title",
      max: null,
      min: null,
      mode: "include",
      radiusKm: null,
      values: Object.freeze(["Account Executive"]),
    }),
    Object.freeze({
      companyIds: null,
      field: "past_title",
      max: null,
      min: null,
      mode: "include",
      radiusKm: null,
      values: Object.freeze(["Sales Development Representative"]),
    }),
  ]),
  ranking: Object.freeze([
    Object.freeze({
      companyIds: null,
      kind: "signal" as const,
      max: null,
      min: null,
      signal: "tenure_stability" as const,
      text: null,
      values: null,
      weight: "high" as const,
    }),
  ]),
  sort: "stable" as const,
  requirements: Object.freeze([
    Object.freeze({
      id: "title-held",
      label: "Currently an Account Executive",
      rule: Object.freeze({
        kind: "title_held" as const,
        scope: "current" as const,
        values: Object.freeze(["Account Executive"]),
      }),
      allowance: Object.freeze({ min: null, max: null }),
      origin: "agent" as const,
    }),
  ]),
  definitions: Object.freeze([]),
  notes: Object.freeze({
    assumptions: Object.freeze([]),
    answers: Object.freeze([]),
  }),
});

/** A legacy (non-checklist) spec, following `sourcing-strategy.spec.ts`'s
 * own minimal shape, for the "still shows the batch-size select" case. */
const legacySpec = Object.freeze({
  filters: Object.freeze([
    Object.freeze({
      companyIds: null,
      field: "current_title",
      max: null,
      min: null,
      mode: "include",
      radiusKm: null,
      values: Object.freeze(["Account Executive"]),
    }),
  ]),
  ranking: Object.freeze([]),
  sort: "stable",
});

function matchRow(rank: number): SourcingRunResultFixtureRow {
  return Object.freeze({
    currentCompanyName: "Ramp",
    currentTitle: "Account Executive",
    fullName: `Match Person ${rank}`,
    linkedinUrl: `https://www.linkedin.com/in/match-person-${rank}`,
    providerRank: rank,
    employment: Object.freeze({
      current: Object.freeze([
        Object.freeze({ employerName: "Ramp", title: "Account Executive" }),
      ]),
    }),
  });
}

async function seedApprovedChecklistRole(
  page: Page,
  roleId: string,
  memberId: string,
): Promise<void> {
  await seedSourcingStrategy(
    roleId,
    memberId,
    scanChecklistSpec,
    "Current title includes Account Executive",
    "Requirements: Currently an Account Executive; Preferences: tenure stability (high)",
  );
  await page.goto(`/roles/${roleId}/sourcing`);
  await page.getByRole("button", { name: sourcing.approval.approve }).click();
  await expect(
    page.getByRole("button", { name: sourcing.approval.undo }),
  ).toBeVisible();
}

async function selectMatchesToFind(page: Page, value: string): Promise<void> {
  await page
    .getByRole("combobox", { name: sourcing.run.matchesToFindLabel })
    .click();
  await page.getByRole("option", { name: value, exact: true }).click();
}

async function requestRun(page: Page): Promise<void> {
  const actionResponse = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname.endsWith("/sourcing"),
  );
  await page.getByRole("button", { name: sourcing.run.run }).click();
  expect((await actionResponse).ok()).toBe(true);
}

test.describe("the Sourcing tab's Run card selector", () => {
  test("shows Matches to find for a checklist version, defaulting to 50", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedSourcingStrategy(
      fixture.roleId,
      fixture.memberId,
      scanChecklistSpec,
      "Current title includes Account Executive",
      "Requirements: Currently an Account Executive; Preferences: tenure stability (high)",
    );

    await page.goto(`/roles/${fixture.roleId}/sourcing`);

    const select = page.getByRole("combobox", {
      name: sourcing.run.matchesToFindLabel,
    });
    await expect(select).toBeVisible();
    await expect(select).toContainText("50");
    await expect(
      page.getByRole("combobox", { name: sourcing.run.batchSizeLabel }),
    ).toHaveCount(0);

    await select.click();
    for (const count of ["25", "50", "100", "200"]) {
      await expect(
        page.getByRole("option", { name: count, exact: true }),
      ).toBeVisible();
    }
  });

  test("shows Candidates to fetch for a legacy version", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedSourcingStrategy(
      fixture.roleId,
      fixture.memberId,
      legacySpec,
      "Current title includes Account Executive",
      "No ranking criteria yet.",
    );

    await page.goto(`/roles/${fixture.roleId}/sourcing`);

    await expect(
      page.getByRole("combobox", { name: sourcing.run.batchSizeLabel }),
    ).toBeVisible();
    await expect(
      page.getByRole("combobox", { name: sourcing.run.matchesToFindLabel }),
    ).toHaveCount(0);
  });
});

test.describe("the Sourcing tab's scan progress and stop reasons", () => {
  test("reports scan progress while running, then pool_exhausted with unknown credits, and hides the pass count once the version changes", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedApprovedChecklistRole(page, fixture.roleId, fixture.memberId);

    await requestRun(page);
    await settleSourcingScanPage(
      fixture.roleId,
      1,
      [matchRow(1), matchRow(2)],
      null,
    );
    await page.reload();

    await expect(
      page.getByText("Scanning… scanned 2 · 2 matches", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("2 scanned so far passed", { exact: true }),
    ).toBeVisible();

    const finished = await finishSourcingScanRun(fixture.roleId, 2);
    expect(finished.stopReason).toBe("pool_exhausted");
    await page.reload();

    await expect(
      page.getByText(
        "Scanned 2 · 2 matches, 0 near misses · credits unknown · stopped: the provider's pool was exhausted",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(
      page.getByText("2 scanned so far passed", { exact: true }),
    ).toBeVisible();

    // Removing the unrelated second pool filter appends a version; the
    // completed run still names the version it scanned, so its pass count
    // no longer applies to the (now different) current version.
    await page
      .getByRole("button", { name: "Remove Sales Development Representative" })
      .click();
    await expect(
      page.getByRole("alert").getByText(/Version 2 saved/u),
    ).toBeVisible();
    await page.reload();

    await expect(
      page.getByText("Currently an Account Executive", { exact: true }),
    ).toBeVisible();
    await expect(page.getByText(/scanned so far passed/u)).toHaveCount(0);
  });

  test("reports target_reached with known credits once the requested match count is met", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedApprovedChecklistRole(page, fixture.roleId, fixture.memberId);

    await selectMatchesToFind(page, "25");
    await requestRun(page);
    const rows = Array.from({ length: 25 }, (_, index) => matchRow(index + 1));
    await settleSourcingScanPage(fixture.roleId, 1, rows, 15_000);

    const finished = await finishSourcingScanRun(fixture.roleId, 2);
    expect(finished.stopReason).toBe("target_reached");
    await page.reload();

    await expect(
      page.getByText(
        "Scanned 25 · 25 matches, 0 near misses · 15.0 credits · stopped: reached the requested match count",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(
      page.getByText("25 scanned so far passed", { exact: true }),
    ).toBeVisible();
  });
});

test.describe("the Sourcing tab's scan progress at phone width", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test("renders the completed scan status without horizontal overflow and passes an accessibility scan", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedApprovedChecklistRole(page, fixture.roleId, fixture.memberId);

    await requestRun(page);
    await settleSourcingScanPage(fixture.roleId, 1, [matchRow(1)], 1_500);
    await finishSourcingScanRun(fixture.roleId, 2);
    await page.reload();

    await expect(page.getByText(/^Scanned 1 · 1 matches/u)).toBeVisible();

    const hasHorizontalOverflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth,
    );
    expect(hasHorizontalOverflow).toBe(false);

    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-scan-phone-axe-results",
      page,
      testInfo,
    });
  });
});

test.describe("the Sourcing tab's scan progress in dark mode", () => {
  test("renders the Run card and pass counts without contrast violations", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedApprovedChecklistRole(page, fixture.roleId, fixture.memberId);

    await requestRun(page);
    await settleSourcingScanPage(fixture.roleId, 1, [matchRow(1)], 1_500);
    await finishSourcingScanRun(fixture.roleId, 2);
    await page.emulateMedia({ colorScheme: "dark" });
    await page.reload();

    await expect(page.getByText(/^Scanned 1 · 1 matches/u)).toBeVisible();
    await expect(
      page.getByText("1 scanned so far passed", { exact: true }),
    ).toBeVisible();

    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-scan-dark-mode-axe-results",
      page,
      testInfo,
    });
  });
});
