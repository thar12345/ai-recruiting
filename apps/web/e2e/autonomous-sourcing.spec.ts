import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test as authenticatedTest } from "./authenticated-test";
import { readAutonomousSourcingTargetListBuildEvidence } from "./autonomous-sourcing-cycle-fixture";
import {
  archiveRole,
  clearCompanyBrainVersion,
  createAutonomousSourcingFixture,
  createSeniorityBandFixture,
  moveRoleToRolePersonas,
  readAutonomousSourcingEvidence,
  replaceRoleBrainWithBandlessVersion,
  withdrawRoleBrainApproval,
  type AutonomousSourcingFixture,
  type AutonomousSourcingRole,
} from "./autonomous-sourcing-fixture";
import {
  expectedSeedRows,
  policyGroups,
} from "./autonomous-sourcing-policy-expectations";
import { expectHydrated } from "./hydration";
import { roleOverview, waitForLandmark } from "./landmarks";

const copy = englishMessages.Product.AutonomousSourcing;
const brain = englishMessages.Product.Role.overview.brain;
const settings = copy.settings;
const sidebar = englishMessages.Product.Chat.shell.sidebar;
const shell = englishMessages.Product.Shell;
const route = "/beta/autonomous-sourcing";
const homeCompanyNamePrefix = "A0 Sourcing Home";

const test = authenticatedTest.extend<{
  bandFixture: Awaited<ReturnType<typeof createSeniorityBandFixture>>;
  fixture: AutonomousSourcingFixture;
}>({
  bandFixture: async ({ syntheticSession }, provide) => {
    await provide(
      await createSeniorityBandFixture(
        syntheticSession.ids.memberId,
        homeCompanyNamePrefix,
      ),
    );
  },
  fixture: async ({ syntheticSession }, provide) => {
    await provide(
      await createAutonomousSourcingFixture(
        syntheticSession.ids.memberId,
        homeCompanyNamePrefix,
      ),
    );
  },
});

function switchFor(page: Page, role: AutonomousSourcingRole): Locator {
  return page.getByRole("switch", {
    name: copy.switchLabel.replace("{role}", role.roleTitle),
  });
}

/** The row of a Role, found through its own switch so another Role's copy never matches. */
function rowOf(page: Page, role: AutonomousSourcingRole): Locator {
  return page.getByRole("row").filter({
    has: page.getByRole("switch", {
      name: copy.switchLabel.replace("{role}", role.roleTitle),
    }),
  });
}

async function settle(page: Page, role: AutonomousSourcingRole) {
  await waitForLandmark(
    page.getByRole("heading", { level: 1, name: copy.title }),
  );
  const control = switchFor(page, role);
  await expect(control).toBeVisible();
  await expectHydrated(control);
  return control;
}

async function openPage(page: Page, role: AutonomousSourcingRole) {
  await page.goto(route);
  return settle(page, role);
}

/** Wait on the Server Action response that proves a form's write instead of sleeping. */
async function submitServerAction(page: Page, button: Locator): Promise<void> {
  const response = page.waitForResponse((candidate) => {
    const request = candidate.request();
    return request.method() === "POST" && "next-action" in request.headers();
  });
  await button.click();
  expect((await response).ok()).toBe(true);
}

/** Wait on the response that proves the write instead of sleeping. */
async function toggle(page: Page, control: Locator): Promise<void> {
  const response = page.waitForResponse(
    (candidate) =>
      candidate.request().method() === "POST" &&
      new URL(candidate.url()).pathname === route,
  );
  await control.click();
  expect((await response).ok()).toBe(true);
}

/**
 * The panel is the page's only card. Its axe scan is scoped to it: the story has opened every group
 * by then, and a scan of the 500 Role rows above it, which the specs before this one leave behind and
 * which the page's own accessibility stories already scan, outlasts the story's time limit at 1280 px.
 */
const panelSelector = '[data-slot="card"]';

function panelOf(page: Page): Locator {
  return page.getByRole("region", { name: settings.title });
}

/** A group of the panel: its heading, the button inside it, and the container that holds its rows. */
function groupOf(panel: Locator, title: string) {
  const heading = panel.getByRole("heading", {
    level: 3,
    name: new RegExp(`^${title}`, "u"),
  });
  return {
    content: heading.locator("xpath=.."),
    heading,
    trigger: heading.getByRole("button"),
  };
}

async function expectNoOverflow(page: Page): Promise<void> {
  const overflow = await page
    .locator('[data-slot="sidebar-inset"]')
    .evaluate((element) => element.scrollWidth - element.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}

async function attachScreenshot(
  page: Page,
  testInfo: Parameters<typeof expectNoAccessibilityViolations>[0]["testInfo"],
  name: string,
): Promise<void> {
  const path = testInfo.outputPath(`${name}.png`);
  await page.screenshot({ fullPage: true, path });
  await testInfo.attach(name, { contentType: "image/png", path });
}

/** Opens one group and proves each of its rows: label, value and when a change takes effect. */
async function openGroupAndExpectRows(
  panel: Locator,
  group: (typeof policyGroups)[number],
): Promise<void> {
  const { content, trigger } = groupOf(panel, group.title);
  await expectHydrated(trigger);
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  await trigger.click();
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  const rows = expectedSeedRows(group.group);
  await expect(content.getByRole("term")).toHaveText(
    rows.map((row) => row.label),
  );
  await expect(content.locator("dd > span:nth-child(1)")).toHaveText(
    rows.map((row) => row.value),
  );
  await expect(content.locator("dd > span:nth-child(2)")).toHaveText(
    rows.map((row) => row.appliesAt),
  );
}

test.describe("autonomous sourcing under Beta", () => {
  test("opens from the sidebar Beta link and marks it as the current page", async ({
    fixture,
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/chat");
    const beta = page.getByRole("navigation", {
      name: sidebar.betaNavigationLabel,
    });
    await expect(beta).toBeVisible();
    await expect(beta.getByRole("link")).toHaveCount(2);
    const link = beta.getByRole("link", { name: shell.autonomousSourcing });
    await expectHydrated(link);

    await link.click();

    await expect(page).toHaveURL(route);
    await expect(
      page.getByRole("heading", { level: 1, name: copy.title }),
    ).toBeVisible();
    await expect(link).toHaveAttribute("aria-current", "page");
    await expect(switchFor(page, fixture.readyRole)).toBeVisible();
  });

  test("lists active Roles only, with the reason a Role cannot be switched on", async ({
    bandFixture,
    fixture,
    page,
  }) => {
    await openPage(page, fixture.readyRole);

    await expect(switchFor(page, fixture.readyRole)).toBeEnabled();
    await expect(switchFor(page, fixture.draftRole)).toHaveCount(0);
    await expect(switchFor(page, fixture.pausedRole)).toHaveCount(0);
    const unapproved = switchFor(page, fixture.unapprovedRole);
    await expect(unapproved).toHaveAttribute("aria-disabled", "true");
    await expect(
      rowOf(page, fixture.unapprovedRole).getByText(
        copy.readiness.role_brain_not_approved,
      ),
    ).toBeVisible();
    const noCompanyBrain = switchFor(page, fixture.noCompanyBrainRole);
    await expect(noCompanyBrain).toHaveAttribute("aria-disabled", "true");
    await expect(
      rowOf(page, fixture.noCompanyBrainRole).getByText(
        copy.readiness.company_brain_missing,
      ),
    ).toBeVisible();
    const noBand = switchFor(page, bandFixture.noBandRole);
    await expect(noBand).toHaveAttribute("aria-disabled", "true");
    await expect(
      rowOf(page, bandFixture.noBandRole).getByText(
        copy.readiness.seniority_band_missing,
      ),
    ).toBeVisible();
    expect(
      (await readAutonomousSourcingEvidence(fixture.unapprovedRole.roleId))
        .auditActions,
    ).toEqual([]);
    expect(
      (await readAutonomousSourcingEvidence(bandFixture.noBandRole.roleId))
        .auditActions,
    ).toEqual([]);
  });

  test("switches a Role on once its Role Brain has a seniority band saved and approved", async ({
    bandFixture,
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const { roleId } = bandFixture.noBandRole;
    const blocked = await openPage(page, bandFixture.noBandRole);
    await expect(blocked).toHaveAttribute("aria-disabled", "true");

    await page.goto(`/roles/${roleId}`);
    await waitForLandmark(roleOverview(page));
    const brainCard = roleOverview(page)
      .locator('[data-slot="card"]')
      .filter({ hasText: brain.title });
    await expect(brainCard.getByText(brain.band.missing)).toBeVisible();
    await expectHydrated(
      brainCard.getByRole("button", {
        name: brain.editSection.replace("{section}", brain.sections.seniority),
      }),
    );

    await brainCard
      .getByRole("button", {
        name: brain.editSection.replace("{section}", brain.sections.seniority),
      })
      .click();
    const editor = page.getByRole("dialog", {
      name: brain.review.editDialog.title.replace(
        "{section}",
        brain.sections.seniority,
      ),
    });
    const chooseLevel = async (label: string, level: string) => {
      await editor.getByRole("combobox", { name: label }).click();
      await page.getByRole("option", { exact: true, name: level }).click();
    };
    // A band with only some of its values cannot be saved, and says what is missing.
    await editor.getByLabel(brain.band.edit.yearsMin).fill("3");
    await expect(
      editor.getByText(brain.band.edit.problems.incomplete),
    ).toBeVisible();
    await expect(
      editor.getByRole("button", { name: brain.saveSection }),
    ).toBeDisabled();
    await attachScreenshot(page, testInfo, "seniority-band-editor-phone");
    await expectNoAccessibilityViolations({
      attachmentName: "seniority-band-editor-phone-axe-results",
      page,
      testInfo,
    });
    await chooseLevel(brain.band.edit.levelMin, brain.band.levels.mid);
    await chooseLevel(brain.band.edit.levelMax, brain.band.levels.senior);
    await editor.getByLabel(brain.band.edit.yearsMin).fill("3");
    await editor.getByLabel(brain.band.edit.yearsMax).fill("10");
    await submitServerAction(
      page,
      editor.getByRole("button", { name: brain.saveSection }),
    );
    await expect(brainCard.getByText("Draft (v2)")).toBeVisible();
    await expect(
      brainCard.getByRole("group", { name: brain.band.title }),
    ).toContainText(
      brain.band.levelRange
        .replace("{min}", brain.band.levels.mid)
        .replace("{max}", brain.band.levels.senior),
    );

    await brainCard.getByRole("button", { name: brain.approve }).click();
    await submitServerAction(
      page,
      page
        .getByRole("dialog", { name: brain.approvalDialog.title })
        .getByRole("button", { name: brain.approvalDialog.confirm }),
    );
    await expect(brainCard.getByText("Approved (v2)")).toBeVisible();

    const control = await openPage(page, bandFixture.noBandRole);
    await expect(control).toBeEnabled();
    await toggle(page, control);
    await expect(control).toBeChecked();
    expect(await readAutonomousSourcingEvidence(roleId)).toMatchObject({
      auditActions: ["autonomous_sourcing.enabled"],
      enabled: true,
      lockVersion: 1,
    });
  });

  test("switches a Role on and off, stores each change once and keeps it across a reload", async ({
    fixture,
    page,
  }) => {
    const { roleId } = fixture.readyRole;
    const control = await openPage(page, fixture.readyRole);
    await expect(control).not.toBeChecked();

    await toggle(page, control);
    await expect(control).toBeChecked();
    await expect(
      rowOf(page, fixture.readyRole).getByText(
        copy.saved.on.replace("{role}", fixture.readyRole.roleTitle),
      ),
    ).toBeVisible();

    await page.reload();
    const reloaded = await settle(page, fixture.readyRole);
    await expect(reloaded).toBeChecked();
    expect(await readAutonomousSourcingEvidence(roleId)).toEqual({
      auditActions: ["autonomous_sourcing.enabled"],
      enabled: true,
      idempotencyRecords: 1,
      lockVersion: 1,
      outboxEvents: 0,
    });
    // Switching on also asks for the list build, keyed to the build and not the
    // Role, so the Role's own outbox count above stays zero.
    const queued = await readAutonomousSourcingTargetListBuildEvidence(roleId);
    expect(queued.builds).toMatchObject([
      { openCycleOnFinish: true, status: "queued", trigger: "switch_on" },
    ]);
    expect(queued.outboxEvents).toHaveLength(1);
    expect(queued.jobRuns).toHaveLength(1);
    expect(queued.auditActions).toEqual([
      "autonomous_sourcing.target_list_build_requested",
    ]);

    await toggle(page, reloaded);
    await expect(reloaded).not.toBeChecked();
    await page.reload();
    await expect(await settle(page, fixture.readyRole)).not.toBeChecked();
    expect(await readAutonomousSourcingEvidence(roleId)).toEqual({
      auditActions: [
        "autonomous_sourcing.enabled",
        "autonomous_sourcing.disabled",
      ],
      enabled: false,
      idempotencyRecords: 2,
      lockVersion: 2,
      outboxEvents: 0,
    });
    // Switching off leaves the queued build for the worker to end.
    expect(
      (await readAutonomousSourcingTargetListBuildEvidence(roleId)).builds,
    ).toHaveLength(1);
  });

  test("refuses to switch on a Role whose Role Brain lost its approval after the page loaded", async ({
    fixture,
    page,
  }) => {
    const control = await openPage(page, fixture.readyRole);
    await withdrawRoleBrainApproval(fixture.readyRole.roleId);

    await control.click();

    const row = rowOf(page, fixture.readyRole);
    await expect(
      row.getByText(copy.errors.role_brain_not_approved),
    ).toBeVisible();
    await expect(control).not.toBeChecked();
    await expect(control).toHaveAttribute("aria-disabled", "true");
    expect(
      await readAutonomousSourcingEvidence(fixture.readyRole.roleId),
    ).toMatchObject({ auditActions: [], enabled: null });
  });

  test("refuses to switch on a Role whose Role Brain lost its band after the page loaded", async ({
    bandFixture,
    page,
    syntheticSession,
  }) => {
    const control = await openPage(page, bandFixture.readyRole);
    await replaceRoleBrainWithBandlessVersion(
      bandFixture.readyRole.roleId,
      syntheticSession.ids.memberId,
    );

    await control.click();

    const row = rowOf(page, bandFixture.readyRole);
    await expect(
      row.getByText(copy.errors.seniority_band_missing),
    ).toBeVisible();
    await expect(control).not.toBeChecked();
    await expect(control).toHaveAttribute("aria-disabled", "true");
    expect(
      await readAutonomousSourcingEvidence(bandFixture.readyRole.roleId),
    ).toMatchObject({ auditActions: [], enabled: null });
  });

  test("refuses to switch on a Role that was archived after the page loaded", async ({
    fixture,
    page,
  }) => {
    const control = await openPage(page, fixture.readyRole);
    await archiveRole(fixture.readyRole.roleId);

    await control.click();

    await expect(
      rowOf(page, fixture.readyRole).getByText(copy.errors.role_inactive),
    ).toBeVisible();
    await expect(control).not.toBeChecked();
    expect(
      await readAutonomousSourcingEvidence(fixture.readyRole.roleId),
    ).toMatchObject({ auditActions: [], enabled: null });
  });

  test("refuses to switch on a Role whose client lost its Company Brain after the page loaded", async ({
    fixture,
    page,
  }) => {
    const control = await openPage(page, fixture.readyRole);
    await clearCompanyBrainVersion(fixture.readyRole.companyId);

    await control.click();

    await expect(
      rowOf(page, fixture.readyRole).getByText(
        copy.errors.company_brain_missing,
      ),
    ).toBeVisible();
    await expect(control).not.toBeChecked();
    expect(
      await readAutonomousSourcingEvidence(fixture.readyRole.roleId),
    ).toMatchObject({ auditActions: [], enabled: null });
  });

  test("reports a conflict when another tab changed the Role first and shows its current state", async ({
    fixture,
    page,
  }) => {
    const control = await openPage(page, fixture.readyRole);
    const other = await page.context().newPage();
    const otherControl = await openPage(other, fixture.readyRole);
    await toggle(other, otherControl);
    // The switch shows its new state at once and ignores a press until the
    // answer arrives, so the next press waits for the answer's own message.
    await expect(
      rowOf(other, fixture.readyRole).getByText(
        copy.saved.on.replace("{role}", fixture.readyRole.roleTitle),
      ),
    ).toBeVisible();
    await expect(otherControl).toBeChecked();
    await toggle(other, otherControl);
    await expect(
      rowOf(other, fixture.readyRole).getByText(
        copy.saved.off.replace("{role}", fixture.readyRole.roleTitle),
      ),
    ).toBeVisible();
    await expect(otherControl).not.toBeChecked();

    await control.click();

    await expect(
      rowOf(page, fixture.readyRole).getByText(copy.errors.state_conflict),
    ).toBeVisible();
    await expect(control).not.toBeChecked();
    expect(
      await readAutonomousSourcingEvidence(fixture.readyRole.roleId),
    ).toMatchObject({ enabled: false, lockVersion: 2 });
    await other.close();
  });

  test("fits a phone and has no accessibility violations", async ({
    fixture,
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await openPage(page, fixture.readyRole);

    const overflow = await page
      .locator('[data-slot="sidebar-inset"]')
      .evaluate((element) => element.scrollWidth - element.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    await expectNoAccessibilityViolations({
      attachmentName: "autonomous-sourcing-phone",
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
      await openPage(page, fixture.readyRole);

      await expectNoAccessibilityViolations({
        attachmentName: "autonomous-sourcing-dark",
        page,
        testInfo,
      });
    });
  });
});

/**
 * The panel does not depend on any Role: the home may list none, or at most 500 left behind by other
 * specs. These stories wait for the page and the panel, assert nothing about the Roles and create no
 * rows of their own.
 */
async function openSettings(page: Page): Promise<void> {
  await page.goto(route);
  await waitForLandmark(
    page.getByRole("heading", { level: 1, name: copy.title }),
  );
  await expect(
    page.getByRole("heading", { level: 2, name: settings.title }),
  ).toBeVisible();
  await expectHydrated(groupOf(panelOf(page), policyGroups[0]!.title).trigger);
}

const settingsWidths = [320, 390, 1280] as const;

test.describe("a Role in Role personas under Beta", () => {
  for (const width of [390, 1280]) {
    test(`shows one link in place of the switch, the cycle controls and the Searches tab at ${width} px`, async ({
      fixture,
      page,
      syntheticSession,
    }, testInfo) => {
      await moveRoleToRolePersonas(
        fixture.readyRole.roleId,
        syntheticSession.ids.memberId,
      );
      await page.setViewportSize({ height: width === 1280 ? 900 : 844, width });
      const role = fixture.readyRole;
      const linkName = copy.rolePersonas.link.replace("{role}", role.roleTitle);
      const target = `/v2/sourcing?role=${role.roleId}`;

      await page.goto(route);
      const link = page.getByRole("link", { name: linkName });
      await expect(link).toBeVisible();
      await expect(link).toHaveAttribute("href", target);
      await expect(switchFor(page, role)).toHaveCount(0);
      await expectNoOverflow(page);
      await attachScreenshot(
        page,
        testInfo,
        `autonomous-sourcing-home-personas-${width}`,
      );

      await page.goto(`${route}/${role.roleId}/review`);
      await expect(
        page.getByRole("heading", { level: 1, name: role.roleTitle }),
      ).toBeVisible();
      const roleLink = page.getByRole("link", { name: linkName });
      await expect(roleLink).toBeVisible();
      await expect(roleLink).toHaveAttribute("href", target);
      await expect(page.getByText(copy.rolePersonas.line)).toBeVisible();
      const nav = page.getByRole("navigation", { name: copy.role.nav.label });
      await expect(nav.getByRole("link")).toHaveText([
        copy.role.nav.review,
        copy.role.nav.companies,
        copy.role.nav.learnings,
        copy.role.nav.activity,
        copy.role.nav.metrics,
      ]);
      await expect(
        page.getByRole("heading", { name: copy.role.cycle.heading }),
      ).toHaveCount(0);
      await expect(
        page.getByRole("region", { name: copy.role.pause.title }),
      ).toHaveCount(0);
      await expectNoOverflow(page);
      await attachScreenshot(
        page,
        testInfo,
        `autonomous-sourcing-role-personas-${width}`,
      );
      await expectNoAccessibilityViolations({
        attachmentName: `autonomous-sourcing-role-personas-axe-${width}`,
        page,
        testInfo,
      });
    });
  }
});

test.describe("the Current settings panel on the Beta home", () => {
  for (const width of settingsWidths) {
    test(`shows the seeded settings read-only at ${width} px`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ height: width === 1280 ? 900 : 844, width });
      await openSettings(page);
      const panel = panelOf(page);

      await expect(
        panel.getByRole("heading", { level: 2, name: settings.title }),
      ).toBeVisible();
      await expect(panel.getByText(settings.description)).toBeVisible();
      await expect(
        panel.getByText(settings.defaultVersion, { exact: true }),
      ).toBeVisible();
      await expect(panel.getByText(/^Version /u)).toHaveCount(0);
      await expect(panel.getByText(/^Reason: /u)).toHaveCount(0);
      await expect(page.getByText(/^Starting limits/u)).toHaveCount(0);
      // The panel sits below the page heading, which every state of the home has.
      const headingBox = await page
        .getByRole("heading", { level: 1, name: copy.title })
        .boundingBox();
      const panelBox = await panel.boundingBox();
      expect(panelBox!.y).toBeGreaterThan(headingBox!.y + headingBox!.height);

      await expect(panel.getByRole("button")).toHaveCount(policyGroups.length);
      for (const group of policyGroups) {
        await expect(groupOf(panel, group.title).trigger).toHaveAttribute(
          "aria-expanded",
          "false",
        );
      }
      await expect(panel.getByRole("term")).toHaveCount(0);
      await attachScreenshot(
        page,
        testInfo,
        `autonomous-sourcing-settings-light-${width}-collapsed`,
      );

      const [first, ...rest] = policyGroups;
      await openGroupAndExpectRows(panel, first!);
      await expectNoOverflow(page);
      await attachScreenshot(
        page,
        testInfo,
        `autonomous-sourcing-settings-light-${width}-group`,
      );

      for (const group of rest) await openGroupAndExpectRows(panel, group);
      await expect(panel.getByRole("term")).toHaveCount(67);
      await expect(panel.getByRole("definition")).toHaveCount(67);
      await expect(panel.locator("input, select, textarea, form")).toHaveCount(
        0,
      );
      await expect(panel.getByRole("link")).toHaveCount(0);
      await expect(panel.getByRole("switch")).toHaveCount(0);
      await expectNoOverflow(page);
      await attachScreenshot(
        page,
        testInfo,
        `autonomous-sourcing-settings-light-${width}-expanded`,
      );
      await expectNoAccessibilityViolations({
        attachmentName: `autonomous-sourcing-settings-light-${width}`,
        include: panelSelector,
        page,
        testInfo,
      });
    });
  }

  test("opens and closes a group from the keyboard and keeps focus on its button", async ({
    page,
  }) => {
    await openSettings(page);
    const { content, trigger } = groupOf(panelOf(page), policyGroups[0]!.title);
    await expectHydrated(trigger);

    await trigger.focus();
    await expect(trigger).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(trigger).toHaveAttribute("aria-expanded", "true");
    await expect(content.getByRole("term")).toHaveCount(2);
    await expect(trigger).toBeFocused();
    await page.keyboard.press("Space");
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
    await expect(content.getByRole("term")).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(
      groupOf(panelOf(page), policyGroups[1]!.title).trigger,
    ).toBeFocused();
  });

  test("sends no write request when every group is opened", async ({
    page,
  }) => {
    await openSettings(page);
    const posts: string[] = [];
    page.on("request", (request) => {
      if (request.method() !== "GET") posts.push(request.url());
    });
    const panel = panelOf(page);
    for (const group of policyGroups) {
      await openGroupAndExpectRows(panel, group);
    }

    expect(posts).toEqual([]);
  });

  test.describe("in dark mode", () => {
    test.use({ colorScheme: "dark" });

    for (const width of settingsWidths) {
      test(`has the same rows and no accessibility violations at ${width} px`, async ({
        page,
      }, testInfo) => {
        await page.setViewportSize({
          height: width === 1280 ? 900 : 844,
          width,
        });
        await openSettings(page);
        const panel = panelOf(page);
        await expect(
          panel.getByText(settings.defaultVersion, { exact: true }),
        ).toBeVisible();
        await attachScreenshot(
          page,
          testInfo,
          `autonomous-sourcing-settings-dark-${width}-collapsed`,
        );

        const [first, ...rest] = policyGroups;
        await openGroupAndExpectRows(panel, first!);
        await attachScreenshot(
          page,
          testInfo,
          `autonomous-sourcing-settings-dark-${width}-group`,
        );
        for (const group of rest) await openGroupAndExpectRows(panel, group);
        await expectNoOverflow(page);
        await attachScreenshot(
          page,
          testInfo,
          `autonomous-sourcing-settings-dark-${width}-expanded`,
        );
        await expectNoAccessibilityViolations({
          attachmentName: `autonomous-sourcing-settings-dark-${width}`,
          include: panelSelector,
          page,
          testInfo,
        });
      });
    }
  });
});
