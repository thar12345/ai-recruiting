import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test as authenticatedTest } from "./authenticated-test";
import { readAutonomousSourcingTargetListBuildEvidence } from "./autonomous-sourcing-cycle-fixture";
import {
  archiveRole,
  clearCompanyBrainVersion,
  createAutonomousSourcingFixture,
  readAutonomousSourcingEvidence,
  withdrawRoleBrainApproval,
  type AutonomousSourcingFixture,
  type AutonomousSourcingRole,
} from "./autonomous-sourcing-fixture";
import { expectHydrated } from "./hydration";
import { waitForLandmark } from "./landmarks";

const copy = englishMessages.Product.AutonomousSourcing;
const sidebar = englishMessages.Product.Chat.shell.sidebar;
const shell = englishMessages.Product.Shell;
const route = "/beta/autonomous-sourcing";

const test = authenticatedTest.extend<{ fixture: AutonomousSourcingFixture }>({
  fixture: async ({ syntheticSession }, provide) => {
    await provide(
      await createAutonomousSourcingFixture(syntheticSession.ids.memberId),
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
    await expect(beta.getByRole("link")).toHaveCount(1);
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
    expect(
      (await readAutonomousSourcingEvidence(fixture.unapprovedRole.roleId))
        .auditActions,
    ).toEqual([]);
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
