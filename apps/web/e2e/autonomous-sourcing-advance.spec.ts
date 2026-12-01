import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test as authenticatedTest } from "./authenticated-test";
import {
  createAutonomousSourcingAdvanceRole,
  readAutonomousSourcingAdvanceEvidence,
  rejectWaitingResults,
  type AutonomousSourcingAdvanceKind,
} from "./autonomous-sourcing-advance-fixture";
import { readAutonomousSourcingCycleEvidence } from "./autonomous-sourcing-cycle-fixture";
import {
  archiveRole,
  type AutonomousSourcingRole,
} from "./autonomous-sourcing-fixture";
import { expectHydrated } from "./hydration";
import { waitForLandmark, workspaceMain } from "./landmarks";

const role = englishMessages.Product.AutonomousSourcing.role;
const listRoute = "/beta/autonomous-sourcing";

const test = authenticatedTest.extend<{
  advanceRole: (
    kind: AutonomousSourcingAdvanceKind,
  ) => Promise<AutonomousSourcingRole>;
}>({
  advanceRole: async ({ syntheticSession }, provide) => {
    const created: AutonomousSourcingRole[] = [];
    await provide(async (kind) => {
      const target = await createAutonomousSourcingAdvanceRole(
        syntheticSession.ids.memberId,
        kind,
      );
      created.push(target);
      return target;
    });
    // An archived Role leaves the list the other stories open.
    for (const target of created) await archiveRole(target.roleId);
  },
});

const rolePath = (target: AutonomousSourcingRole) =>
  `${listRoute}/${target.roleId}`;
const banner = (page: Page): Locator =>
  page.getByRole("region", { exact: true, name: role.pause.title });
const resumeButton = (page: Page): Locator =>
  page.getByRole("button", { exact: true, name: role.pause.resume });
const runNowButton = (page: Page): Locator =>
  page.getByRole("button", { exact: true, name: role.runNow });

async function openRole(page: Page, target: AutonomousSourcingRole) {
  await page.goto(`${rolePath(target)}/companies`);
  await waitForLandmark(
    page.getByRole("heading", { level: 1, name: target.roleTitle }),
  );
}

/** Wait on the response that proves the write instead of sleeping. */
async function press(
  page: Page,
  target: AutonomousSourcingRole,
  button: Locator,
) {
  const response = page.waitForResponse(
    (candidate) =>
      candidate.request().method() === "POST" &&
      new URL(candidate.url()).pathname.startsWith(rolePath(target)),
  );
  await button.click();
  expect((await response).ok()).toBe(true);
}

async function expectFitsViewport(page: Page) {
  const overflow = await page
    .locator('[data-slot="sidebar-inset"]')
    .evaluate((element) => element.scrollWidth - element.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}

test.describe("the pause notice and the next cycle", () => {
  test("shows why the engine paused and resumes a queue-full pause", async ({
    advanceRole,
    page,
  }, testInfo) => {
    const target = await advanceRole("queueFull");
    await page.setViewportSize({ width: 390, height: 800 });
    await openRole(page, target);
    const notice = banner(page);
    await expect(notice).toBeVisible();
    await expect(
      notice.getByText(
        role.pause.reasons.queue_full
          .replace("{count, number}", "151")
          .replace("{limit, number}", "150"),
      ),
    ).toBeVisible();
    await expect(resumeButton(page)).toBeVisible();
    await expect(resumeButton(page)).toHaveAccessibleDescription(
      role.pause.reasons.queue_full
        .replace("{count, number}", "151")
        .replace("{limit, number}", "150"),
    );
    await expectHydrated(resumeButton(page));
    await expectFitsViewport(page);
    await expectNoAccessibilityViolations({
      attachmentName: "autonomous-sourcing-pause-notice-phone",
      page,
      testInfo,
    });
    // The page also says the engine cannot run the next cycle while it is paused.
    await expect(
      page.getByRole("button", { name: role.runNow }),
    ).toBeDisabled();

    await press(page, target, resumeButton(page));

    await expect(page.getByText(role.pause.resumed)).toBeVisible();
    await expect(banner(page)).toHaveCount(0);
    const evidence = await readAutonomousSourcingAdvanceEvidence(target.roleId);
    expect(evidence).toEqual({
      auditActions: ["autonomous_sourcing.resumed"],
      idempotencyRecords: 1,
      lockVersion: 3,
      override: "queue_full:1",
      pauseReason: null,
    });
  });

  test("a Role Brain pause offers no Resume and says how to clear it", async ({
    advanceRole,
    page,
  }, testInfo) => {
    const target = await advanceRole("brain");
    await page.setViewportSize({ width: 320, height: 700 });
    await openRole(page, target);

    const notice = banner(page);
    await expect(notice).toBeVisible();
    await expect(
      notice.getByText(role.pause.reasons.role_brain_not_approved),
    ).toBeVisible();
    await expect(resumeButton(page)).toHaveCount(0);
    await expectFitsViewport(page);
    await expectNoAccessibilityViolations({
      attachmentName: "autonomous-sourcing-pause-notice-brain-phone",
      page,
      testInfo,
    });
    const evidence = await readAutonomousSourcingAdvanceEvidence(target.roleId);
    expect(evidence.pauseReason).toBe("role_brain_not_approved");
    expect(evidence.auditActions).toEqual([]);
  });

  for (const width of [320, 390, 1280]) {
    test(`says the approval pause without a number of cycles at ${width}px with no accessibility violations`, async ({
      advanceRole,
      page,
    }, testInfo) => {
      const target = await advanceRole("lowApproval");
      await page.setViewportSize({ width, height: 800 });
      await openRole(page, target);

      const notice = banner(page);
      await expect(notice).toBeVisible();
      await expect(
        notice.getByText(role.pause.reasons.low_approval),
      ).toBeVisible();
      await expect(resumeButton(page)).toHaveAccessibleDescription(
        role.pause.reasons.low_approval,
      );
      await expectFitsViewport(page);
      await testInfo.attach(
        `autonomous-sourcing-low-approval-notice-${width}`,
        {
          body: await page.screenshot(),
          contentType: "image/png",
        },
      );
      await expectNoAccessibilityViolations({
        attachmentName: `autonomous-sourcing-low-approval-notice-${width}-accessibility`,
        page,
        testInfo,
      });
    });
  }

  test("Run next cycle now is refused before ten decisions and starts at ten", async ({
    advanceRole,
    page,
    syntheticSession,
  }) => {
    const target = await advanceRole("runNow");
    await openRole(page, target);

    await expect(runNowButton(page)).toBeDisabled();
    await expect(runNowButton(page)).toHaveAccessibleDescription(
      "Decide 1 more result to run the next cycle now. It also starts by itself once 80% of the last cycle's results are decided.",
    );
    expect(
      (await readAutonomousSourcingCycleEvidence(target.roleId)).cycles,
    ).toHaveLength(1);

    await rejectWaitingResults(target.roleId, syntheticSession.ids.memberId, 1);
    await openRole(page, target);
    await expectHydrated(runNowButton(page));
    await expect(runNowButton(page)).toBeEnabled();

    await press(page, target, runNowButton(page));

    await expect(
      page
        .getByRole("status")
        .getByText(role.cycle.queued.replace("{number, number, integer}", "2")),
    ).toBeVisible();
    const evidence = await readAutonomousSourcingCycleEvidence(target.roleId);
    expect(
      evidence.cycles.map(({ cycleNumber, status, trigger }) => [
        cycleNumber,
        status,
        trigger,
      ]),
    ).toEqual([
      [1, "completed", "manual"],
      [2, "queued", "manual"],
    ]);
    expect(evidence.outboxEvents.map(({ eventType }) => eventType)).toContain(
      "provena/autonomous-sourcing-cycle.requested.v1",
    );
  });

  for (const width of [320, 390, 1280]) {
    test(`says what the engine waits for at 79 percent decided at ${width}px with no accessibility violations`, async ({
      advanceRole,
      page,
    }, testInfo) => {
      const target = await advanceRole("waiting");
      await page.setViewportSize({ width, height: 800 });
      await openRole(page, target);

      await expect(
        workspaceMain(page).getByText(
          role.advance.waiting_for_decisions
            .replace("{decided, number}", "79")
            .replace("{shown, number}", "100")
            .replace("{cycle, number, integer}", "1")
            .replace("{percent, number}", "80"),
        ),
      ).toBeVisible();
      await expect(banner(page)).toHaveCount(0);
      await expect(runNowButton(page)).toBeEnabled();
      await expectFitsViewport(page);
      await expectNoAccessibilityViolations({
        attachmentName: `autonomous-sourcing-waiting-${width}`,
        page,
        testInfo,
      });
    });
  }

  test.describe("in dark mode", () => {
    test.use({ colorScheme: "dark" });

    test("the pause notice has no accessibility violations", async ({
      advanceRole,
      page,
    }, testInfo) => {
      const target = await advanceRole("brain");
      await openRole(page, target);
      await expect(banner(page)).toBeVisible();

      await expectNoAccessibilityViolations({
        attachmentName: "autonomous-sourcing-pause-notice-dark",
        page,
        testInfo,
      });
    });
  });
});
