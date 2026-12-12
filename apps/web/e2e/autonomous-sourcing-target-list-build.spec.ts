import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test as authenticatedTest } from "./authenticated-test";
import {
  createAutonomousSourcingTargetListBuildFixture,
  driveTargetListBuild,
  driveUnavailableTargetListBuild,
  readAutonomousSourcingCycleEvidence,
  readAutonomousSourcingTargetListBuildEvidence,
  readListedCompanyIdentity,
  targetListBuildJobType,
  type AutonomousSourcingTargetListBuildFixture,
} from "./autonomous-sourcing-cycle-fixture";
import type { AutonomousSourcingRole } from "./autonomous-sourcing-fixture";
import { expectHydrated } from "./hydration";
import { waitForLandmark } from "./landmarks";

const autonomous = englishMessages.Product.AutonomousSourcing;
const role = autonomous.role;
const companies = role.companies;
const listRoute = "/beta/autonomous-sourcing";
const requestedEvent =
  "provena/autonomous-sourcing-target-list.build.requested.v1";
const requestedAudit = "autonomous_sourcing.target_list_build_requested";

const test = authenticatedTest.extend<{
  fixture: AutonomousSourcingTargetListBuildFixture;
}>({
  fixture: async ({ syntheticSession }, provide) => {
    await provide(
      await createAutonomousSourcingTargetListBuildFixture(
        syntheticSession.ids.memberId,
      ),
    );
  },
});

const companiesLink = (page: Page): Locator =>
  page
    .getByRole("navigation", { name: role.nav.label })
    .getByRole("link", { exact: true, name: role.nav.companies });

const list = (page: Page): Locator =>
  page.getByRole("region", { exact: true, name: companies.tableLabel });

/** The rows of the list, after its header row. */
const rows = (page: Page): Locator =>
  list(page)
    .getByRole("row")
    .filter({ has: page.getByRole("cell") });

const rowOf = (page: Page, name: string): Locator =>
  rows(page).filter({ has: page.getByText(name, { exact: true }) });

const buildPanel = (page: Page): Locator =>
  page.getByRole("region", { exact: true, name: companies.build.heading });

const refreshButton = (page: Page): Locator =>
  page.getByRole("button", { exact: true, name: companies.refresh.button });

/** The status region of the build panel, where its sentences and the answer to Refresh are read. */
const says = (page: Page, sentence: string): Locator =>
  buildPanel(page).getByRole("status").filter({ hasText: sentence });

const first = (message: string) => message.split("{")[0] ?? message;

async function openCompanies(page: Page, target: AutonomousSourcingRole) {
  await page.goto(`${listRoute}/${target.roleId}/companies`);
  await waitForLandmark(
    page.getByRole("heading", { level: 1, name: target.roleTitle }),
  );
  await expectHydrated(companiesLink(page));
  await expectHydrated(refreshButton(page));
}

/** Presses Refresh from the keyboard, as a Member without a pointer does. */
async function refreshByKeyboard(page: Page) {
  await refreshButton(page).focus();
  await expect(refreshButton(page)).toBeFocused();
  await page.keyboard.press("Enter");
}

async function expectNoOverflow(page: Page) {
  const overflow = await page
    .locator('[data-slot="sidebar-inset"]')
    .evaluate((element) => element.scrollWidth - element.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}

test.describe("the target list build of a Role", () => {
  test("switching the engine on queues one build and opens the first cycle when it ends", async ({
    fixture,
    page,
  }) => {
    const target = await fixture.switchOn();
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(listRoute);
    await waitForLandmark(
      page.getByRole("heading", { level: 1, name: autonomous.title }),
    );
    const control = page.getByRole("switch", {
      name: autonomous.switchLabel.replace("{role}", target.roleTitle),
    });
    await expectHydrated(control);
    const written = page.waitForResponse(
      (candidate) =>
        candidate.request().method() === "POST" &&
        new URL(candidate.url()).pathname === listRoute,
    );
    await control.click();
    expect((await written).ok()).toBe(true);
    await expect(control).toBeChecked();

    const queued = await readAutonomousSourcingTargetListBuildEvidence(
      target.roleId,
    );
    expect(queued.builds).toEqual([
      {
        aiCostMicroUsd: 0,
        cycleStartOutcome: null,
        errorCode: null,
        openCycleOnFinish: true,
        openedCycle: false,
        status: "queued",
        trigger: "switch_on",
      },
    ]);
    expect(queued.jobRuns).toEqual([
      {
        jobType: targetListBuildJobType,
        status: "pending",
        workloadLane: "bulk",
      },
    ]);
    expect(queued.outboxEvents).toHaveLength(1);
    expect(queued.outboxEvents[0]?.eventType).toBe(requestedEvent);
    expect([...(queued.outboxEvents[0]?.payloadKeys ?? [])].sort()).toEqual(
      [
        "candidacyId",
        "causationId",
        "companyId",
        "correlationId",
        "outboxEventId",
        "recordId",
        "roleId",
        "schemaVersion",
      ].sort(),
    );
    expect(queued.auditActions).toEqual([requestedAudit]);
    expect(queued.lookups).toBe(0);
    expect(
      (await readAutonomousSourcingCycleEvidence(target.roleId)).cycles,
    ).toEqual([]);

    await openCompanies(page, target);
    await expect(says(page, first(companies.build.running))).toBeVisible();
    await expect(
      page.getByText(companies.building.description, { exact: true }),
    ).toBeVisible();
    await expect(list(page)).toHaveCount(0);

    await driveTargetListBuild(target.roleId, {
      recommended: [
        {
          confirmed: {
            domain: "basalt-synthetic.example.test",
            name: "Basalt Synthetic",
            providerCompanyId: "exa-basalt-synthetic",
          },
          domain: "basalt-synthetic.example.test",
          name: "Basalt Synthetic",
          reason: "Builds payment rails for marketplaces",
        },
        {
          confirmed: null,
          domain: "cinder-phantom.example.test",
          name: "Cinder Phantom",
          reason: "Runs a card network",
        },
      ],
    });
    await page.reload();
    await waitForLandmark(
      page.getByRole("heading", { level: 1, name: target.roleTitle }),
    );

    await expect(
      says(
        page,
        "1 added, 0 already listed, 1 name couldn't be confirmed, 0 companies excluded.",
      ),
    ).toBeVisible();
    await expect(says(page, companies.build.cycle.opened)).toBeVisible();
    // One source shows its group and its reason as separate cells.
    await expect(rowOf(page, "Basalt Synthetic")).toContainText(
      companies.groups.recommended,
    );
    await expect(rowOf(page, "Basalt Synthetic")).toContainText(
      "Builds payment rails for marketplaces",
    );
    const done = await readAutonomousSourcingTargetListBuildEvidence(
      target.roleId,
    );
    expect(done.builds).toMatchObject([
      {
        cycleStartOutcome: "opened",
        openedCycle: true,
        status: "completed",
        trigger: "switch_on",
      },
    ]);
    const cycles = await readAutonomousSourcingCycleEvidence(target.roleId);
    expect(cycles.cycles).toMatchObject([
      { cycleNumber: 1, requestedByMember: true, trigger: "switch_on" },
    ]);
  });

  test("Refresh by keyboard merges recommended companies into the list beside the Role Brain's", async ({
    fixture,
    page,
  }) => {
    const { names, role: target } = await fixture.merge();
    await page.setViewportSize({ width: 1280, height: 900 });
    await openCompanies(page, target);
    await expect(rows(page)).toHaveCount(1);
    await expect(says(page, companies.build.none)).toBeVisible();

    await refreshByKeyboard(page);

    await expect(says(page, companies.refresh.requested)).toBeVisible();
    const queued = await readAutonomousSourcingTargetListBuildEvidence(
      target.roleId,
    );
    expect(queued.builds).toMatchObject([
      { openCycleOnFinish: false, status: "queued", trigger: "member_refresh" },
    ]);
    expect(queued.outboxEvents).toHaveLength(1);
    expect(queued.auditActions).toEqual([requestedAudit]);

    const listed = await readListedCompanyIdentity(target.roleId, names.listed);
    await driveTargetListBuild(target.roleId, {
      recommended: [
        {
          confirmed: listed,
          domain: listed.domain,
          name: names.listed,
          reason: "Recommended for payments depth",
        },
        {
          confirmed: {
            domain: "basalt-synthetic.example.test",
            name: names.added,
            providerCompanyId: "exa-basalt-synthetic",
          },
          domain: "basalt-synthetic.example.test",
          name: names.added,
          reason: "Hires the same engineers",
        },
        {
          confirmed: null,
          domain: "cinder-phantom.example.test",
          name: names.unconfirmed,
          reason: "Runs a card network",
        },
      ],
    });
    await page.reload();
    await waitForLandmark(
      page.getByRole("heading", { level: 1, name: target.roleTitle }),
    );

    await expect(
      says(
        page,
        "1 added, 1 already listed, 1 name couldn't be confirmed, 0 companies excluded.",
      ),
    ).toBeVisible();
    await expect(rows(page)).toHaveCount(2);
    // One company in two groups is one row with both reasons.
    const merged = rowOf(page, names.listed);
    await expect(merged).toContainText(
      `${companies.groups.mentioned}: ${names.listed}`,
    );
    await expect(merged).toContainText(
      `${companies.groups.recommended}: Recommended for payments depth`,
    );
    // One source shows its group and its reason as separate cells.
    await expect(rowOf(page, names.added)).toContainText(
      companies.groups.recommended,
    );
    await expect(rowOf(page, names.added)).toContainText(
      "Hires the same engineers",
    );
    await expect(page.getByText(names.unconfirmed)).toHaveCount(0);

    const done = await readAutonomousSourcingTargetListBuildEvidence(
      target.roleId,
    );
    expect(done.targets).toEqual([
      {
        groups: ["mentioned", "recommended"],
        name: names.listed,
        pinned: false,
        removed: false,
      },
      {
        groups: ["recommended"],
        name: names.added,
        pinned: false,
        removed: false,
      },
    ]);
    expect(done.builds).toMatchObject([
      { cycleStartOutcome: null, openedCycle: false, status: "completed" },
    ]);
    expect(done.lookups).toBe(3);
    expect(
      (await readAutonomousSourcingCycleEvidence(target.roleId)).cycles,
    ).toHaveLength(1);
  });

  test("a second press from a stale page is told a build is running and writes nothing more", async ({
    fixture,
    page,
  }) => {
    const target = await fixture.race();
    await page.setViewportSize({ width: 1280, height: 900 });
    await openCompanies(page, target);
    const other = await page.context().newPage();
    await other.setViewportSize({ width: 1280, height: 900 });
    await openCompanies(other, target);

    await refreshByKeyboard(page);
    await expect(says(page, companies.refresh.requested)).toBeVisible();
    await refreshByKeyboard(other);

    await expect(says(other, companies.refresh.running)).toBeVisible();
    const evidence = await readAutonomousSourcingTargetListBuildEvidence(
      target.roleId,
    );
    expect(evidence.builds).toHaveLength(1);
    expect(evidence.jobRuns).toHaveLength(1);
    expect(evidence.outboxEvents).toHaveLength(1);
    expect(evidence.auditActions).toEqual([requestedAudit]);
    await other.close();
  });

  test("a build that fails leaves the empty list named and says why", async ({
    fixture,
    page,
  }) => {
    const target = await fixture.failed();
    await page.setViewportSize({ width: 1280, height: 900 });
    await openCompanies(page, target);
    await expect(
      page.getByText(companies.empty.title, { exact: true }),
    ).toBeVisible();

    await refreshByKeyboard(page);
    await expect(says(page, companies.refresh.requested)).toBeVisible();
    await expect(
      page.getByText(companies.building.description, { exact: true }),
    ).toBeVisible();

    await driveUnavailableTargetListBuild(target.roleId);
    await page.reload();
    await waitForLandmark(
      page.getByRole("heading", { level: 1, name: target.roleTitle }),
    );

    await expect(
      page.getByText(companies.buildFailed.description, { exact: true }),
    ).toBeVisible();
    await expect(
      says(
        page,
        `The last build failed (${companies.build.reasons.prompt_unavailable}). The list below is unchanged.`,
      ),
    ).toBeVisible();
    await expect(list(page)).toHaveCount(0);
    const evidence = await readAutonomousSourcingTargetListBuildEvidence(
      target.roleId,
    );
    expect(evidence.builds).toMatchObject([
      {
        aiCostMicroUsd: 0,
        errorCode: "prompt_unavailable",
        openedCycle: false,
        status: "failed",
        trigger: "member_refresh",
      },
    ]);
    expect(evidence.targets).toEqual([]);
    expect(evidence.lookups).toBe(0);
    // Refresh stays available to try again.
    await expect(refreshButton(page)).toBeEnabled();
  });

  test("Refresh is disabled with its reason for a Role whose approved Role Brain has no seniority band", async ({
    fixture,
    page,
  }) => {
    const target = await fixture.noBand();
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`${listRoute}/${target.roleId}/companies`);
    await waitForLandmark(
      page.getByRole("heading", { level: 1, name: target.roleTitle }),
    );

    await expect(refreshButton(page)).toBeDisabled();
    await expect(refreshButton(page)).toHaveAccessibleDescription(
      companies.refresh.blockers.seniority_band_missing,
    );
    await expect(
      page.getByText(companies.refresh.blockers.seniority_band_missing),
    ).toBeVisible();
    const evidence = await readAutonomousSourcingTargetListBuildEvidence(
      target.roleId,
    );
    expect(evidence.builds).toEqual([]);
    expect(evidence.auditActions).toEqual([]);
  });

  test("a rebuild leaves a pinned company pinned and a removed company removed", async ({
    fixture,
    page,
  }) => {
    const { names, role: target } = await fixture.kept();
    await page.setViewportSize({ width: 1280, height: 900 });
    await openCompanies(page, target);
    await expect(
      rowOf(page, names.pinned).getByText(companies.badges.pinned, {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      rowOf(page, names.removed).getByText(companies.badges.removed, {
        exact: true,
      }),
    ).toBeVisible();

    await refreshByKeyboard(page);
    await expect(says(page, companies.refresh.requested)).toBeVisible();
    const pinned = await readListedCompanyIdentity(target.roleId, names.pinned);
    const removed = await readListedCompanyIdentity(
      target.roleId,
      names.removed,
    );
    await driveTargetListBuild(target.roleId, {
      recommended: [
        {
          confirmed: pinned,
          domain: pinned.domain,
          name: names.pinned,
          reason: "Recommended again",
        },
        {
          confirmed: removed,
          domain: removed.domain,
          name: names.removed,
          reason: "Recommended despite its removal",
        },
        {
          confirmed: {
            domain: "garnet-synthetic.example.test",
            name: names.added,
            providerCompanyId: "exa-garnet-synthetic",
          },
          domain: "garnet-synthetic.example.test",
          name: names.added,
          reason: "A new neighbour",
        },
      ],
    });
    await page.reload();
    await waitForLandmark(
      page.getByRole("heading", { level: 1, name: target.roleTitle }),
    );

    await expect(says(page, "1 added,")).toBeVisible();
    await expect(
      rowOf(page, names.pinned).getByText(companies.badges.pinned, {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      rowOf(page, names.removed).getByText(companies.badges.removed, {
        exact: true,
      }),
    ).toBeVisible();
    // One source shows its group and its reason as separate cells.
    await expect(rowOf(page, names.added)).toContainText(
      companies.groups.recommended,
    );
    await expect(rowOf(page, names.added)).toContainText("A new neighbour");
    const done = await readAutonomousSourcingTargetListBuildEvidence(
      target.roleId,
    );
    // Ordered by name: Ember, Flint, Garnet, Hazel.
    expect(done.targets).toEqual([
      {
        groups: ["mentioned", "recommended"],
        name: names.pinned,
        pinned: true,
        removed: false,
      },
      {
        groups: ["mentioned"],
        name: names.plain,
        pinned: false,
        removed: false,
      },
      {
        groups: ["recommended"],
        name: names.added,
        pinned: false,
        removed: false,
      },
      {
        groups: ["mentioned"],
        name: names.removed,
        pinned: false,
        removed: true,
      },
    ]);
  });

  test("fits a phone and has no accessibility violations at 320, 390 and 1280 pixels", async ({
    fixture,
    page,
  }, testInfo) => {
    const { name, role: target } = await fixture.view();
    await page.setViewportSize({ width: 1280, height: 900 });
    await openCompanies(page, target);
    await refreshByKeyboard(page);
    await expect(says(page, companies.refresh.requested)).toBeVisible();
    await driveTargetListBuild(target.roleId, {
      recommended: [
        {
          confirmed: null,
          domain: "cinder-phantom.example.test",
          name: "Cinder Phantom",
          reason: "Runs a card network",
        },
      ],
    });

    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: width === 1280 ? 900 : 700 });
      await openCompanies(page, target);
      await expect(
        says(
          page,
          "0 added, 0 already listed, 1 name couldn't be confirmed, 0 companies excluded.",
        ),
      ).toBeVisible();
      await expect(rowOf(page, name)).toBeVisible();
      await expectNoOverflow(page);
      await expectNoAccessibilityViolations({
        attachmentName: `autonomous-sourcing-target-list-build-${width}`,
        page,
        testInfo,
      });
    }
  });
});
