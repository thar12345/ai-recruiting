import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test as authenticatedTest } from "./authenticated-test";
import type { AutonomousSourcingRole } from "./autonomous-sourcing-fixture";
import {
  createAutonomousSourcingCycleFixture,
  createAutonomousSourcingNoBandRoleFixture,
  readAutonomousSourcingCycleEvidence,
  seedActiveSearchRun,
  settleCycleWithCompanies,
  type AutonomousSourcingCycleFixture,
} from "./autonomous-sourcing-cycle-fixture";
import { expectHydrated } from "./hydration";
import { waitForLandmark } from "./landmarks";

const copy = englishMessages.Product.AutonomousSourcing;
const role = copy.role;
const listRoute = "/beta/autonomous-sourcing";

const test = authenticatedTest.extend<{
  fixture: AutonomousSourcingCycleFixture;
}>({
  fixture: async ({ syntheticSession }, provide) => {
    await provide(
      await createAutonomousSourcingCycleFixture(syntheticSession.ids.memberId),
    );
  },
});

const rolePath = (target: AutonomousSourcingRole) =>
  `${listRoute}/${target.roleId}`;
/**
 * The button that starts a cycle: Start cycle until a cycle has run since the
 * switch, then Run next cycle now.
 */
const startButton = (page: Page): Locator =>
  page.getByRole("button", {
    name: new RegExp(`^(${role.start}|${role.runNow})$`, "u"),
  });

/** The sentence of a cycle state, with its number filled in. */
function cycleSentence(
  key: "queued" | "planning" | "searching" | "judging" | "completed",
  number: number,
): string {
  return role.cycle[key].replace("{number, number, integer}", String(number));
}

/** The sentence inside the live status region, which hidden route copies never join. */
function cycleLine(
  page: Page,
  key: "queued" | "planning" | "searching" | "judging" | "completed",
  number: number,
): Locator {
  return page.getByRole("status").getByText(cycleSentence(key, number));
}

async function openRole(page: Page, target: AutonomousSourcingRole) {
  await page.goto(`${rolePath(target)}/companies`);
  await waitForLandmark(
    page.getByRole("heading", { level: 1, name: target.roleTitle }),
  );
  await expectHydrated(startButton(page));
}

/** Wait on the response that proves the write instead of sleeping. */
async function start(page: Page, target: AutonomousSourcingRole) {
  const response = page.waitForResponse(
    (candidate) =>
      candidate.request().method() === "POST" &&
      new URL(candidate.url()).pathname.startsWith(rolePath(target)),
  );
  await startButton(page).click();
  expect((await response).ok()).toBe(true);
}

test.describe("starting an autonomous sourcing cycle", () => {
  test("opens a Role from the list and lands on its empty review queue", async ({
    fixture,
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(listRoute);
    await waitForLandmark(
      page.getByRole("heading", { level: 1, name: copy.title }),
    );
    const link = page.getByRole("link", {
      name: fixture.readyRole.roleTitle,
    });
    await expectHydrated(link);

    await link.click();

    await expect(page).toHaveURL(`${rolePath(fixture.readyRole)}/review`);
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: fixture.readyRole.roleTitle,
      }),
    ).toBeVisible();
    const nav = page.getByRole("navigation", { name: role.nav.label });
    await expect(
      nav.getByRole("link", { exact: true, name: role.nav.review }),
    ).toHaveAttribute("aria-current", "page");
    await expect(page.getByText(role.cycle.none)).toBeVisible();
    await expect(page.getByText(role.review.empty.title)).toBeVisible();
    await expect(startButton(page)).toBeEnabled();

    await nav
      .getByRole("link", { exact: true, name: role.nav.companies })
      .click();

    await expect(page).toHaveURL(`${rolePath(fixture.readyRole)}/companies`);
    await expect(page.getByText(role.companies.empty.title)).toBeVisible();
  });

  test("opens the Role's address and goes to its Review page", async ({
    fixture,
    page,
  }) => {
    await page.goto(rolePath(fixture.readyRole));

    await expect(page).toHaveURL(`${rolePath(fixture.readyRole)}/review`);
  });

  test("starts a cycle, shows it queued and stores one request", async ({
    fixture,
    page,
  }) => {
    await openRole(page, fixture.readyRole);

    await start(page, fixture.readyRole);

    await expect(cycleLine(page, "queued", 1)).toBeVisible();
    await expect(startButton(page)).toBeDisabled();
    await expect(startButton(page)).toHaveAccessibleDescription(
      role.blockers.cycle_active,
    );
    const evidence = await readAutonomousSourcingCycleEvidence(
      fixture.readyRole.roleId,
    );
    expect(evidence.auditActions).toEqual([
      "autonomous_sourcing.cycle_requested",
    ]);
    expect(evidence.idempotencyRecords).toBe(1);
    expect(evidence.cycles).toEqual([
      {
        cycleNumber: 1,
        pinnedToApprovedBrain: true,
        pinnedToPolicy: true,
        requestedByMember: true,
        status: "queued",
        trigger: "manual",
      },
    ]);
    expect(
      evidence.jobRuns.map(({ jobType, workloadLane }) => [
        jobType,
        workloadLane,
      ]),
    ).toEqual([["run-autonomous-sourcing-cycle-v1", "bulk"]]);
    expect(
      evidence.outboxEvents.map(({ eventType, payloadKeys }) => [
        eventType,
        payloadKeys,
      ]),
    ).toEqual([
      [
        "provena/autonomous-sourcing-cycle.requested.v1",
        [
          "candidacyId",
          "causationId",
          "companyId",
          "correlationId",
          "outboxEventId",
          "recordId",
          "roleId",
          "schemaVersion",
        ],
      ],
    ]);
  });

  test("follows the cycle to Completed and lists the companies it built", async ({
    fixture,
    page,
  }) => {
    await openRole(page, fixture.readyRole);
    await start(page, fixture.readyRole);
    await expect(cycleLine(page, "queued", 1)).toBeVisible();

    const settled = await settleCycleWithCompanies(fixture.readyRole.roleId);

    // The page asks for itself every five seconds while the cycle is open.
    await expect(cycleLine(page, "completed", 1)).toBeVisible({
      timeout: 20_000,
    });
    // A cycle has run since the switch, so the button reads Run next cycle now, and
    // no decision has been made since: it says how many more it needs.
    await expect(startButton(page)).toHaveText(role.runNow);
    await expect(startButton(page)).toBeDisabled();
    await expect(startButton(page)).toHaveAccessibleDescription(
      "Decide 10 more results to run the next cycle now. It also starts by itself once 80% of the last cycle's results are decided.",
    );
    const list = page.getByRole("region", {
      exact: true,
      name: role.companies.tableLabel,
    });
    const identified = list.getByRole("row", { name: /Stripe, Inc\./u });
    await expect(identified).toContainText(settled.identifiedDomain);
    await expect(identified).toContainText(role.companies.groups.mentioned);
    await expect(identified).toContainText("Stripe, payments infrastructure");
    await expect(identified).toContainText(role.companies.status.notSearched);
    const notIdentified = list.getByRole("row", { name: /Quill Data/u });
    await expect(notIdentified).toContainText(role.companies.groups.mentioned);
    await expect(notIdentified).toContainText(role.companies.reasons.no_match);
    await expect(
      page.getByText(role.cycle.cost.replace("{cost, number, usd}", "$0.01")),
    ).toBeVisible();
  });

  const blockedRoles = [
    ["a Role whose switch is off", "switchedOffRole", "not_enabled"],
    [
      "a Role whose Role Brain names no company",
      "noTargetsRole",
      "no_target_companies",
    ],
    ["a Role at its monthly cap", "cappedRole", "monthly_cap_reached"],
    ["a Role with a cycle still running", "runningRole", "cycle_active"],
  ] as const;
  for (const [label, key, blocker] of blockedRoles) {
    test(`disables Start cycle with its reason for ${label}`, async ({
      fixture,
      page,
    }) => {
      const target = fixture[key];
      await page.goto(`${rolePath(target)}/companies`);
      await waitForLandmark(
        page.getByRole("heading", { level: 1, name: target.roleTitle }),
      );

      await expect(startButton(page)).toBeDisabled();
      await expect(startButton(page)).toHaveAccessibleDescription(
        role.blockers[blocker],
      );
      await expect(page.getByText(role.blockers[blocker])).toBeVisible();
      expect(
        (await readAutonomousSourcingCycleEvidence(target.roleId)).auditActions,
      ).toEqual([]);
    });
  }

  test("disables Start cycle with its reason for a Role whose approved Role Brain has no seniority band", async ({
    page,
    syntheticSession,
  }) => {
    const target = await createAutonomousSourcingNoBandRoleFixture(
      syntheticSession.ids.memberId,
    );
    await page.goto(`${rolePath(target)}/companies`);
    await waitForLandmark(
      page.getByRole("heading", { level: 1, name: target.roleTitle }),
    );

    await expect(startButton(page)).toBeDisabled();
    await expect(startButton(page)).toHaveAccessibleDescription(
      role.blockers.seniority_band_missing,
    );
    await expect(
      page.getByText(role.blockers.seniority_band_missing),
    ).toBeVisible();
    await expect(
      page.getByText(role.advance.seniority_band_missing),
    ).toBeVisible();
    expect(
      (await readAutonomousSourcingCycleEvidence(target.roleId)).auditActions,
    ).toEqual([]);
  });

  test("says a cycle is searching, and keeps Start cycle off while it does", async ({
    fixture,
    page,
  }) => {
    await openRole(page, fixture.searchingRole);

    await expect(cycleLine(page, "searching", 1)).toBeVisible();
    await expect(startButton(page)).toBeDisabled();
    await expect(startButton(page)).toHaveAccessibleDescription(
      role.blockers.cycle_active,
    );
  });

  test("explains a cycle that stopped because a normal search stayed active", async ({
    fixture,
    page,
  }) => {
    await openRole(page, fixture.searchStoppedRole);

    await expect(
      page
        .getByRole("status")
        .getByText(role.cycle.stopped.sourcing_search_active),
    ).toBeVisible();
    await expect(cycleLine(page, "completed", 1)).toBeVisible();
  });

  test("says a cycle is judging the profiles it found, and keeps Start cycle off while it does", async ({
    fixture,
    page,
  }) => {
    await openRole(page, fixture.judgingRole);

    await expect(cycleLine(page, "judging", 1)).toBeVisible();
    await expect(startButton(page)).toBeDisabled();
    await expect(startButton(page)).toHaveAccessibleDescription(
      role.blockers.cycle_active,
    );
  });

  test("says a cycle that ended before the judging step was switched on is not available", async ({
    fixture,
    page,
  }) => {
    await openRole(page, fixture.judgeUnavailableRole);

    await expect(
      page
        .getByRole("status")
        .getByText(role.cycle.stopped.judge_prompt_unavailable, {
          exact: true,
        }),
    ).toBeVisible();
    await expect(cycleLine(page, "completed", 1)).toBeVisible();
  });

  test("refuses to start while a search runs on the Role, started after the page loaded", async ({
    fixture,
    page,
    syntheticSession,
  }) => {
    await openRole(page, fixture.searchRole);
    await seedActiveSearchRun(
      fixture.searchRole.roleId,
      syntheticSession.ids.memberId,
    );

    await startButton(page).click();

    await expect(
      page.getByText(role.blockers.sourcing_search_active).first(),
    ).toBeVisible();
    await expect(startButton(page)).toBeDisabled();
    const evidence = await readAutonomousSourcingCycleEvidence(
      fixture.searchRole.roleId,
    );
    expect(evidence.cycles).toEqual([]);
    expect(evidence.auditActions).toEqual([]);
  });

  test("refuses a second cycle started from another tab, and stores one", async ({
    fixture,
    page,
  }) => {
    await openRole(page, fixture.readyRole);
    const other = await page.context().newPage();
    await openRole(other, fixture.readyRole);
    await start(other, fixture.readyRole);
    await expect(cycleLine(other, "queued", 1)).toBeVisible();

    await startButton(page).click();

    await expect(
      page.getByText(role.blockers.cycle_active).first(),
    ).toBeVisible();
    const evidence = await readAutonomousSourcingCycleEvidence(
      fixture.readyRole.roleId,
    );
    expect(evidence.cycles).toHaveLength(1);
    expect(evidence.auditActions).toEqual([
      "autonomous_sourcing.cycle_requested",
    ]);
    await other.close();
  });

  test("fits a phone and has no accessibility violations", async ({
    fixture,
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await openRole(page, fixture.readyRole);

    const overflow = await page
      .locator('[data-slot="sidebar-inset"]')
      .evaluate((element) => element.scrollWidth - element.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    await expectNoAccessibilityViolations({
      attachmentName: "autonomous-sourcing-cycle-phone",
      page,
      testInfo,
    });
  });

  for (const [label, key, attachment] of [
    ["a searching cycle", "searchingRole", "searching"],
    [
      "a cycle stopped by a normal search",
      "searchStoppedRole",
      "search-stopped",
    ],
    ["a judging cycle", "judgingRole", "judging"],
    [
      "a cycle that ended before the judging step was on",
      "judgeUnavailableRole",
      "judge-unavailable",
    ],
  ] as const) {
    test(`fits a phone with no accessibility violations for ${label}`, async ({
      fixture,
      page,
    }, testInfo) => {
      await page.setViewportSize({ width: 320, height: 700 });
      await openRole(page, fixture[key]);

      const overflow = await page
        .locator('[data-slot="sidebar-inset"]')
        .evaluate((element) => element.scrollWidth - element.clientWidth);
      expect(overflow).toBeLessThanOrEqual(1);
      await expectNoAccessibilityViolations({
        attachmentName: `autonomous-sourcing-cycle-${attachment}-phone`,
        page,
        testInfo,
      });
    });
  }

  test("lists companies at phone width with no accessibility violations", async ({
    fixture,
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await openRole(page, fixture.readyRole);
    await start(page, fixture.readyRole);
    await settleCycleWithCompanies(fixture.readyRole.roleId);
    await page.reload();
    await expect(cycleLine(page, "completed", 1)).toBeVisible();
    await expect(
      page.getByRole("region", {
        exact: true,
        name: role.companies.tableLabel,
      }),
    ).toBeVisible();

    const overflow = await page
      .locator('[data-slot="sidebar-inset"]')
      .evaluate((element) => element.scrollWidth - element.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    await expectNoAccessibilityViolations({
      attachmentName: "autonomous-sourcing-cycle-companies-phone",
      page,
      testInfo,
    });
  });

  test.describe("in dark mode", () => {
    test.use({ colorScheme: "dark" });

    test("has no accessibility violations", async ({
      fixture,
      page,
    }, testInfo) => {
      await openRole(page, fixture.cappedRole);

      await expectNoAccessibilityViolations({
        attachmentName: "autonomous-sourcing-cycle-dark",
        page,
        testInfo,
      });
    });
  });
});
